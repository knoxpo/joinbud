/** Per-engine ratio budgets (joinbud ÷ alien) for `bench:signals:check`; see signals-compare.ts. */
export default {
  bun: {
    'chain 1,000 deep': {
      subscribe: 2.9,
      effect: 2.9,
    },
    'fan-in 1,000 wide': {
      subscribe: 1.5,
      effect: 1.5,
    },
    'fan-out 1,000 observers': {
      subscribe: 1.7,
      effect: 2.5,
    },
    'deep: chain 50': {
      subscribe: 2.4,
      effect: 1.9,
    },
    'broad: 50 branches': {
      subscribe: 2.9,
      effect: 2.7,
    },
    'diamond: width 5': {
      subscribe: 1.9,
      effect: 1.8,
    },
    'triangle: 10': {
      subscribe: 2.1,
      effect: 2.1,
    },
    'mux: 100 in, 100 out': {
      subscribe: 3,
      effect: 2.2,
    },
    'repeated reads: 30': {
      subscribe: 1.6,
      effect: 1.5,
    },
    'unstable: dynamic deps': {
      subscribe: 1.5,
      effect: 1.5,
    },
    'avoidable propagation': {
      subscribe: 1.7,
      effect: 1.6,
    },
    'batch: 1,000 writes': {
      subscribe: 1.5,
      effect: 1.5,
    },
    'cellx: 1,000 layers': {
      subscribe: 1.8,
      effect: 1.7,
    },
    'create: signal+computed+observer': {
      subscribe: 2.6,
      effect: 5,
    },
    'render churn: mount, write, unmount': {
      subscribe: 3.8,
      effect: 3.9,
    },
  },
  node: {
    'chain 1,000 deep': {
      subscribe: 2.8,
      effect: 2.7,
    },
    'fan-in 1,000 wide': {
      subscribe: 1.5,
      effect: 1.6,
    },
    'fan-out 1,000 observers': {
      subscribe: 2,
      effect: 3.2,
    },
    'deep: chain 50': {
      subscribe: 2.9,
      effect: 2.7,
    },
    'broad: 50 branches': {
      subscribe: 3,
      effect: 3,
    },
    'diamond: width 5': {
      subscribe: 2.9,
      effect: 2.5,
    },
    'triangle: 10': {
      subscribe: 2.2,
      effect: 2.3,
    },
    'mux: 100 in, 100 out': {
      subscribe: 3.1,
      effect: 2.8,
    },
    'repeated reads: 30': {
      subscribe: 2.1,
      effect: 2.5,
    },
    'unstable: dynamic deps': {
      subscribe: 2.2,
      effect: 2.4,
    },
    'avoidable propagation': {
      subscribe: 2.9,
      effect: 3.1,
    },
    'batch: 1,000 writes': {
      subscribe: 1.5,
      effect: 1.5,
    },
    'cellx: 1,000 layers': {
      subscribe: 2.5,
      effect: 2.5,
    },
    'create: signal+computed+observer': {
      subscribe: 3.1,
      effect: 6.2,
    },
    'render churn: mount, write, unmount': {
      subscribe: 3.6,
      effect: 3.1,
    },
  },
};
