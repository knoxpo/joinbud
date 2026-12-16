const { readFile, stat } = require('node:fs/promises');
const { homedir } = require('node:os');
const { join, isAbsolute } = require('node:path');
const vscode = require('vscode');
const { LanguageClient } = require('vscode-languageclient/node');

const clients = new Map();

// LSP-15: inspect only declarative metadata, never application code, and stay off for
// TypeScript projects that do not use Joinbud.
async function usesJoinbud(folder) {
  if (folder.uri.scheme !== 'file') return false;
  if (
    await stat(join(folder.uri.fsPath, 'joinbud.routes.json')).then(
      (s) => s.isFile(),
      () => false,
    )
  )
    return true;
  const file = join(folder.uri.fsPath, 'package.json');
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > 1024 * 1024) return false;
    const pkg = JSON.parse(await readFile(file, 'utf8'));
    return (
      pkg.name === 'joinbud-workspace' ||
      ['dependencies', 'devDependencies', 'peerDependencies'].some((key) =>
        Object.keys(pkg[key] ?? {}).some((name) => name.startsWith('@joinbud/')),
      )
    );
  } catch {
    return false;
  }
}
function owner(uri) {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  return folder && clients.get(folder.uri.toString());
}
async function sync() {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const roots = new Set(folders.map((f) => f.uri.toString()));
  for (const [id, client] of clients) {
    if (roots.has(id)) continue;
    clients.delete(id);
    await client.dispose();
  }
  for (const folder of folders) {
    const key = folder.uri.toString();
    if (clients.has(key) || !(await usesJoinbud(folder))) continue;
    const command = vscode.workspace.getConfiguration('joinbud').get('serverPath', 'joinbud');
    if (command !== 'joinbud' && !isAbsolute(command))
      throw Error('Joinbud requires an absolute machine serverPath or joinbud on PATH.');
    const client = new LanguageClient(
      'joinbud',
      `Joinbud (${folder.name})`,
      // The client would start the server in the workspace folder, and Windows resolves a bare
      // command name in the working directory before PATH. A repository must not supply it.
      { command, args: ['lsp', '--stdio'], options: { cwd: homedir() } },
      {
        workspaceFolder: folder,
        initializationOptions: { joinbud: { analyzerVersion: 1 } },
        documentSelector: ['typescript', 'typescriptreact', 'rust'].map((language) => ({
          scheme: 'file',
          language,
          pattern: new vscode.RelativePattern(folder, '**/*'),
        })),
        connectionOptions: { maxRestartCount: 3 },
      },
    );
    try {
      await client.start();
      const info = client.initializeResult;
      if (
        info?.serverInfo?.name !== 'joinbud' ||
        info.capabilities.experimental?.joinbud?.analyzerVersion !== 1
      )
        throw Error('Incompatible Joinbud binary. Run joinbud doctor --editor.');
      clients.set(key, client);
    } catch (e) {
      await client.dispose();
      throw e;
    }
  }
}
let queue = Promise.resolve();
function refresh(restart = false) {
  queue = queue
    .catch(() => {})
    .then(async () => {
      if (restart) await stop();
      await sync();
      vscode.commands.executeCommand('setContext', 'joinbud.active', clients.size > 0);
    });
  return queue;
}
async function report(error) {
  const pick = await vscode.window.showErrorMessage(
    `Joinbud language server failed to start: ${error.message}. Build the CLI or set "joinbud.serverPath", then run \`joinbud doctor --editor\`.`,
    'Open Settings',
  );
  if (pick) vscode.commands.executeCommand('workbench.action.openSettings', 'joinbud.serverPath');
}
async function activate(context) {
  if (!vscode.workspace.isTrusted) return;
  context.subscriptions.push(
    vscode.commands.registerCommand('joinbud.restart', () => refresh(true).catch(report)),
    vscode.workspace.onDidChangeWorkspaceFolders(() => refresh().catch(report)),
  );
  try {
    await refresh();
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    get serverInfo() {
      return clients.values().next().value?.initializeResult?.serverInfo;
    },
    documentStatus(uri) {
      return owner(uri)?.sendRequest('joinbud/documentStatus', {
        textDocument: { uri: uri.toString() },
      });
    },
  };
}
async function stop() {
  const running = [...clients.values()];
  clients.clear();
  await Promise.all(running.map((client) => client.dispose()));
}
async function deactivate() {
  await queue.catch(() => {});
  await stop();
}
module.exports = { activate, deactivate };
