<script>
import { featureStore } from '../src/index.ts';

const { reader } = $props();
// biome-ignore lint/correctness/noUnusedVariables: the markup reads it.
const home = $derived(featureStore(reader, 'home'));
</script>

<output id="home">{$home.available ? $home.value : 'off'}</output>
