import { createInjector, inject, injectable, onActivate, onDispose, serviceOf, token } from '@joinbud/di';
import { InjectionProvider, useInject, useSignalValue, withProviders } from '@joinbud/react';
import { computed, type ReadonlySignal, signal, type WritableSignal } from '@joinbud/signals';
import * as preact from '@preact/signals-core';
import {
  type ComponentType,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import { createStore, type StoreApi, useStore } from 'zustand';
import { Box, bump, log, usePreact } from './counting';

/*
 * The DI scopes scenario: two workspaces, each with two editors. A workspace shows the total
 * words of its own editors; each editor owns its draft. Nothing is provided at the app root.
 * Joinbud scopes a Workspace service per workspace and a Draft service per editor, and each
 * Draft finds its own Workspace by walking up the injector tree. The other libraries build the
 * same nesting by hand from React context and effects. The input bar feeds every implementation
 * the same keystrokes, as a user typing would.
 */

type WorkspaceId = '1' | '2';
type Slot = '1A' | '1B' | '2A' | '2B';
const slots: Slot[] = ['1A', '1B', '2A', '2B'];
export const input = Object.fromEntries(slots.map((slot) => [slot, signal('')])) as Record<
  Slot,
  WritableSignal<string>
>;
/** Editor 2·B can be closed, to show what each library does when a scope ends. */
export const open2B = signal(true);
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const label = (slot: Slot) => `${slot[0]}·${slot[1]}`;

function TextView({ text }: { text: string }) {
  return (
    <p className="truncate font-mono text-xs">
      {text || <span className="text-fd-muted-foreground">nothing typed</span>}
    </p>
  );
}
function CountView({ count }: { count: number }) {
  return <p className="text-xs">{count} words</p>;
}
function TotalView({ total }: { total: number }) {
  return (
    <p className="text-xs">
      Total <span className="font-mono font-semibold">{total}</span> words
    </p>
  );
}

interface Parts {
  Probe: ComponentType;
  Workspace: ComponentType<{ id: WorkspaceId; children: ReactNode }>;
  Editor: ComponentType<{ slot: Slot }>;
}

/** The shared layout: a probe at the app root, then two workspaces of two editors each. */
function Root({ parts: { Probe, Workspace, Editor } }: { parts: Parts }) {
  const open = useSignalValue(open2B);
  return (
    <Box name="App">
      <Probe />
      <Workspace id="1">
        <Editor slot="1A" />
        <Editor slot="1B" />
      </Workspace>
      <Workspace id="2">
        <Editor slot="2A" />
        {open && <Editor slot="2B" />}
      </Workspace>
    </Box>
  );
}

function required<T>(value: T | null): T {
  if (!value) throw new Error('Missing context');
  return value;
}

// --- Joinbud: Workspace and Draft services, scoped by injectors --------------------------------

const WorkspaceName = token<WorkspaceId>('WorkspaceName');
const EditorSlot = token<Slot>('EditorSlot');
// Neither service has `providedIn`: each exists only where a provider lists it.
@injectable()
function createWorkspace() {
  const name = inject(WorkspaceName);
  const drafts = signal<ReadonlySignal<number>[]>([]);
  const total = computed(() => {
    bump('joinbud', 'derive');
    return drafts().reduce((sum, draft) => sum + draft(), 0);
  });
  /** Adds a draft's word count to this workspace; returns its removal. */
  const add = (count: ReadonlySignal<number>) => {
    drafts.update((list) => [...list, count]);
    return () => drafts.update((list) => list.filter((entry) => entry !== count));
  };
  return { name, total, add };
}
const Workspace = serviceOf(createWorkspace);

@injectable()
function createDraft() {
  // Resolved from the nearest injector that provides it: this editor's own workspace.
  const workspace = inject(Workspace);
  const slot = inject(EditorSlot);
  const text = signal('');
  const count = computed(() => {
    bump('joinbud', 'derive');
    return words(text());
  });
  onActivate(() => {
    const leave = workspace.add(count);
    const stop = input[slot].subscribe((next) => text.set(next));
    log('joinbud', `Draft ${label(slot)} joined Workspace ${workspace.name}`);
    return () => {
      stop();
      leave();
      log('joinbud', `Draft ${label(slot)} left Workspace ${workspace.name}`);
    };
  });
  onDispose(() => log('joinbud', `Draft ${label(slot)} disposed`));
  return { text, count };
}
const Draft = serviceOf(createDraft);
/** The app's own root injector: it provides neither service. */
const app = createInjector();
app.activate();
const workspaceProviders = {
  '1': [{ provide: WorkspaceName, useValue: '1' }, Workspace],
  '2': [{ provide: WorkspaceName, useValue: '2' }, Workspace],
};
const editorProviders = {
  '1A': [{ provide: EditorSlot, useValue: '1A' }, Draft],
  '1B': [{ provide: EditorSlot, useValue: '1B' }, Draft],
  '2A': [{ provide: EditorSlot, useValue: '2A' }, Draft],
  '2B': [{ provide: EditorSlot, useValue: '2B' }, Draft],
};
const missingAtRoot = [
  app.get(Workspace, { optional: true }) === undefined && Workspace.name,
  app.get(Draft, { optional: true }) === undefined && Draft.name,
]
  .filter(Boolean)
  .join(' and ');

function JoinbudProbe() {
  return (
    <Box name="App injector">
      <p className="text-[11px] text-fd-muted-foreground">
        {missingAtRoot ? `${missingAtRoot}: not provided here` : 'provided here'}
      </p>
    </Box>
  );
}
function JoinbudTotal() {
  return (
    <Box name="Total">
      <TotalView total={useSignalValue(useInject(Workspace).total)} />
    </Box>
  );
}
// One component per workspace and per editor, each with its providers fixed at load. The body
// reads which workspace or slot it is from the injector that its providers created.
function JoinbudWorkspaceBody({ children }: { children: ReactNode }) {
  return (
    <Box name={`Workspace ${useInject(WorkspaceName)}`} className="jb-scope">
      <JoinbudTotal />
      {children}
    </Box>
  );
}
const joinbudWorkspaces = {
  '1': withProviders(workspaceProviders['1'], JoinbudWorkspaceBody),
  '2': withProviders(workspaceProviders['2'], JoinbudWorkspaceBody),
};
function JoinbudWorkspace({ id, children }: { id: WorkspaceId; children: ReactNode }) {
  const Scope = joinbudWorkspaces[id];
  return <Scope>{children}</Scope>;
}
function JoinbudText() {
  return (
    <Box name="Text">
      <TextView text={useSignalValue(useInject(Draft).text)} />
    </Box>
  );
}
function JoinbudCount() {
  return (
    <Box name="WordCount">
      <CountView count={useSignalValue(useInject(Draft).count)} />
    </Box>
  );
}
function JoinbudEditorBody() {
  return (
    <Box name={`Editor ${label(useInject(EditorSlot))}`} className="jb-scope">
      <JoinbudText />
      <JoinbudCount />
    </Box>
  );
}
const joinbudEditors = {
  '1A': withProviders(editorProviders['1A'], JoinbudEditorBody),
  '1B': withProviders(editorProviders['1B'], JoinbudEditorBody),
  '2A': withProviders(editorProviders['2A'], JoinbudEditorBody),
  '2B': withProviders(editorProviders['2B'], JoinbudEditorBody),
};
function JoinbudEditor({ slot }: { slot: Slot }) {
  const Scope = joinbudEditors[slot];
  return <Scope />;
}
function JoinbudRoot({ children }: { children: ReactNode }) {
  return <InjectionProvider injector={app}>{children}</InjectionProvider>;
}

// --- Plain React: state in components, context to pass it down and report it up ---------------

interface PlainWorkspaceValue {
  total: number;
  report: (slot: Slot, count: number | null) => void;
}
const PlainWorkspaceContext = createContext<PlainWorkspaceValue | null>(null);
const PlainDraftContext = createContext({ text: '', count: 0 });

function PlainProbe() {
  const found = useContext(PlainWorkspaceContext);
  return (
    <Box name="App">
      <p className="text-[11px] text-fd-muted-foreground">
        {found ? 'workspace found' : 'No workspace context here'}
      </p>
    </Box>
  );
}
function PlainWorkspace({ id, children }: { id: WorkspaceId; children: ReactNode }) {
  const [counts, setCounts] = useState<Partial<Record<Slot, number>>>({});
  const report = useCallback((slot: Slot, count: number | null) => {
    setCounts((current) => {
      const next = { ...current };
      if (count === null) delete next[slot];
      else next[slot] = count;
      return next;
    });
  }, []);
  bump('plain', 'derive');
  const total = Object.values(counts).reduce((sum, count) => sum + (count ?? 0), 0);
  return (
    <PlainWorkspaceContext.Provider value={{ total, report }}>
      <Box name={`Workspace ${id}`} className="jb-scope">
        <PlainTotal />
        {children}
      </Box>
    </PlainWorkspaceContext.Provider>
  );
}
function PlainTotal() {
  return (
    <Box name="Total">
      <TotalView total={useContext(PlainWorkspaceContext)?.total ?? 0} />
    </Box>
  );
}
function PlainEditor({ slot }: { slot: Slot }) {
  const report = useContext(PlainWorkspaceContext)?.report;
  const [text, setText] = useState('');
  bump('plain', 'derive');
  const count = words(text);
  useEffect(() => {
    const stop = input[slot].subscribe(setText);
    log('plain', `Editor ${label(slot)} mounted`);
    return () => {
      stop();
      log('plain', `Editor ${label(slot)} unmounted; your effect reports it`);
    };
  }, [slot]);
  // Your wiring: report the count up, and take it back on unmount.
  useEffect(() => report?.(slot, count), [report, slot, count]);
  useEffect(() => () => report?.(slot, null), [report, slot]);
  return (
    <PlainDraftContext.Provider value={{ text, count }}>
      <Box name={`Editor ${label(slot)}`} className="jb-scope">
        <PlainText />
        <PlainCount />
      </Box>
    </PlainDraftContext.Provider>
  );
}
function PlainText() {
  return (
    <Box name="Text">
      <TextView text={useContext(PlainDraftContext).text} />
    </Box>
  );
}
function PlainCount() {
  return (
    <Box name="WordCount">
      <CountView count={useContext(PlainDraftContext).count} />
    </Box>
  );
}

// --- Zustand: a store per workspace and per editor, passed by context --------------------------

interface WorkspaceState {
  counts: Partial<Record<Slot, number>>;
}
interface DraftState {
  text: string;
}
const ZustandWorkspaceContext = createContext<StoreApi<WorkspaceState> | null>(null);
const ZustandDraftContext = createContext<StoreApi<DraftState> | null>(null);
const totalOf = (state: WorkspaceState) => {
  bump('zustand', 'derive');
  return Object.values(state.counts).reduce((sum, count) => sum + (count ?? 0), 0);
};
const countOf = (state: DraftState) => {
  bump('zustand', 'derive');
  return words(state.text);
};
const textOf = (state: DraftState) => state.text;

function ZustandProbe() {
  const found = useContext(ZustandWorkspaceContext);
  return (
    <Box name="App">
      <p className="text-[11px] text-fd-muted-foreground">
        {found ? 'workspace found' : 'No workspace store here'}
      </p>
    </Box>
  );
}
function ZustandWorkspace({ id, children }: { id: WorkspaceId; children: ReactNode }) {
  const [store] = useState(() => createStore<WorkspaceState>(() => ({ counts: {} })));
  return (
    <ZustandWorkspaceContext.Provider value={store}>
      <Box name={`Workspace ${id}`} className="jb-scope">
        <ZustandTotal />
        {children}
      </Box>
    </ZustandWorkspaceContext.Provider>
  );
}
function ZustandTotal() {
  return (
    <Box name="Total">
      <TotalView total={useStore(required(useContext(ZustandWorkspaceContext)), totalOf)} />
    </Box>
  );
}
function ZustandEditor({ slot }: { slot: Slot }) {
  const workspace = required(useContext(ZustandWorkspaceContext));
  const [store] = useState(() => createStore<DraftState>(() => ({ text: '' })));
  useEffect(() => {
    // Your wiring: feed the draft, mirror its count into the workspace, remove it on unmount.
    const setCount = (count: number | null) =>
      workspace.setState((state) => {
        const counts = { ...state.counts };
        if (count === null) delete counts[slot];
        else counts[slot] = count;
        return { counts };
      });
    const stopInput = input[slot].subscribe((text) => store.setState({ text }));
    const stopMirror = store.subscribe((state) => setCount(words(state.text)));
    setCount(words(store.getState().text));
    log('zustand', `Store ${label(slot)} mounted`);
    return () => {
      stopInput();
      stopMirror();
      setCount(null);
      log('zustand', `Store ${label(slot)} unmounted; your effect removes it`);
    };
  }, [slot, store, workspace]);
  return (
    <ZustandDraftContext.Provider value={store}>
      <Box name={`Editor ${label(slot)}`} className="jb-scope">
        <ZustandText />
        <ZustandCount />
      </Box>
    </ZustandDraftContext.Provider>
  );
}
function ZustandText() {
  return (
    <Box name="Text">
      <TextView text={useStore(required(useContext(ZustandDraftContext)), textOf)} />
    </Box>
  );
}
function ZustandCount() {
  return (
    <Box name="WordCount">
      <CountView count={useStore(required(useContext(ZustandDraftContext)), countOf)} />
    </Box>
  );
}

// --- Preact Signals: signals per workspace and per editor, passed by context -------------------

interface PreactWorkspace {
  drafts: preact.Signal<preact.ReadonlySignal<number>[]>;
  total: preact.ReadonlySignal<number>;
}
interface PreactDraft {
  text: preact.Signal<string>;
  count: preact.ReadonlySignal<number>;
}
const PreactWorkspaceContext = createContext<PreactWorkspace | null>(null);
const PreactDraftContext = createContext<PreactDraft | null>(null);

function PreactProbe() {
  const found = useContext(PreactWorkspaceContext);
  return (
    <Box name="App">
      <p className="text-[11px] text-fd-muted-foreground">
        {found ? 'workspace found' : 'No workspace signals here'}
      </p>
    </Box>
  );
}
function PreactWorkspaceScope({ id, children }: { id: WorkspaceId; children: ReactNode }) {
  const [workspace] = useState<PreactWorkspace>(() => {
    const drafts = preact.signal<preact.ReadonlySignal<number>[]>([]);
    const total = preact.computed(() => {
      bump('preact', 'derive');
      return drafts.value.reduce((sum, draft) => sum + draft.value, 0);
    });
    return { drafts, total };
  });
  return (
    <PreactWorkspaceContext.Provider value={workspace}>
      <Box name={`Workspace ${id}`} className="jb-scope">
        <PreactTotal />
        {children}
      </Box>
    </PreactWorkspaceContext.Provider>
  );
}
function PreactTotal() {
  return (
    <Box name="Total">
      <TotalView total={usePreact(required(useContext(PreactWorkspaceContext)).total)} />
    </Box>
  );
}
function PreactEditor({ slot }: { slot: Slot }) {
  const workspace = required(useContext(PreactWorkspaceContext));
  const [draft] = useState<PreactDraft>(() => {
    const text = preact.signal('');
    const count = preact.computed(() => {
      bump('preact', 'derive');
      return words(text.value);
    });
    return { text, count };
  });
  useEffect(() => {
    // Your wiring: feed the draft, add it to the workspace, remove it on unmount.
    const stop = input[slot].subscribe((text) => {
      draft.text.value = text;
    });
    workspace.drafts.value = [...workspace.drafts.value, draft.count];
    log('preact', `Signals ${label(slot)} mounted`);
    return () => {
      stop();
      workspace.drafts.value = workspace.drafts.value.filter((entry) => entry !== draft.count);
      log('preact', `Signals ${label(slot)} unmounted; your effect removes them`);
    };
  }, [slot, draft, workspace]);
  return (
    <PreactDraftContext.Provider value={draft}>
      <Box name={`Editor ${label(slot)}`} className="jb-scope">
        <PreactText />
        <PreactCount />
      </Box>
    </PreactDraftContext.Provider>
  );
}
function PreactText() {
  return (
    <Box name="Text">
      <TextView text={usePreact(required(useContext(PreactDraftContext)).text)} />
    </Box>
  );
}
function PreactCount() {
  return (
    <Box name="WordCount">
      <CountView count={usePreact(required(useContext(PreactDraftContext)).count)} />
    </Box>
  );
}

const parts: Record<'plain' | 'zustand' | 'preact' | 'joinbud', Parts> = {
  plain: { Probe: PlainProbe, Workspace: PlainWorkspace, Editor: PlainEditor },
  zustand: { Probe: ZustandProbe, Workspace: ZustandWorkspace, Editor: ZustandEditor },
  preact: { Probe: PreactProbe, Workspace: PreactWorkspaceScope, Editor: PreactEditor },
  joinbud: { Probe: JoinbudProbe, Workspace: JoinbudWorkspace, Editor: JoinbudEditor },
};
export const scopeTrees = {
  plain: () => <Root parts={parts.plain} />,
  zustand: () => <Root parts={parts.zustand} />,
  preact: () => <Root parts={parts.preact} />,
  joinbud: () => (
    <JoinbudRoot>
      <Root parts={parts.joinbud} />
    </JoinbudRoot>
  ),
};

/** Typing here feeds every implementation, as a user typing in each editor would. */
export function ScopeControls(): ReactNode {
  const open = useSignalValue(open2B);
  return (
    <div className="mb-3 grid gap-2 border bg-fd-card/80 p-2.5 text-xs">
      <div className="grid gap-2 @lg:grid-cols-2">
        {slots.map((slot) => (
          <SlotInput key={slot} slot={slot} disabled={slot === '2B' && !open} />
        ))}
      </div>
      <button
        type="button"
        className="border px-3 py-1 font-medium transition hover:border-fd-primary/60"
        onClick={() => {
          if (open) input['2B'].set('');
          open2B.set(!open);
        }}
      >
        {open ? 'Close editor 2·B' : 'Open editor 2·B'}
      </button>
    </div>
  );
}
function SlotInput({ slot, disabled }: { slot: Slot; disabled: boolean }) {
  const value = useSignalValue(input[slot]);
  return (
    <label className="flex items-center gap-2">
      <span className="w-12 shrink-0 font-mono text-fd-muted-foreground">{label(slot)}</span>
      <input
        className="min-w-0 flex-1 border bg-fd-background px-2 py-1 outline-none focus:border-fd-primary disabled:opacity-40"
        value={value}
        disabled={disabled}
        placeholder={`Workspace ${slot[0]}, editor ${slot[1]}`}
        onChange={(event) => input[slot].set(event.target.value)}
      />
    </label>
  );
}

export const scopeSignals: Array<[string, ReadonlySignal<unknown>]> = [
  ...slots.map((slot): [string, ReadonlySignal<unknown>] => ['text', input[slot]]),
  ['open', open2B],
];
