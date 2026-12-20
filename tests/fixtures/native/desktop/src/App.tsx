import {
  type NativeWebViewElement,
  type NativeWebViewMessageEvent,
  NativeWindow,
  openWindow,
  useWindow,
  useWindows,
} from '@joinbud/native-react';
import { useRef, useState } from 'react';
import './theme.css';

function Note({ text }: { text: string }) {
  const window = useWindow();
  return (
    <main className="p-4">
      <h2>{text}</h2>
      <button type="button" onClick={() => window?.close()}>
        Close this window
      </button>
    </main>
  );
}

export default function App() {
  const [inspector, setInspector] = useState(false);
  const [tabs, setTabs] = useState([
    { id: 'a', title: 'index.ts' },
    { id: 'b', title: 'App.tsx', dirty: true },
    { id: 'c', title: 'README.md', pinned: true },
  ]);
  const [active, setActive] = useState('a');
  const [sizes, setSizes] = useState([0.3, 0.7]);
  const [log, setLog] = useState<string[]>([]);
  const web = useRef<NativeWebViewElement<{ hello: string }>>(null);
  const open = useWindows();
  const note = (line: string) => setLog((lines) => [line, ...lines].slice(0, 6));

  return (
    <main className="flex h-full flex-col">
      <native-tabs
        tabs={tabs}
        activeId={active}
        onSelect={setActive}
        onClose={(id) => setTabs((list) => list.filter((tab) => tab.id !== id))}
        onReorder={(id, index) =>
          setTabs((list) => {
            const moved = list.find((tab) => tab.id === id);
            if (!moved) return list;
            const rest = list.filter((tab) => tab.id !== id);
            rest.splice(index, 0, moved);
            return rest;
          })
        }
      />
      <native-split sizes={sizes} onResize={(next) => setSizes([...next])}>
        <section className="p-3">
          <p>Tab: {active}</p>
          <button
            type="button"
            onClick={() =>
              openWindow(<Note text="Imperative" />, { title: 'Note', width: 360, height: 200 })
            }
          >
            Open window ({open.length})
          </button>
          <button type="button" onClick={() => setInspector(true)}>
            Inspector
          </button>
          <button type="button" onClick={() => web.current?.postMessage({ hello: 'page' })}>
            Message page
          </button>
          <p>{log.join(' · ')}</p>
        </section>
        <native-webview
          ref={web}
          className="h-full w-full"
          src="https://joinbud.knoxpo.com"
          onLoad={(event) => note(`load ${event.url}`)}
          onNavigate={(event) => note(`navigate ${event.url} ${event.allowed}`)}
          onMessage={(event: NativeWebViewMessageEvent) =>
            note(`message ${JSON.stringify(event.data)}`)
          }
        />
      </native-split>
      {inspector && (
        <NativeWindow
          title="Inspector"
          width={320}
          height={240}
          tabbingId="tools"
          onClose={() => setInspector(false)}
          onResize={(event) => note(`resize ${event.width}x${event.height}`)}
        >
          <Note text="Declarative" />
        </NativeWindow>
      )}
    </main>
  );
}
