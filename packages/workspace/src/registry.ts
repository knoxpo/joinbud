import type { ComponentType } from 'react';
import type { TabProps } from './react.tsx';

/** Tab components by kind, shared by `registerTabKind` and the default UI. */
export const kinds = new Map<string, ComponentType<TabProps<never>>>();
