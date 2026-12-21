# Vue

[`toVueRef`](/docs/api/delta-vue/toVueRef) and [`toVueRow`](/docs/api/delta-vue/toVueRow) return read-only refs for templates, `computed` and `watch`. Each one ends with the current Vue effect scope, such as the component's. Nothing is subscribed during server rendering:

::example delta-vue#vue

Write through the Delta signal or collection, not the ref.
