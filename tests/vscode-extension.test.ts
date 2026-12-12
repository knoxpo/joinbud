import { expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// A-93 / LSP-18: the VS Code adapter's activation gate, driven against a stub host API.
const host = { trusted: false, searches: 0, started: 0, commands: [] as string[] };
let launched: unknown;
mock.module('vscode', () => ({
  workspace: {
    get isTrusted() {
      return host.trusted;
    },
    async findFiles(glob: string) {
      host.searches++;
      return glob.includes('joinbud.routes.json') ? [{}] : [];
    },
    getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
    fs: { readFile: async () => new Uint8Array() },
  },
  commands: {
    registerCommand(name: string) {
      host.commands.push(name);
      return { dispose() {} };
    },
    executeCommand() {},
  },
  window: { showErrorMessage: async () => undefined },
}));
mock.module('vscode-languageclient/node', () => ({
  LanguageClient: class {
    initializeResult = { serverInfo: { name: 'joinbud' } };
    constructor(_id: string, _name: string, server: unknown) {
      launched = server;
    }
    async start() {
      host.started++;
    }
    async stop() {}
  },
}));
const extensionDir = resolve(import.meta.dir, '../editors/vscode');
const extension = require(resolve(extensionDir, 'extension.cjs'));

test('an untrusted workspace never searches, registers commands or starts the server', async () => {
  const manifest = JSON.parse(readFileSync(resolve(extensionDir, 'package.json'), 'utf8'));
  expect(manifest.capabilities.untrustedWorkspaces.supported).toBe(false);
  // A workspace cannot choose the executable: the setting is machine-scoped.
  expect(manifest.contributes.configuration.properties['joinbud.serverPath'].scope).toBe('machine');
  const subscriptions: unknown[] = [];
  expect(await extension.activate({ subscriptions })).toBeUndefined();
  expect(host).toEqual({ trusted: false, searches: 0, started: 0, commands: [] });
  expect(subscriptions).toEqual([]);
});

test('a trusted Joinbud workspace starts the configured binary with fixed arguments', async () => {
  host.trusted = true;
  const api = await extension.activate({ subscriptions: [] });
  expect(host.started).toBe(1);
  expect(host.commands).toEqual(['joinbud.restartServer']);
  expect(launched).toEqual({ command: 'joinbud', args: ['lsp', '--stdio'] });
  expect(api.serverInfo.name).toBe('joinbud');
  await extension.deactivate();
});
