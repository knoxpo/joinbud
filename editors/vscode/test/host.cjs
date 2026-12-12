const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const vscode = require('vscode');

async function until(check, label) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

exports.run = async () => {
  const root = vscode.workspace.workspaceFolders[0].uri;
  const uri = vscode.Uri.joinPath(root, 'fixture.ts');
  const start = performance.now();
  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc);
  const extension = vscode.extensions.getExtension('joinbud.joinbud-editor');
  const api = await extension.activate();
  assert.equal(api.serverInfo.name, 'joinbud');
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
  const editStart = performance.now();
  assert(
    await editor.edit((edit) =>
      edit.insert(new vscode.Position(0, 0), "import '@joinbud/router';\n"),
    ),
  );
  const status = await until(async () => {
    const result = await api.documentStatus(uri);
    return (
      result.documentVersion === doc.version && result.imports.includes('@joinbud/router') && result
    );
  }, 'native analysis of unsaved edit');
  assert.equal(status.generatedContractGeneration, null);
  const analysisMs = performance.now() - editStart;
  const format = await vscode.commands.executeCommand('vscode.executeFormatDocumentProvider', uri, {
    tabSize: 2,
    insertSpaces: true,
  });
  assert(Array.isArray(format));
  const result = {
    host: vscode.version,
    server: api.serverInfo.name,
    biome: biome.packageJSON.version,
    typescriptExtension: typescript.packageJSON.version,
    diagnostics: [...new Set(diagnostics.map((d) => d.source))],
    unsavedVersion: status.documentVersion,
    imports: status.imports,
    readyMs,
    analysisMs,
  };
  writeFileSync(process.env.JOINBUD_EDITOR_REPORT, JSON.stringify(result, null, 2) + '\n');
  // Discard this temporary fixture edit without touching the user's documents.
  await vscode.commands.executeCommand('workbench.action.files.revert');
};
