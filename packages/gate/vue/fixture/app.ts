// The fixture's components, shared by the server render (run.ts) and the browser (main.ts).
import { defineComponent, h } from 'vue';
import { provideFeatures, type Reader, useFeature } from './features.ts';

const Theme = defineComponent({
  props: { part: { type: String as () => 'app.header' | 'app.footer', required: true } },
  setup(props) {
    const theme = useFeature(props.part);
    return () => h('output', { 'data-part': props.part }, theme.value.value);
  },
});
const Export = defineComponent(() => {
  const exporting = useFeature('app.export');
  return () => (exporting.value.available ? h('button', { id: 'export' }, 'Export') : null);
});
export const App = defineComponent({
  props: { reader: { type: Object as () => Reader, required: true } },
  setup({ reader }) {
    provideFeatures(reader);
    return () =>
      h('main', [h(Theme, { part: 'app.header' }), h(Theme, { part: 'app.footer' }), h(Export)]);
  },
});
