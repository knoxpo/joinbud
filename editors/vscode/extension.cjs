const vscode = require('vscode');
const { LanguageClient } = require('vscode-languageclient/node');

let client;

// LSP-15: installing the extension must not analyze unrelated TypeScript projects.
async function isJoinbudWorkspace() {
  if ((await vscode.workspace.findFiles('**/joinbud.routes.json', '**/node_modules/**', 1)).length)
    return true;
  // ponytail: first 50 manifests only; a monorepo with Joinbud deeper can add joinbud.routes.json.
  for (const uri of await vscode.workspace.findFiles('**/package.json', '**/node_modules/**', 50)) {
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    if (text.includes('"@joinbud/')) return true;
  }
  return false;
}

async function start() {
  const command = vscode.workspace.getConfiguration('joinbud').get('serverPath', 'joinbud');
  client = new LanguageClient(
    'joinbud',
    'Joinbud',
    { command, args: ['lsp', '--stdio'] },
    {
      initializationOptions: { joinbud: { analyzerVersion: 1 } },
      documentSelector: [
        { scheme: 'file', language: 'typescript' },
        { scheme: 'file', language: 'typescriptreact' },
      ],
    },
  );
  try {
    await client.start();
  } catch (error) {
    client = undefined;
    const pick = await vscode.window.showErrorMessage(
      `Joinbud language server failed to start (${command}): ${error.message}. Build the CLI or set "joinbud.serverPath", then run \`joinbud doctor --editor\`.`,
      'Open Settings',
    );
    if (pick) vscode.commands.executeCommand('workbench.action.openSettings', 'joinbud.serverPath');
  }
}

async function activate(context) {
  if (!vscode.workspace.isTrusted || !(await isJoinbudWorkspace())) return;
  context.subscriptions.push(
    vscode.commands.registerCommand('joinbud.restartServer', async () => {
      if (client) await client.stop();
      await start();
    }),
  );
  await start();
  return {
    get serverInfo() {
      return client?.initializeResult?.serverInfo;
    },
    documentStatus(uri) {
      return client?.sendRequest('joinbud/documentStatus', {
        textDocument: { uri: uri.toString() },
      });
    },
  };
}
async function deactivate() {
  if (client) await client.stop();
}
module.exports = { activate, deactivate };
