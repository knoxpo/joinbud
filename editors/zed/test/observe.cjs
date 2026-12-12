// Pass through the real server's stdio unchanged. Only synthetic fixture facts
// are written to the test trace; neither document contents nor message payloads are logged.
const { spawn } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const [name, program, ...args] = process.argv.slice(2);
if (!['joinbud', 'vtsls', 'biome'].includes(name) || !program || !process.env.JOINBUD_ZED_TRACE)
  throw Error('Missing isolated observer settings');
const pending = new Map();
function event(item) {
  appendFileSync(process.env.JOINBUD_ZED_TRACE, `${JSON.stringify({ server: name, ...item })}\n`);
}
function observe(direction, msg) {
  if (direction === 'in' && msg.method) {
    if (msg.id !== undefined) pending.set(msg.id, msg.method);
    if (msg.method === 'initialize')
      event({
        method: 'initialize',
        synthetic:
          msg.params.rootUri === process.env.JOINBUD_ZED_ROOT ||
          msg.params.workspaceFolders?.every((f) => f.uri === process.env.JOINBUD_ZED_ROOT),
      });
    const doc = msg.params?.textDocument;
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
  const method = pending.get(msg.id);
  if (!method) return;
  pending.delete(msg.id);
  const result = msg.result;
  if (method === 'textDocument/diagnostic')
    event({ method: 'diagnostics', rules: (result?.items ?? []).map((d) => String(d.code)) });
  if (method === 'textDocument/completion') {
    const labels = (Array.isArray(result) ? result : (result?.items ?? [])).map((i) => i.label);
    event({
      method: 'completed',
      labels: ['quantity', 'invoice', 'home'].filter((i) => labels.includes(i)),
    });
  }
  if (method === 'textDocument/formatting')
    event({ method: 'formatted', edits: Array.isArray(result) ? result.length : 0 });
  if (method === 'textDocument/rename')
    event({
      method: 'renamed',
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
