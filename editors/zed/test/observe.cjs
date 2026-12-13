// Pass through the real server's stdio unchanged. Only synthetic fixture facts
// are written to the test trace; neither document contents nor message payloads are logged.
const { spawn } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
// Digests compare responses between runs without logging their contents.
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const [name, program, ...args] = process.argv.slice(2);
if (!['joinbud', 'vtsls', 'biome'].includes(name) || !program || !process.env.JOINBUD_ZED_TRACE)
  throw Error('Missing isolated observer settings');
const pending = new Map();
const epoch = Number(process.env.JOINBUD_ZED_START);
const now = () => performance.timeOrigin + performance.now();
function event(item) {
  const atMs = Number.isFinite(epoch) ? now() - epoch : undefined;
  appendFileSync(
    process.env.JOINBUD_ZED_TRACE,
    `${JSON.stringify({ server: name, atMs, pid: server.pid, ...item })}\n`,
  );
}
function observe(direction, msg) {
  if (process.env.JOINBUD_PLAIN_FILE) {
    const plain = process.env.JOINBUD_PLAIN_FILE;
    if (direction === 'in' && msg.method === 'initialize')
      event({
        method: 'roots',
        plain: msg.params.rootUri === process.env.JOINBUD_PLAIN_ROOT,
        folders: msg.params.workspaceFolders?.length,
      });
    if (direction === 'in' && msg.params?.textDocument?.uri === plain) {
      event({ method: `plain:${msg.method}` });
      if (msg.id !== undefined)
        pending.set(msg.id, { method: msg.method, plain: true, start: now() });
    }
    if (direction === 'out' && (msg.params?.uri === plain || pending.get(msg.id)?.plain)) {
      const findings = msg.params?.diagnostics ?? msg.result?.items;
      if (
        Array.isArray(findings) &&
        (msg.method === 'textDocument/publishDiagnostics' ||
          pending.get(msg.id)?.method === 'textDocument/diagnostic')
      )
        event({ method: 'plain:diagnostics', rules: findings.map((d) => String(d.code)) });
      pending.delete(msg.id);
      return;
    }
  }
  if (direction === 'in' && msg.method) {
    const doc = msg.params?.textDocument;
    if (
      msg.method === 'codeAction/resolve' &&
      msg.params?.kind === 'refactor.rewrite' &&
      msg.params?.title?.startsWith('Joinbud:')
    )
      pending.set(msg.id, { method: msg.method, start: now() });
    if (msg.id !== undefined && doc?.uri === process.env.JOINBUD_ZED_FILE)
      pending.set(msg.id, { method: msg.method, start: now() });
    if (msg.method === '$/cancelRequest' && pending.has(msg.params?.id))
      event({ method: 'cancel', request: pending.get(msg.params.id).method });
    if (msg.method === 'initialize')
      event({
        method: 'initialize',
        documentChanges: msg.params.capabilities?.workspace?.workspaceEdit?.documentChanges,
        resolveEdit: msg.params.capabilities?.textDocument?.codeAction?.resolveSupport?.properties,
        synthetic:
          msg.params.rootUri === process.env.JOINBUD_ZED_ROOT ||
          msg.params.workspaceFolders?.every((f) => f.uri === process.env.JOINBUD_ZED_ROOT),
      });
    if (doc?.uri === process.env.JOINBUD_ZED_FILE)
      event({
        method: msg.method,
        version: doc.version,
        position: msg.params.position ?? undefined,
      });
    return;
  }
  if (direction !== 'out') return;
  const params = msg.params;
  if (
    msg.method === 'textDocument/publishDiagnostics' &&
    params?.uri === process.env.JOINBUD_ZED_FILE
  )
    event({
      method: 'diagnostics',
      rules: params.diagnostics.map((d) => String(d.code)),
      version: params.version,
    });
  // A server-to-client request reuses the id space of client requests: only responses match.
  const request = msg.method ? undefined : pending.get(msg.id);
  if (!request) return;
  const { method, start } = request;
  const elapsedMs = now() - start;
  pending.delete(msg.id);
  if (msg.error) {
    event({ method: 'error', request: method, code: msg.error.code });
    return;
  }
  const result = msg.result;
  if (
    method === 'textDocument/codeAction' &&
    Array.isArray(result) &&
    result.some((a) => a.kind === 'refactor.rewrite' && a.title.includes('invoice-detail'))
  )
    event({ method: 'offeredRefactor' });
  if (method === 'codeAction/resolve' && result?.edit?.documentChanges)
    event({
      method: 'resolvedRefactor',
      edits: result.edit.documentChanges.reduce((sum, d) => sum + d.edits.length, 0),
    });
  if (method === 'textDocument/hover')
    event({ method: 'hovered', elapsedMs, digest: result ? digest(result.contents) : null });
  if (method.startsWith('textDocument/semanticTokens') && Array.isArray(result?.data))
    event({
      method: 'tokens',
      request: method,
      count: result.data.length / 5,
      digest: digest(result.data),
    });
  if (method === 'textDocument/diagnostic')
    event({
      method: 'diagnostics',
      elapsedMs,
      rules: (result?.items ?? []).map((d) => String(d.code)),
    });
  if (method === 'textDocument/completion') {
    const labels = (Array.isArray(result) ? result : (result?.items ?? [])).map((i) => i.label);
    event({
      method: 'completed',
      elapsedMs,
      labels: ['quantity', 'invoice', 'home'].filter((i) => labels.includes(i)),
    });
  }
  if (method === 'textDocument/definition') {
    const locations = Array.isArray(result) ? result : result ? [result] : [];
    event({
      method: 'defined',
      elapsedMs,
      targets: locations.map((l) => ({
        uri: l.uri ?? l.targetUri,
        line: (l.range ?? l.targetSelectionRange)?.start.line,
      })),
    });
  }
  if (method === 'textDocument/formatting')
    event({ method: 'formatted', edits: Array.isArray(result) ? result.length : 0 });
  if (method === 'textDocument/rename')
    event({
      method: 'renamed',
      elapsedMs,
      edits:
        result?.documentChanges?.reduce((sum, d) => sum + (d.edits?.length ?? 0), 0) ??
        Object.values(result?.changes ?? {}).flat().length,
    });
}
function parser(direction) {
  let rest = Buffer.alloc(0);
  return (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    while (true) {
      const split = rest.indexOf('\r\n\r\n');
      if (split === -1) return;
      const len = Number(/Content-Length: *(\d+)/i.exec(rest.toString('ascii', 0, split))?.[1]);
      if (!Number.isSafeInteger(len) || len < 0 || len > 64 * 1024 * 1024)
        throw Error('Invalid LSP header');
      if (rest.length < split + 4 + len) return;
      observe(direction, JSON.parse(rest.toString('utf8', split + 4, split + 4 + len)));
      rest = rest.subarray(split + 4 + len);
    }
  };
}
const server = spawn(program, args, { stdio: ['pipe', 'pipe', 'inherit'] });
event({ method: 'spawn', pid: server.pid });
process.stdin.on('data', parser('in')).pipe(server.stdin);
server.stdout.on('data', parser('out')).pipe(process.stdout);
server.stdin.on('error', (e) => {
  if (e.code !== 'EPIPE') throw e;
});
process.on('SIGTERM', () => server.kill());
server.on('exit', (code) => {
  event({ method: 'exit', code });
  process.exit(code ?? 1);
});
