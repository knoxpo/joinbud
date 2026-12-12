const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const vscode = require('vscode');

async function hoverText(uri, position) {
  const hovers = await vscode.commands.executeCommand('vscode.executeHoverProvider', uri, position);
  return hovers.flatMap((h) => h.contents.map((c) => c.value ?? String(c))).join('\n');
}

async function until(check, label) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function serverMemory() {
  if (process.platform !== 'darwin') return undefined;
  // Only examine descendants of this synthetic extension host.
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' }).split(
    '\n',
  );
  const processes = new Map();
  for (const row of rows) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(row);
    if (m)
      processes.set(Number(m[1]), {
        pid: Number(m[1]),
        parent: Number(m[2]),
        rssKiB: Number(m[3]),
        command: m[4],
      });
  }
  for (const child of processes.values()) {
    if (!/(?:^|\/)joinbud lsp --stdio$/.test(child.command)) continue;
    let parent = child.parent;
    while (parent > 1 && parent !== process.pid) parent = processes.get(parent)?.parent ?? 0;
    if (parent === process.pid) return { pid: child.pid, rssKiB: child.rssKiB };
  }
}

exports.run = async () => {
  const enabled = process.env.JOINBUD_EDITOR_CONTROL !== '1';
  const root = vscode.workspace.workspaceFolders[0].uri;
  const uri = vscode.Uri.joinPath(root, 'fixture.ts');
  const start = performance.now();
  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc);
  const extension = vscode.extensions.getExtension('joinbud.joinbud-editor');
  assert.equal(Boolean(extension), enabled);
  const api = enabled ? await extension.activate() : undefined;
  if (api) assert.equal(api.serverInfo.name, 'joinbud');
  const readyMs = performance.now() - start;
  const biome = vscode.extensions.getExtension('biomejs.biome');
  const typescript = vscode.extensions.getExtension('vscode.typescript-language-features');
  await Promise.all([biome.activate(), typescript.activate()]);
  const diagnostics = await until(() => {
    const results = vscode.languages.getDiagnostics(uri);
    return (
      results.some((d) => String(d.code?.value ?? d.code) === '2322') &&
      results.some((d) => /biome/i.test(d.source ?? '')) &&
      results
    );
  }, 'TypeScript and Biome diagnostics');
  const indexMs = performance.now() - start;
  const editStart = performance.now();
  assert(
    await editor.edit((edit) =>
      edit.insert(new vscode.Position(0, 0), "import '@joinbud/router';\n"),
    ),
  );
  let status, analysisMs;
  if (api) {
    status = await until(async () => {
      const result = await api.documentStatus(uri);
      return (
        result.documentVersion === doc.version &&
        result.imports.includes('@joinbud/router') &&
        result
      );
    }, 'analysis of the unsaved import');
    assert.equal(status.generatedContractGeneration, null);
    analysisMs = performance.now() - editStart;
  }
  const format = await vscode.commands.executeCommand('vscode.executeFormatDocumentProvider', uri, {
    tabSize: 2,
    insertSpaces: true,
  });
  assert(Array.isArray(format) && format.length > 0);
  const renameAt = doc.positionAt(doc.getText().indexOf('quantity') + 2);
  const rename = await vscode.commands.executeCommand(
    'vscode.executeDocumentRenameProvider',
    uri,
    renameAt,
    'units',
  );
  assert.equal(rename.get(uri).length, 2);
  const count = Number(process.env.JOINBUD_EDITOR_SAMPLES ?? 1);
  const samples = [];
  for (let i = 0; i < count; i++) {
    const from = doc.getText().indexOf('quantity:') + 'quantity:'.length;
    const range = new vscode.Range(doc.positionAt(from), doc.positionAt(from + 1));
    const t = performance.now();
    assert(await editor.edit((edit) => edit.replace(range, String((i + 3) % 10))));
    const submitted = performance.now();
    const pos = doc.positionAt(doc.getText().indexOf('item.quantity') + 'item.'.length);
    const completion = await vscode.commands.executeCommand(
      'vscode.executeCompletionItemProvider',
      uri,
      pos,
      '.',
    );
    assert(completion.items.some((item) => (item.label.label ?? item.label) === 'quantity'));
    samples.push({ editMs: submitted - t, completionMs: performance.now() - submitted });
  }
  // A-90: Joinbud adds no completion or hover entries for TS symbols. The runner compares this
  // semantic-token digest with a control launch that has no Joinbud extension.
  const member = doc.getText().indexOf('item.quantity') + 'item.'.length;
  const symbols = await vscode.commands.executeCommand(
    'vscode.executeCompletionItemProvider',
    uri,
    doc.positionAt(member),
    '.',
  );
  assert.equal(
    symbols.items.filter((item) => (item.label.label ?? item.label) === 'quantity').length,
    1,
  );
  assert(!symbols.items.some((item) => /joinbud/i.test(item.detail ?? '')));
  const symbolHovers = await vscode.commands.executeCommand(
    'vscode.executeHoverProvider',
    uri,
    doc.positionAt(member + 1),
  );
  assert.equal(symbolHovers.length, 1);
  const tokens = await vscode.commands.executeCommand('vscode.provideDocumentSemanticTokens', uri);
  assert(tokens?.data.length > 0, 'TypeScript semantic tokens');
  const semanticTokens = createHash('sha256').update(tokens.data.join(',')).digest('hex');
  let routeFeatures;
  if (api) {
    // Joinbud features in the real host: shared rule diagnostic, pending-contract notice,
    // hover with the composed path, and definition back to the authored declaration.
    const routesUri = vscode.Uri.joinPath(root, 'routes.ts');
    const routesDoc = await vscode.workspace.openTextDocument(routesUri);
    await vscode.window.showTextDocument(routesDoc);
    const codes = await until(() => {
      const found = vscode.languages
        .getDiagnostics(routesUri)
        .filter((d) => d.source === 'joinbud')
        .map((d) => String(d.code?.value ?? d.code));
      return found.includes('JB-ROUTE-001') && found.includes('JB-CONTRACT-PENDING') && found;
    }, 'Joinbud route diagnostics');
    const use = routesDoc.positionAt(routesDoc.getText().lastIndexOf("'invoice'") + 2);
    assert.match(await hoverText(routesUri, use), /\/invoices\/:id/);
    const definitions = await vscode.commands.executeCommand(
      'vscode.executeDefinitionProvider',
      routesUri,
      use,
    );
    const declared = routesDoc.getText().indexOf("'invoice'");
    assert(
      definitions.some((d) => {
        const range = d.targetRange ?? d.range;
        return (
          routesDoc.offsetAt(range.start) <= declared + 1 &&
          routesDoc.offsetAt(range.end) >= declared + 1
        );
      }),
    );
    routeFeatures = { codes: [...new Set(codes)].sort(), hover: true, definition: true };
    // A-91: each document belongs to its own root, and a restarted server serves it again.
    const folders = vscode.workspace.workspaceFolders;
    if (folders.length > 1) {
      const otherUri = vscode.Uri.joinPath(folders[1].uri, 'other.ts');
      const otherDoc = await vscode.workspace.openTextDocument(otherUri);
      await vscode.window.showTextDocument(otherDoc);
      assert.equal((await api.documentStatus(otherUri)).project, folders[1].uri.toString());
      assert.equal((await api.documentStatus(routesUri)).project, root.toString());
      const literal = otherDoc.positionAt(otherDoc.getText().indexOf("'invoice'") + 2);
      assert.doesNotMatch(await hoverText(otherUri, literal), /\/invoices\/:id/);
      assert(!vscode.languages.getDiagnostics(otherUri).some((d) => d.source === 'joinbud'));
      await vscode.commands.executeCommand('joinbud.restartServer');
      assert.equal(api.serverInfo.name, 'joinbud');
      await until(
        async () => /\/invoices\/:id/.test(await hoverText(routesUri, use)),
        'Joinbud hover after restart',
      );
      assert.equal((await api.documentStatus(otherUri)).project, folders[1].uri.toString());
      routeFeatures.multiRoot = folders.length;
      routeFeatures.restarted = true;
    }
  }
  const result = {
    routeFeatures,
    semanticTokens,
    host: vscode.version,
    server: api?.serverInfo.name ?? null,
    biome: biome.packageJSON.version,
    typescriptExtension: typescript.packageJSON.version,
    diagnostics: [...new Set(diagnostics.map((d) => d.source))],
    unsavedVersion: status?.documentVersion ?? null,
    imports: status?.imports ?? [],
    readyMs,
    indexMs,
    analysisMs,
    samples,
    formattingEdits: format.length,
    renameEdits: rename.get(uri).length,
    extensionHostPeakKiB: process.resourceUsage().maxRSS,
    native: serverMemory(),
  };
  writeFileSync(process.env.JOINBUD_EDITOR_REPORT, `${JSON.stringify(result, null, 2)}\n`);
  await vscode.commands.executeCommand('workbench.action.files.revert');
};
