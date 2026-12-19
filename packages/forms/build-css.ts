// Each part is also published on its own, so an app can load only the styles of the widgets it
// renders. `styles.css` remains the whole set.
const parts = {
  base: 'styles.css',
  input: 'widgets/input/style.css',
  choice: 'widgets/choice/choice.css',
  matrix: 'widgets/matrix/matrix.css',
  'rich-text': 'widgets/rich-text/style.css',
};
const styles = await Promise.all(
  Object.values(parts).map((file) => Bun.file(new URL(`./src/ui/${file}`, import.meta.url)).text()),
);
await Promise.all([
  Bun.write(new URL('./dist/ui/styles.css', import.meta.url), styles.join('\n')),
  Bun.write(new URL('./dist/ui/styles.d.ts', import.meta.url), 'export {};\n'),
  ...Object.keys(parts).map((name, index) =>
    Bun.write(new URL(`./dist/ui/styles/${name}.css`, import.meta.url), styles[index]),
  ),
]);
