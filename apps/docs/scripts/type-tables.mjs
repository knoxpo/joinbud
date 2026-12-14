// The native TypeScript 7 synchronous API uses Node's child-process pipe handles.
// This build worker returns plain property data to the Bun-based static site generator.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createGenerator, createProject } from 'fumadocs-typescript';

const requests = JSON.parse(readFileSync(0, 'utf8'));
const project = await createProject({ tsconfigPath: resolve('tsconfig.json') });
try {
  const generator = createGenerator({ project });
  const tables = {};
  for (const { key, path, name } of requests) {
    const matches = await generator.generateDocumentation({ path }, name);
    const table = matches.find((doc) => doc.name === name);
    if (!table) throw new Error(`Missing Fumadocs type table for ${key}`);
    // Symbol-keyed members arrive as `__@valueType@437`; show them as written, `[valueType]`.
    tables[key] = table.entries.map(({ name, type, required }) => ({
      name: name.replace(/^__@(.+)@\d+$/, '[$1]'),
      type,
      required,
    }));
  }
  process.stdout.write(JSON.stringify(tables));
} finally {
  project.close();
}
