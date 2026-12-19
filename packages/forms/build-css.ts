const files = [
  'styles.css',
  'widgets/input/style.css',
  'widgets/choice/choice.css',
  'widgets/matrix/matrix.css',
  'widgets/rich-text/style.css',
];
const styles = await Promise.all(
  files.map((file) => Bun.file(new URL(`./src/ui/${file}`, import.meta.url)).text()),
);
await Promise.all([
  Bun.write(new URL('./dist/ui/styles.css', import.meta.url), styles.join('\n')),
  Bun.write(new URL('./dist/ui/styles.d.ts', import.meta.url), 'export {};\n'),
]);
