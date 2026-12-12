const { readFile, stat } = require('node:fs/promises');
const { join, isAbsolute } = require('node:path');
const vscode = require('vscode');
const { LanguageClient } = require('vscode-languageclient/node');

const clients = new Map();

// Inspect only declarative package metadata. Never load application code for detection.
async function usesJoinbud(folder) {
  if (folder.uri.scheme !== 'file') return false;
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
      'Joinbud (' + folder.name + ')',
      { command, args: ['lsp', '--stdio'] },
      {
        workspaceFolder: folder,
        initializationOptions: { joinbud: { analyzerVersion: 1 } },
        documentSelector: ['typescript', 'typescriptreact'].map((language) => ({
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
    });
  return queue;
}
async function activate(context) {
  if (!vscode.workspace.isTrusted) return;
  context.subscriptions.push(
    vscode.commands.registerCommand('joinbud.restart', () => refresh(true)),
    vscode.workspace.onDidChangeWorkspaceFolders(() =>
      refresh().catch((e) => vscode.window.showErrorMessage(e.message)),
    ),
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
