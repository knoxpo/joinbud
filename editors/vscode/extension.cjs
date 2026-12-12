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
  // The palette shows the restart command only where this is true (package.json `when`).
  vscode.commands.executeCommand('setContext', 'joinbud.active', true);
  // Serialize restarts: overlapping clicks must not orphan a second server, and a failed stop
  // must not block the next start. dispose() also releases the old output channel.
  let restarting = Promise.resolve();
  context.subscriptions.push(
    vscode.commands.registerCommand('joinbud.restartServer', () => {
      restarting = restarting.then(async () => {
        const old = client;
        client = undefined;
        try {
          if (old) await (old.dispose ?? old.stop).call(old);
        } catch {}
        await start();
      });
      return restarting;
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
