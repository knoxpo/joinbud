import { TSDocParser } from '@microsoft/tsdoc';
import ts from 'typescript-api';
import type { ApiMember } from '../src/model';

/** Public API inventory and the examples that reference each exported declaration. */
interface Entry extends ApiMember {
  /** Source package name. */
  packageName: string;
  /** Whether consumers can invoke or instantiate the exported value. */
  runtimeEntry: boolean;
  /** Interface declarations also receive a Fumadocs property table. */
  interfaceTable: boolean;
  /** Directly declared members in source order. */
  members: ApiMember[];
  /** Example filenames proving use through the package entry. */
  examples: string[];
}

function resolve(checker: ts.TypeChecker, symbol: ts.Symbol) {
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
}

const parser = new TSDocParser();
/** Records hold display text: TSDoc requires `\{`, `\}` and `\@` escapes that readers never see. */
const tsdocText = (text: string) => text.replace(/\\([{}@\\])/g, '$1');

function signatureText(node: ts.Declaration) {
  const source = node.getSourceFile();
  const printer = ts.createPrinter({ removeComments: true });
  if (ts.isFunctionDeclaration(node)) {
    node = ts.factory.updateFunctionDeclaration(
      node,
      node.modifiers,
      node.asteriskToken,
      node.name,
      node.typeParameters,
      node.parameters.map((p) =>
        ts.factory.updateParameterDeclaration(
          p,
          p.modifiers,
          p.dotDotDotToken,
          p.name,
          p.questionToken ??
            (p.initializer ? ts.factory.createToken(ts.SyntaxKind.QuestionToken) : undefined),
          p.type,
          undefined,
        ),
      ),
      node.type,
      undefined,
    );
  }
  return printer.printNode(ts.EmitHint.Unspecified, node, source);
}

function describe(node: ts.Declaration, name: string): ApiMember {
  const doc = ts.getJSDocCommentsAndTags(node).find(ts.isJSDoc);
  const description = ts.getTextOfJSDocComment(doc?.comment)?.trim();
  if (!doc || !description) throw new Error(`Missing TSDoc for ${name}`);
  const parsed = parser.parseString(doc.getText());
  const problems = parsed.log.messages.map((msg) => msg.text);
  const signature = node as ts.SignatureDeclaration;
  for (const param of signature.typeParameters ?? []) {
    if (!parsed.docComment.typeParams.tryGetBlockByName(param.name.getText())?.content.nodes.length)
      problems.push(`Missing @typeParam ${param.name.getText()}`);
  }
  for (const param of signature.parameters ?? []) {
    if (!parsed.docComment.params.tryGetBlockByName(param.name.getText())?.content.nodes.length)
      problems.push(`Missing @param ${param.name.getText()}`);
  }
  if (problems.length) throw new Error(`${name}: ${problems.join(', ')}`);
  return {
    name,
    description: tsdocText(description),
    signature: signatureText(node),
    notes:
      doc.tags?.map((tag) =>
        tsdocText(tag.getText())
          .replace(/\n\s*\* ?/g, '\n')
          .trimEnd(),
      ) ?? [],
  };
}

function usedInExample(checker: ts.TypeChecker, file: ts.SourceFile) {
  const declarations = new Set<ts.Declaration>();
  function add(symbol: ts.Symbol | undefined) {
    if (symbol) {
      for (const decl of resolve(checker, symbol).declarations ?? []) declarations.add(decl);
      // Instantiated members sometimes refer to a transient symbol; their source
      // declaration still identifies the original generic member.
      for (const root of checker.getRootSymbols(symbol)) {
        for (const decl of root.declarations ?? []) declarations.add(decl);
      }
    }
  }
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isIdentifier(node)) add(checker.getSymbolAtLocation(node));
    if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
      const type = checker.getContextualType(node.parent);
      if (type) add(checker.getNonNullableType(type).getProperty(node.name.getText()));
    }
    if (ts.isCallExpression(node)) {
      const decl = checker.getResolvedSignature(node)?.declaration;
      if (decl) declarations.add(decl);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return declarations;
}

/** Follow locally declared object shapes only. Recursive paths stop at their first repeated type;
 * standard library containers retain their declaration text without importing all of lib.d.ts. */
function objectMembers(
  checker: ts.TypeChecker,
  type: ts.Type,
  prefix: string,
  ancestors: ReadonlySet<ts.Type> = new Set(),
): ApiMember[] {
  if (!(type.flags & ts.TypeFlags.Object) || ancestors.has(type)) return [];
  const result: ApiMember[] = [];
  const seen = new Set(ancestors).add(type);
  for (const call of type.getCallSignatures()) {
    if (call.declaration && !ts.isFunctionTypeNode(call.declaration))
      result.push(describe(call.declaration, `${prefix}()`));
  }
  for (const prop of type.getProperties()) {
    for (const member of prop.declarations ?? []) {
      if (
        member.getSourceFile().hasNoDefaultLib ||
        member.getSourceFile().fileName.includes('/node_modules/')
      )
        continue;
      // Symbol-keyed members are named `__@valueType@188` internally, and the number shifts
      // with every file TypeScript loads; use the source spelling `[valueType]` instead.
      const name =
        prefix + (prop.name.startsWith('__@') ? checker.symbolToString(prop) : prop.name);
      result.push(describe(member, name));
      // Inline object literals have no standalone reference page; qualify their children here.
      const value = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(prop, member));
      if (value.getSymbol()?.name === '__type' || value.getSymbol()?.name === '__object') {
        result.push(...objectMembers(checker, value, `${name}.`, seen));
      }
    }
  }
  return result;
}

/** Validate the exported symbols, direct interface members, and their actual use by examples. */
export function inventory(
  program: ts.Program,
  packages: ReadonlyMap<string, string>,
  examplePaths: string[],
) {
  const checker = program.getTypeChecker();
  const examples = examplePaths.map((path) => {
    const file = program.getSourceFile(path);
    if (!file) throw new Error(`Example missing from program: ${path}`);
    return { path, used: usedInExample(checker, file) };
  });
  const entries: Entry[] = [];
  for (const [packageName, path] of packages) {
    const file = program.getSourceFile(path);
    const module = file && checker.getSymbolAtLocation(file);
    if (!module) throw new Error(`Missing module for ${packageName}: ${path}`);
    for (const exported of checker.getExportsOfModule(module)) {
      const symbol = resolve(checker, exported);
      const declarations = symbol.declarations ?? [];
      const decl = declarations[0];
      if (!decl) throw new Error(`Missing declaration for ${exported.name}`);
      const api = describe(decl, exported.name);
      const members: ApiMember[] = [];
      if (ts.isInterfaceDeclaration(decl) || ts.isTypeAliasDeclaration(decl)) {
        members.push(...objectMembers(checker, checker.getDeclaredTypeOfSymbol(symbol), ''));
      } else if (ts.isFunctionDeclaration(decl)) {
        const call = checker.getSignatureFromDeclaration(decl);
        const returned = call?.getReturnType();
        if (
          returned?.getSymbol()?.name === '__type' ||
          returned?.getSymbol()?.name === '__object'
        ) {
          members.push(...objectMembers(checker, returned, 'return.'));
        }
      }
      if (ts.isFunctionDeclaration(decl) && declarations.length > 1) {
        for (const candidate of declarations.filter((d) => ts.isFunctionDeclaration(d) && !d.body))
          members.push(describe(candidate, exported.name));
      }
      const coveredBy = examples
        .filter(({ used }) => declarations.some((d) => used.has(d)))
        .map(({ path }) => path);
      entries.push({
        ...api,
        packageName,
        interfaceTable: ts.isInterfaceDeclaration(decl),
        runtimeEntry: ts.isFunctionDeclaration(decl) || ts.isClassDeclaration(decl),
        members,
        examples: coveredBy,
      });
    }
  }
  for (const packageName of packages.keys()) {
    if (!entries.some((entry) => entry.packageName === packageName && entry.examples.length > 0))
      throw new Error(`Missing checked example for ${packageName}`);
  }
  if (entries.length === 0) throw new Error('Public API inventory is empty');
  return entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** Fail when a public callable or class is absent from every checked example. */
export function checkRuntimeExamples(entries: ReturnType<typeof inventory>) {
  const missing = entries.filter((entry) => entry.runtimeEntry && !entry.examples.length);
  if (missing.length)
    throw new Error(
      `Missing checked runtime examples for ${missing.map((e) => `${e.packageName}!${e.name}`).join(', ')}`,
    );
}

/** The checked-in inventory records example URLs rather than local source paths. */
export function inventorySnapshot(
  entries: ReturnType<typeof inventory>,
  exampleUrl: (path: string) => string,
) {
  return entries.map(({ examples, ...entry }) => ({
    ...entry,
    examples: examples.map(exampleUrl),
  }));
}

/** Fail when the checked-in inventory differs from the one generated from current comments. */
export function checkSnapshot(stored: string, snapshot: ReturnType<typeof inventorySnapshot>) {
  if (JSON.stringify(JSON.parse(stored)) !== JSON.stringify(snapshot))
    throw new Error('Stale API inventory. Run bun run docs:generate and review the change.');
}
