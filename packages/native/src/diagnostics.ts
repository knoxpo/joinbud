import { relative } from 'node:path';
import type { SourceFile } from 'typescript';

export interface NativeDiagnostic {
  file: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  code: string;
  message: string;
  /** Warnings are reported but do not stop a build. Absent means error. */
  severity?: 'error' | 'warning';
}

export class NativeDiagnosticsError extends Error {
  constructor(readonly diagnostics: NativeDiagnostic[]) {
    super(diagnostics.map((item) => formatDiagnostic(item)).join('\n'));
  }
}

export function formatDiagnostic(diagnostic: NativeDiagnostic, root?: string): string {
  const file = root ? relative(root, diagnostic.file) || '.' : diagnostic.file;
  const label = diagnostic.severity === 'warning' ? 'warning: ' : '';
  return `${file}:${diagnostic.line}:${diagnostic.column} ${label}${diagnostic.message}`;
}

export function atSource(
  source: SourceFile,
  start: number,
  end: number,
  code: string,
  message: string,
): NativeDiagnostic {
  const a = source.getLineAndCharacterOfPosition(start);
  const b = source.getLineAndCharacterOfPosition(end);
  return {
    file: source.fileName,
    line: a.line + 1,
    column: a.character + 1,
    endLine: b.line + 1,
    endColumn: b.character + 1,
    code,
    message,
  };
}
