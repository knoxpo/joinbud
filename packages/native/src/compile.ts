import ts from 'typescript';
import { atSource, NativeDiagnosticsError } from './diagnostics.ts';

export const maxInput = 1_000_000;
const maxResult = BigInt(Number.MAX_SAFE_INTEGER);

export function compileFunction(file: string, text: string) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

  function point(offset: number) {
    const { line, character } = source.getLineAndCharacterOfPosition(offset);
    return { line: line + 1, column: character + 1 };
  }

  function fail(offset: number, message: string): never {
    throw new NativeDiagnosticsError([
      atSource(source, offset, Math.min(offset + 1, source.text.length), 'NATIVE_RUST', message),
    ]);
  }

  // The pinned TypeScript parser stores syntax errors on its source file.
  const syntax = (source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] })
    .parseDiagnostics[0];
  if (syntax) {
    fail(syntax.start ?? 0, ts.flattenDiagnosticMessageText(syntax.messageText, '\n'));
  }

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      fail(
        statement.getStart(source),
        `Native function cannot import ${statement.moduleSpecifier.getText(source)}`,
      );
    }
    if (ts.isImportEqualsDeclaration(statement)) {
      fail(
        statement.getStart(source),
        `Native function cannot import ${statement.moduleReference.getText(source)}`,
      );
    }
  }

  const [fn] = source.statements;
  if (
    source.statements.length !== 1 ||
    !fn ||
    !ts.isFunctionDeclaration(fn) ||
    !fn.name ||
    fn.modifiers?.length !== 1 ||
    fn.modifiers[0].kind !== ts.SyntaxKind.ExportKeyword ||
    fn.asteriskToken ||
    fn.typeParameters ||
    fn.type?.kind !== ts.SyntaxKind.NumberKeyword ||
    !fn.body ||
    fn.body.statements.length !== 1 ||
    !ts.isReturnStatement(fn.body.statements[0]) ||
    !fn.body.statements[0].expression
  ) {
    fail(
      fn?.getStart(source) ?? 0,
      'Expected one exported function with a number return type and a single return expression',
    );
  }

  const names = new Map<string, string>();
  for (const param of fn.parameters) {
    if (
      !ts.isIdentifier(param.name) ||
      param.name.text === 'this' ||
      names.has(param.name.text) ||
      param.type?.kind !== ts.SyntaxKind.NumberKeyword ||
      param.dotDotDotToken ||
      param.initializer ||
      param.questionToken ||
      param.modifiers
    ) {
      fail(param.getStart(source), 'Expected a unique required parameter with type number');
    }
    names.set(param.name.text, `arg${names.size}`);
  }

  function lower(node: ts.Expression): { rust: string; upper: bigint } {
    if (ts.isParenthesizedExpression(node)) {
      return lower(node.expression);
    }
    if (ts.isIdentifier(node)) {
      const rust = names.get(node.text);
      if (rust !== undefined) return { rust, upper: BigInt(maxInput) };
    }
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      if (Number.isSafeInteger(value) && value >= 0) {
        return { rust: String(value), upper: BigInt(value) };
      }
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.AsteriskToken) {
        const left = lower(node.left);
        const right = lower(node.right);
        const upper =
          op === ts.SyntaxKind.PlusToken ? left.upper + right.upper : left.upper * right.upper;
        if (upper > maxResult) {
          fail(node.getStart(source), "Expression may exceed JavaScript's safe integer range");
        }
        const symbol = op === ts.SyntaxKind.PlusToken ? '+' : '*';
        return { rust: `(${left.rust} ${symbol} ${right.rust})`, upper };
      }
    }
    fail(
      node.getStart(source),
      'Supported expressions use nonnegative integer literals, parameters, addition, multiplication and parentheses',
    );
  }

  const expression = fn.body.statements[0].expression;
  const start = point(expression.getStart(source));
  const end = point(expression.end);
  const lowered = lower(expression);
  const rustArgs = [...names.values()].map((name) => `${name}: u64`).join(', ');
  const callArgs = [...names.values()].map((_, index) => `args[${index}]`).join(', ');
  const expressionRust = lowered.rust.replace(/^\((.*)\)$/, '$1');
  return {
    name: fn.name.text,
    arity: names.size,
    rust: [
      `// Generated from ${JSON.stringify(file)} at ${start.line}:${start.column}.`,
      `pub(crate) const PARAM_COUNT: usize = ${names.size};`,
      `pub(crate) const INPUT_MAX: u64 = ${maxInput};`,
      `fn calculate(${rustArgs}) -> u64 {`,
      `    ${expressionRust}`,
      '}',
      'pub(crate) fn invoke(args: &[u64]) -> u64 {',
      `    calculate(${callArgs})`,
      '}',
      'fn main() -> Result<(), Box<dyn std::error::Error>> {',
      '    let args: Vec<u64> = std::env::args().skip(1)',
      '        .map(|value| value.parse()).collect::<Result<_, _>>()?;',
      '    if args.len() != PARAM_COUNT || args.iter().any(|&value| value > INPUT_MAX) {',
      '        return Err(format!("Expected {PARAM_COUNT} integers between 0 and {INPUT_MAX}").into());',
      '    }',
      '    println!("{}", invoke(&args));',
      '    Ok(())',
      '}',
      '',
    ].join('\n'),
    sourceMap: { generatedLine: 5, source: file, start, end },
  };
}
