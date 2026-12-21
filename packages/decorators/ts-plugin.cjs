'use strict';
/**
 * tsserver plugin: decorated functions in editors that use tsserver (VS Code's built-in
 * TypeScript, vtsls in Zed, Sublime, …), for TS 5 and 6.
 *
 *   { "compilerOptions": { "plugins": [{ "name": "@joinbud/decorators" }] } }
 *
 * tsserver resolves plugins without package `exports`, so it reaches this file through `main`;
 * ES module importers of `@joinbud/decorators` still get the runtime through `exports`.
 *
 * The language service sees each decorated module in check mode: the decorators blanked to
 * spaces of the same length and a tail of `__jbDecorate(f, [...])` calls that check them. Every
 * authored offset is unchanged, so only positions inside a decorator and results in the tail
 * need mapping. CommonJS because tsserver loads plugins with require(); the lowering module is
 * ESM, which needs Node 20.19 / 22.12 or later (require of ES modules).
 */
const { lower } = require('./dist/lower.js');

const sourceFile = /\.[cm]?[tj]sx?$/;
// Methods whose second argument is a position in the file named by the first.
const positional = [
  'getQuickInfoAtPosition',
  'getDefinitionAtPosition',
  'getDefinitionAndBoundSpan',
  'getTypeDefinitionAtPosition',
  'getImplementationAtPosition',
  'getCompletionsAtPosition',
  'getCompletionEntryDetails',
  'getSignatureHelpItems',
  'getReferencesAtPosition',
  'findReferences',
  'getDocumentHighlights',
  'getRenameInfo',
  'findRenameLocations',
];
const spanKeys = ['textSpan', 'contextSpan', 'applicableSpan', 'replacementSpan', 'triggerSpan'];

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}
function toPosition(starts, offset) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo, character: offset - starts[lo] };
}

function init({ typescript: ts }) {
  function create(info) {
    // Off in projects that do not install @joinbud/decorators (VS Code loads it for every one).
    const dir = info.project.getCurrentDirectory?.();
    if (dir) {
      try {
        require.resolve('@joinbud/decorators/package.json', { paths: [dir] });
      } catch {
        return info.languageService;
      }
    }
    const log = (message) =>
      info.project.projectService.logger.info(`[joinbud-decorators] ${message}`);
    const host = info.languageServiceHost;
    const snapshotOf = host.getScriptSnapshot.bind(host);
    /** Authored snapshot → lowered entry; a new snapshot means new text. */
    const seen = new WeakMap();
    /** File name → the latest lowered entry, for mapping results. */
    const byFile = new Map();

    function entryFor(fileName, snapshot) {
      let entry = seen.get(snapshot);
      if (entry === undefined) {
        const text = snapshot.getText(0, snapshot.getLength());
        let out = null;
        try {
          out = lower(fileName, text, { mode: 'check' });
        } catch (error) {
          log(`lowering ${fileName} failed: ${error}`);
        }
        entry = out && {
          out,
          length: text.length,
          source: lineStarts(text),
          generated: lineStarts(out.code),
          snapshot: ts.ScriptSnapshot.fromString(out.code),
        };
        seen.set(snapshot, entry);
      }
      if (entry) byFile.set(fileName, entry);
      else byFile.delete(fileName);
      return entry;
    }

    host.getScriptSnapshot = (fileName) => {
      const snapshot = snapshotOf(fileName);
      if (!snapshot || !sourceFile.test(fileName) || fileName.includes('/node_modules/'))
        return snapshot;
      return entryFor(fileName, snapshot)?.snapshot ?? snapshot;
    };

    const entry = (fileName) => byFile.get(fileName);
    /** Authored offset → offset in the lowered text (moves only inside a decorator). */
    function forward(fileName, offset) {
      const e = entry(fileName);
      if (!e) return offset;
      const p = e.out.toGenerated(toPosition(e.source, offset));
      return e.generated[p.line] + p.character;
    }
    /** Lowered span → authored span; spans in the tail land on their decorator. */
    function back(fileName, span) {
      const e = entry(fileName);
      if (!e || span.start < e.length) return span;
      const p = e.out.toSource(toPosition(e.generated, span.start));
      const start = e.source[p.line] + p.character;
      return { start, length: Math.min(span.length, Math.max(e.length - start, 0)) };
    }
    function mapResult(value, fileName, depth = 0) {
      if (!value || typeof value !== 'object' || depth > 6) return value;
      if (Array.isArray(value)) {
        for (const item of value) mapResult(item, fileName, depth + 1);
        return value;
      }
      const file = typeof value.fileName === 'string' ? value.fileName : fileName;
      for (const key of spanKeys)
        if (value[key] && typeof value[key].start === 'number') value[key] = back(file, value[key]);
      for (const key of Object.keys(value))
        if (!spanKeys.includes(key) && value[key] && typeof value[key] === 'object')
          mapResult(value[key], file, depth + 1);
      return value;
    }
    function mapDiagnostics(fileName, diagnostics) {
      return diagnostics.map((d) =>
        d.file &&
        typeof d.start === 'number' &&
        d.start >= (entry(fileName)?.length ?? Number.POSITIVE_INFINITY)
          ? { ...d, ...back(fileName, { start: d.start, length: d.length ?? 0 }) }
          : d,
      );
    }

    const ls = info.languageService;
    const proxy = Object.create(null);
    for (const key of Object.keys(ls)) proxy[key] = (...args) => ls[key](...args);
    for (const name of positional) {
      if (typeof ls[name] !== 'function') continue;
      proxy[name] = (fileName, position, ...rest) =>
        mapResult(ls[name](fileName, forward(fileName, position), ...rest), fileName);
    }
    proxy.getSyntacticDiagnostics = (fileName) =>
      mapDiagnostics(fileName, ls.getSyntacticDiagnostics(fileName));
    proxy.getSuggestionDiagnostics = (fileName) =>
      mapDiagnostics(fileName, ls.getSuggestionDiagnostics(fileName));
    proxy.getSemanticDiagnostics = (fileName) => {
      const diagnostics = mapDiagnostics(fileName, ls.getSemanticDiagnostics(fileName));
      const e = entry(fileName);
      const file = ls.getProgram()?.getSourceFile(fileName);
      if (!e || !file) return diagnostics;
      // JB-DEC-001/002 from the lowering itself.
      for (const d of e.out.diagnostics)
        diagnostics.push({
          file,
          start: e.source[d.line - 1] + d.column - 1,
          length: 1,
          messageText: `${d.code} ${d.message}`,
          category: ts.DiagnosticCategory.Error,
          code: 90_000,
          source: 'joinbud-decorators',
        });
      return diagnostics;
    };
    log('enabled');
    return proxy;
  }
  return { create };
}

module.exports = init;
