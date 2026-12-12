import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLinks } from './check-links';
import { checkRuntimeExamples, inventory } from './coverage';
import { createProgram } from './program';

// Construct a separate package for each mutation so failed samples never enter the
// shipped surface or change a contributor's working tree.
function inspect(
  source: string,
  consumer: string = 'import type { Item } from "./api"; export const value: Item = { key: "one" };',
) {
  const dir = mkdtempSync(join(tmpdir(), 'joinbud-docs-'));
  try {
    const entry = join(dir, 'api.ts');
    const example = join(dir, 'example.ts');
    writeFileSync(entry, source);
    writeFileSync(example, consumer);
    return inventory(createProgram([entry, example]), new Map([['@test/item', entry]]), [example]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const documented =
  '/** Identifies an item in the collection. */\nexport interface Item {\n/** Stable collection key. */\nkey: string;\n}';
test('rejects a missing member comment', () => {
  expect(() => inspect(documented.replace('/** Stable collection key. */', ''))).toThrow(
    'Missing TSDoc for key',
  );
});
test('rejects an undocumented callable signature', () => {
  expect(() => inspect(documented.replace('key: string;', 'key: string;\n(): string;'))).toThrow(
    'Missing TSDoc for ()',
  );
});
test('rejects missing parameter documentation and malformed TSDoc', () => {
  expect(() =>
    inspect('/** Finds a matching entry. */\nexport declare function lookup(id: string): string;'),
  ).toThrow('Missing @param id');
  expect(() =>
    inspect(documented.replace('Stable collection key.', 'Stable {@link } key.')),
  ).toThrow();
});
test('reports a renamed symbol link and an example with only an unused import', () => {
  expect(() =>
    checkLinks(
      inspect(documented.replace('Stable collection key.', 'Identifier for {@link Missing}.')),
    ),
  ).toThrow('Unresolved API link');
  expect(() => inspect(documented, 'import type { Item } from "./api";')).toThrow(
    'Missing checked example',
  );
});
test('includes inherited, re-exported, recursive and overloaded contracts', () => {
  const entries = inspect(`${documented}
  /** Recursive collection node. */
  export interface Tree extends Item {
    /** Child entries in traversal order. */
    children: Tree[];
  }
  export { Tree as Branch };
  /** Read one entry. */
  export declare function read(): Item;
  /**
   * Read several entries.
   * @param count - Number of entries requested.
   */
  export declare function read(count: number): Item[];`);
  expect(entries.find((e) => e.name === 'Branch')?.members.map((m) => m.name)).toEqual([
    'children',
    'key',
  ]);
  expect(entries.find((e) => e.name === 'read')?.members).toHaveLength(2);
});

test('traverses nested members of an inferred public return type', () => {
  const surface = `${documented}
  /** Provide a collection handle. */
  export function collection() {
    return {
      /** Collection status. */
      status: {
        /** Number of items currently held. */
        count: 1
      }
    };
  }`;
  const entries = inspect(surface);
  expect(entries.find((e) => e.name === 'collection')?.members.map((m) => m.name)).toEqual([
    'return.status',
    'return.status.count',
  ]);
  expect(() => inspect(surface.replace('/** Number of items currently held. */', ''))).toThrow(
    'Missing TSDoc for return.status.count',
  );
});

test('a covered interface cannot hide an unexercised public function', () => {
  const entries = inspect(
    `${documented}\n/** Clear the collection. */\nexport declare function clear(): void;`,
  );
  expect(() => checkRuntimeExamples(entries)).toThrow('@test/item!clear');
});
