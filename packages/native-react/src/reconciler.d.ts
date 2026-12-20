// The host and root methods used by this renderer are pinned to react-reconciler 0.34.0.
declare module 'react-reconciler' {
  import type { NativeCommand, NativeCommit, NativeHostTag } from '@joinbud/native-types';
  import type { Context, ReactNode } from 'react';
  import type { NativeDocument, NativeElement, NativeText } from './dom.ts';

  export type HostProps = Record<string, unknown>;

  export interface HostParent {
    children: HostNode[];
  }

  interface HostInstance extends HostParent {
    id: number;
    hidden?: boolean;
    parent?: HostElement;
    container: HostContainer;
    live?: { value?: string; checked?: boolean };
  }

  export interface HostElement extends HostInstance {
    tag: NativeHostTag;
    props: HostProps;
  }

  export interface HostText extends HostInstance {
    tag: 'text';
    text: string;
    props?: undefined;
  }

  export type HostNode = HostElement | HostText;

  /** The target of a `createPortal`, drawn above the page. */
  export interface HostPortal extends HostParent {
    portal: true;
    id: number;
    container: HostContainer;
  }

  export interface HostContainer extends HostParent {
    nodes: Map<number, HostNode>;
    portals: Set<HostPortal>;
    nextId: number;
    onCommit(commit: NativeCommit): void;
    onCommand?(command: NativeCommand): void;
    revision: number;
    document: NativeDocument;
  }

  type HostContext = object;
  type HostErrorHandler = (error: unknown) => void;

  interface HostConfig {
    isPrimaryRenderer: boolean;
    supportsMutation: boolean;
    supportsMicrotasks: boolean;
    supportsPersistence: boolean;
    supportsHydration: boolean;
    getRootHostContext(container: HostContainer | HostPortal): HostContext;
    getChildHostContext(
      context: HostContext,
      tag: string,
      container: HostContainer | HostPortal,
    ): HostContext;
    getPublicInstance(node: HostNode): NativeElement | NativeText;
    prepareForCommit(container: HostContainer | HostPortal): null;
    resetAfterCommit(container: HostContainer | HostPortal): void;
    createInstance(
      tag: string,
      props: Record<string, unknown>,
      container: HostContainer | HostPortal,
    ): HostElement;
    createTextInstance(text: string, container: HostContainer | HostPortal): HostText;
    finalizeInitialChildren(): boolean;
    shouldSetTextContent(): boolean;
    appendInitialChild(parent: HostElement, child: HostNode): void;
    appendChild(parent: HostElement, child: HostNode): void;
    appendChildToContainer(parent: HostContainer | HostPortal, child: HostNode): void;
    insertBefore(parent: HostElement, child: HostNode, before: HostNode): void;
    insertInContainerBefore(
      parent: HostContainer | HostPortal,
      child: HostNode,
      before: HostNode,
    ): void;
    removeChild(parent: HostElement, child: HostNode): void;
    removeChildFromContainer(parent: HostContainer | HostPortal, child: HostNode): void;
    clearContainer(container: HostContainer | HostPortal): void;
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
    preparePortalMount(container: HostContainer | HostPortal): void;
    detachDeletedInstance(node: HostNode): void;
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
