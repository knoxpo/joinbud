import { expect, mock, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// A-93 / LSP-18: the VS Code adapter's activation gate, driven against a stub host API.
const host = { trusted: false, searches: 0, started: 0, commands: [] as string[] };
let launched: unknown;
const project = mkdtempSync(join(tmpdir(), 'joinbud-vscode-'));
writeFileSync(join(project, 'joinbud.routes.json'), '{}');
const folder = { name: 'app', uri: { scheme: 'file', fsPath: project, toString: () => project } };
mock.module('vscode', () => ({
  workspace: {
    get isTrusted() {
      return host.trusted;
    },
    get workspaceFolders() {
      host.searches++;
      return [folder];
    },
    getWorkspaceFolder: () => folder,
    onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
    getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
  },
  RelativePattern: class {},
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
    initializeResult = {
      serverInfo: { name: 'joinbud' },
      capabilities: { experimental: { joinbud: { analyzerVersion: 1 } } },
    };
    constructor(_id: string, _name: string, server: unknown) {
      launched = server;
    }
    async start() {
      host.started++;
    }
    async dispose() {}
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
  expect(host.commands).toEqual(['joinbud.restart']);
  // Started outside the workspace so a repository cannot supply the binary by name.
  expect(launched).toEqual({
    command: 'joinbud',
    args: ['lsp', '--stdio'],
    options: { cwd: homedir() },
  });
  expect(api.serverInfo.name).toBe('joinbud');
  await extension.deactivate();
});
