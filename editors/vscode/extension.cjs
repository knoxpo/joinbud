const vscode = require('vscode');
const { LanguageClient } = require('vscode-languageclient/node');

let client;

async function activate(context) {
  if (!vscode.workspace.isTrusted) return;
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
  context.subscriptions.push(client);
  await client.start();
  return {
    serverInfo: client.initializeResult?.serverInfo,
    documentStatus(uri) {
      return client.sendRequest('joinbud/documentStatus', {
        textDocument: { uri: uri.toString() },
      });
    },
  };
}
async function deactivate() {
  if (client) await client.stop();
}
module.exports = { activate, deactivate };
