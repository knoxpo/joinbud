// The host and root methods used by this renderer are pinned to react-reconciler 0.34.0.
declare module 'react-reconciler' {
  import type {
    NativeButtonProps,
    NativeCommit,
    NativeEvent,
    NativeFilterProps,
    NativeHostRef,
    NativeHostTag,
    NativeSurfaceProps,
    NativeTableProps,
    NativeTimelineProps,
  } from '@joinbud/native-types';
  import type { Context, ReactNode } from 'react';

  export type HostProps = Record<string, unknown> &
    NativeButtonProps &
    Partial<NativeFilterProps & NativeSurfaceProps & NativeTableProps & NativeTimelineProps>;
  export interface EventHandler {
    readonly kind: NativeEvent['kind'];
    accepts(event: NativeEvent): boolean;
    dispatch(event: NativeEvent): void | Promise<void>;
  }

  export interface HostParent {
    children: HostNode[];
  }

  interface HostInstance extends HostParent {
    id: number;
    hidden?: boolean;
  }

  export interface HostElement extends HostInstance {
    tag: NativeHostTag;
    props: HostProps;
    ref: NativeHostRef;
  }

  export interface HostText extends HostInstance {
    tag: 'text';
    text: string;
    ref: Readonly<{ id: number; tag: 'text' }>;
  }

  export type HostNode = HostElement | HostText;

  export interface HostContainer extends HostParent {
    handlers: Map<number, EventHandler>;
    nextId: number;
    onCommit(commit: NativeCommit): void;
    revision: number;
  }

  type HostContext = object;
  type HostErrorHandler = (error: unknown) => void;

  interface HostConfig {
    isPrimaryRenderer: boolean;
    supportsMutation: boolean;
    supportsMicrotasks: boolean;
    supportsPersistence: boolean;
    supportsHydration: boolean;
    getRootHostContext(container: HostContainer): HostContext;
    getChildHostContext(context: HostContext, tag: string, container: HostContainer): HostContext;
    getPublicInstance(node: HostNode): HostNode['ref'];
    prepareForCommit(container: HostContainer): null;
    resetAfterCommit(container: HostContainer): void;
    createInstance(
      tag: string,
      props: Record<string, unknown>,
      container: HostContainer,
    ): HostElement;
    createTextInstance(text: string, container: HostContainer): HostText;
    finalizeInitialChildren(): boolean;
    shouldSetTextContent(): boolean;
    appendInitialChild(parent: HostElement, child: HostNode): void;
    appendChild(parent: HostElement, child: HostNode): void;
    appendChildToContainer(parent: HostContainer, child: HostNode): void;
    insertBefore(parent: HostElement, child: HostNode, before: HostNode): void;
    insertInContainerBefore(parent: HostContainer, child: HostNode, before: HostNode): void;
    removeChild(parent: HostElement, child: HostNode): void;
    removeChildFromContainer(parent: HostContainer, child: HostNode): void;
    clearContainer(container: HostContainer): void;
    commitUpdate(
      node: HostElement,
      tag: string,
      previous: HostProps,
      props: Record<string, unknown>,
    ): void;
    commitTextUpdate(node: HostText, previous: string, text: string): void;
    hideInstance(node: HostElement): void;
    unhideInstance(node: HostElement): void;
    hideTextInstance(node: HostText): void;
    unhideTextInstance(node: HostText): void;
    scheduleTimeout: typeof setTimeout;
    cancelTimeout: typeof clearTimeout;
    noTimeout: -1;
    scheduleMicrotask: typeof queueMicrotask;
    setCurrentUpdatePriority(value: number): void;
    getCurrentUpdatePriority(): number;
    resolveUpdatePriority(): number;
    resolveEventType(): string | null;
    resolveEventTimeStamp(): number;
    trackSchedulerEvent(): void;
    shouldAttemptEagerTransition(): boolean;
    maySuspendCommit(): boolean;
    maySuspendCommitOnUpdate(): boolean;
    maySuspendCommitInSyncRender(): boolean;
    preparePortalMount(container: HostContainer): void;
    detachDeletedInstance(node: HostElement): void;
    NotPendingTransition: null;
    HostTransitionContext: Context<null>;
  }

  const rootHandle: unique symbol;
  interface Root {
    readonly [rootHandle]: true;
  }

  interface Renderer {
    createContainer(
      container: HostContainer,
      tag: 1,
      hydrationCallbacks: null,
      strictMode: boolean,
      concurrentUpdatesByDefaultOverride: null,
      identifierPrefix: string,
      onUncaughtError: HostErrorHandler,
      onCaughtError: HostErrorHandler,
      onRecoverableError: HostErrorHandler,
      onDefaultTransitionIndicator: () => void,
    ): Root;
    updateContainer(element: ReactNode, root: Root, parent: null, callback: null): void;
    updateContainerSync(element: ReactNode, root: Root, parent: null, callback: null): void;
    discreteUpdates<T>(callback: () => T): T;
    flushSyncWork(): void;
  }

  export default function createReconciler(config: HostConfig): Renderer;
}

declare module 'react-reconciler/constants.js' {
  const constants: Readonly<{
    ConcurrentRoot: 1;
    DefaultEventPriority: number;
  }>;
  export default constants;
}
