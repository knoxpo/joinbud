/** Open windows, embed a web page with a message bridge, and use native tabs in a React tree. */
import assert from 'node:assert/strict';
import {
  flushSync,
  mount,
  NativeSplit,
  NativeTabs,
  NativeWebView,
  type NativeWebViewElement,
  NativeWindow,
  openWindow,
  protocolVersion,
  useWindow,
  useWindows,
} from '@joinbud/native-react';
import type { NativeCommit, NativeHostNode } from '@joinbud/native-types';
import { useRef, useState } from 'react';

// #region windows
// A declarative window lives while it is rendered. Its close button runs onClose.
function Inspector({ onClose }: { onClose(): void }) {
  return (
    <NativeWindow title="Inspector" width={320} height={240} tabbingId="tools" onClose={onClose}>
      <CloseButton />
    </NativeWindow>
  );
}

// Anything inside a window can close it.
function CloseButton() {
  const window = useWindow();
  return (
    <button type="button" onClick={() => window?.close()}>
      Done
    </button>
  );
}
// #endregion

// #region webview
// The page calls window.joinbud.postMessage(...); the app answers with ref.current.postMessage.
type FromPage = { ready: true } | { signedIn: string };
interface ToPage {
  theme: 'light' | 'dark';
}

function SignIn({ onUser }: { onUser(name: string): void }) {
  const page = useRef<NativeWebViewElement<ToPage>>(null);
  return (
    <NativeWebView<FromPage, ToPage>
      ref={page}
      className="h-96 w-full"
      src="https://accounts.example.com/login"
      allowedOrigins={['https://sso.example.com']}
      onMessage={(event) => {
        const data = event.data;
        if ('ready' in data) page.current?.postMessage({ theme: 'dark' });
        else onUser(data.signedIn);
      }}
    />
  );
}
// #endregion

// #region app
function App() {
  const [inspector, setInspector] = useState(true);
  const [tabs, setTabs] = useState([
    { id: 'readme', title: 'README.md' },
    { id: 'app', title: 'App.tsx', dirty: true },
  ]);
  const [active, setActive] = useState('readme');
  const [user, setUser] = useState('');
  const [sizes, setSizes] = useState([0.3, 0.7]);
  const open = useWindows();
  return (
    <main>
      <NativeTabs
        tabs={tabs}
        activeId={active}
        onSelect={setActive}
        onClose={(id) => setTabs((list) => list.filter((tab) => tab.id !== id))}
      />
      <p>
        {active} · {open.length} opened · {user || 'signed out'}
      </p>
      <NativeSplit sizes={sizes} onResize={(next) => setSizes([...next])}>
        <aside>Projects</aside>
        <SignIn onUser={setUser} />
      </NativeSplit>
      {inspector && <Inspector onClose={() => setInspector(false)} />}
    </main>
  );
}
// #endregion

// #region mount
// Mount without a window, as the worker does, and collect commits and host commands.
const commits: NativeCommit[] = [];
const commands: unknown[] = [];
let wake = () => {};
const root = mount(null, {
  onCommit(commit) {
    commits.push(commit);
    wake();
  },
  onError(error) {
    throw error;
  },
  onCommand: (command) => commands.push(command),
});
flushSync(() => root.update(<App />));

// Wait for a commit that passes `check`.
async function commitWhere(check: (commit: NativeCommit) => boolean) {
  while (!commits.length || !check(commits[commits.length - 1])) {
    await new Promise<void>((resolve) => {
      wake = resolve;
    });
  }
  return commits[commits.length - 1];
}
function find(nodes: readonly NativeHostNode[], tag: string): NativeHostNode | undefined {
  for (const node of nodes) {
    if (node.tag === tag) return node;
    const found = find(node.children, tag);
    if (found) return found;
  }
}
// #endregion

// #region host
// The host opens one OS window per native-window element and reports what happens in it.
const first = await commitWhere(() => true);
const inspector = find(first.children, 'native-window');
const page = find(first.children, 'native-webview');
const strip = find(first.children, 'native-tabs');
if (!inspector || !page || !strip) throw new Error('elements missing');
const at = (node: NativeHostNode, revision: number) => ({
  protocol: protocolVersion,
  id: node.id,
  revision,
});
await root.dispatch({ ...at(strip, first.revision), kind: 'select', rowId: 'app' });
await root.dispatch({
  ...at(page, first.revision),
  kind: 'message',
  url: 'https://accounts.example.com/login',
  data: { signedIn: 'Ada' },
});
await root.dispatch({ ...at(inspector, first.revision), kind: 'close' });
const note = openWindow(<p>Release notes</p>, { title: 'Notes' });
const status = (commit: NativeCommit) =>
  find(commit.children, 'p')
    ?.children.map((child) => child.text)
    .join('');
const latest = await commitWhere((commit) => status(commit) === 'app · 1 opened · Ada');
console.log(status(latest)); // app · 1 opened · Ada
note.close();
await note.closed;
root.unmount();
// #endregion

const windows = (commit: NativeCommit) =>
  commit.children
    .flatMap(function all(node): NativeHostNode[] {
      return [node, ...node.children.flatMap(all)];
    })
    .filter((node) => node.tag === 'native-window');
assert.equal(windows(latest).length, 1);
assert.equal(windows(latest)[0].props?.title, 'Notes');
assert.equal(commands.length, 0);
