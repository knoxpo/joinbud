const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { writeFileSync } = require('node:fs');
const vscode = require('vscode');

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
  if (!['darwin', 'linux'].includes(process.platform)) return undefined;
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

async function verify() {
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
  const mixed = vscode.workspace.workspaceFolders.length > 1;
  if (api && mixed) {
    const before = doc.getText();
    const source =
      "import {defineRoutes,createRouteMatcher} from '@joinbud/router';\nconst routes=defineRoutes([{id:'invoice_detail',path:'invoices/:id'}]);\nconst matcher=createRouteMatcher(routes,{rootId:'demo'});\nmatcher.href({routeId:'invoice_detail'});\n";
    assert(await editor.edit((edit) => edit.insert(doc.positionAt(before.length), source)));
    await until(
      async () => (await api.documentStatus(uri))?.documentVersion === doc.version,
      'route edit indexed',
    );
    const id = doc.positionAt(doc.getText().lastIndexOf('invoice_detail') + 1);
    const defs = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', uri, id);
    assert(
      defs.some((d) => (d.range ?? d.targetRange).start.line === id.line - 2),
      'authored route definition',
    );
    const refs = await vscode.commands.executeCommand('vscode.executeReferenceProvider', uri, id);
    assert(
      refs.some((r) => r.range.start.line === id.line) &&
        refs.some((r) => r.range.start.line === id.line - 2),
    );
    const hover = await vscode.commands.executeCommand('vscode.executeHoverProvider', uri, id);
    assert(
      hover.some((h) => h.contents.some((c) => c.value?.includes('invoices/:id'))),
      hover.flatMap((h) => h.contents.map((c) => c.value)).join(),
    );
    // VS Code cancels the request, or answers it with no actions, when any extension registers a
    // code action provider meanwhile. TypeScript and Biome still may at this point, so ask again.
    const action = await until(async () => {
      const actions = await vscode.commands
        .executeCommand(
          'vscode.executeCodeActionProvider',
          uri,
          new vscode.Range(id, id),
          'refactor.rewrite',
          20,
        )
        .then(undefined, (error) => {
          if (error.message !== 'Canceled') throw error;
          return [];
        });
      return actions.find((a) => a.title.includes('invoice-detail'));
    }, 'route rename action');
    assert(action.edit);
    assert.equal(action.edit.get(uri).length, 2);
    assert(await vscode.workspace.applyEdit(action.edit));
    assert.equal(doc.getText(), before + source.replaceAll('invoice_detail', 'invoice-detail'));
    console.log(
      'Verified authored definition, references, hover and explicit two-site Joinbud refactor',
    );
    const plain = vscode.Uri.joinPath(vscode.workspace.workspaceFolders[1].uri, 'ordinary.ts');
    await vscode.workspace.openTextDocument(plain);
    assert.equal(await api.documentStatus(plain), undefined);
    const prior = serverMemory();
    await vscode.commands.executeCommand('joinbud.restart');
    await until(async () => {
      const state = await api.documentStatus(uri);
      return state?.documentVersion === doc.version && state.imports.includes('@joinbud/router');
    }, 'restart recovering current unsaved text');
    assert.equal(await api.documentStatus(plain), undefined);
    if (prior) assert.throws(() => process.kill(prior.pid, 0), { code: 'ESRCH' });
  }
  // Rust compute, inside the editor: the item that cannot be bound is marked in the Rust file
  // at its name, and the TypeScript import of it says why.
  let compute = false;
  if (api) {
    const rust = vscode.Uri.joinPath(root, 'native/src/lib.rs');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rust));
    const code = (d) => String(d.code?.value ?? d.code);
    const inRust = await until(
      () => vscode.languages.getDiagnostics(rust).find((d) => code(d) === 'JB-COMPUTE-001'),
      'the Rust file to show JB-COMPUTE-001',
    );
    assert.equal(inRust.range.start.line, 6);
    assert.equal(inRust.range.start.character, 7);
    assert.match(inRust.message, /fn size is not exported to TypeScript: .*usize/);
    const importer = vscode.Uri.joinPath(root, 'compute.ts');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(importer));
    const inTs = await until(() => {
      const found = vscode.languages.getDiagnostics(importer).map(code);
      return found.includes('JB-COMPUTE-002') && found.includes('JB-COMPUTE-003');
    }, 'the importing module to show JB-COMPUTE-002 and JB-COMPUTE-003');
    compute = Boolean(inTs);
    console.log('Verified Rust compute diagnostics in the Rust file and in its importer');
  }
  // Decorated functions: the tsserver plugin from @joinbud/decorators, run by the built-in
  // TypeScript. Without the extension the same file shows TS1206.
  let decorators = null;
  const decoratedFolder = vscode.workspace.workspaceFolders[2]?.uri;
  if (decoratedFolder) {
    const users = vscode.Uri.joinPath(decoratedFolder, 'users.ts');
    const usersDoc = await vscode.workspace.openTextDocument(users);
    await vscode.window.showTextDocument(usersDoc);
    const code = (d) => String(d.code?.value ?? d.code);
    const found = await until(() => {
      const all = vscode.languages.getDiagnostics(users);
      return all.some((d) => code(d) === '2322') && all;
    }, 'TypeScript diagnostics in the decorated module');
    if (enabled) {
      assert(!found.some((d) => code(d) === '1206'), JSON.stringify(found.map(code)));
      const bad = found.find((d) => code(d) === '2345');
      assert(bad, `the bad decorator argument: ${JSON.stringify(found.map(code))}`);
      assert.deepEqual([bad.range.start.line, bad.range.start.character], [2, 7]);
      const at = new vscode.Position(2, 2);
      const hover = await vscode.commands.executeCommand('vscode.executeHoverProvider', users, at);
      assert(
        hover.some((h) => h.contents.some((c) => (c.value ?? String(c)).includes('cache'))),
        'hover on the decorator',
      );
    } else
      assert(
        found.some((d) => code(d) === '1206'),
        'control run shows TS1206',
      );
    decorators = found.map(code).sort();
    console.log(`Verified decorated module diagnostics: ${decorators.join(', ')}`);
  }
  const result = {
    decorators,
    computeDiagnostics: compute,
    routeRefactorAndNavigation: !!api && mixed,
    mixedWorkspaceAndRestart: !!api && mixed,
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
}
exports.run = async () => {
  try {
    await verify();
  } catch (error) {
    writeFileSync(process.env.JOINBUD_EDITOR_REPORT, JSON.stringify({ failure: error.stack }));
    throw error;
  }
};
