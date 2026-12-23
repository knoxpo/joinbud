import { mount, type NativeMount, NativeWindow, protocolVersion } from '@joinbud/native-react';
import type { NativeCommit, NativeHostNode } from '@joinbud/native-types';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Action, Badge, Columns, Panel, Result } from '../kit';

/** The native app. It runs in the real renderer; the page below plays the host. */
function App() {
  const [quantity, setQuantity] = useState(1);
  const [inspector, setInspector] = useState(true);
  const [notes, setNotes] = useState(true);
  return (
    <>
      <p>Quantity: {quantity}</p>
      <button type="button" onClick={() => setQuantity(quantity + 1)}>
        Add one
      </button>
      <button type="button" onClick={() => setInspector(!inspector)}>
        {inspector ? 'Stop rendering Inspector' : 'Render Inspector'}
      </button>
      <button type="button" onClick={() => setNotes(!notes)}>
        {notes ? 'Stop rendering Notes' : 'Render Notes'}
      </button>
      {inspector && (
        <NativeWindow title="Inspector" onClose={() => setInspector(false)}>
          <p>Quantity: {quantity}</p>
        </NativeWindow>
      )}
      {notes && (
        <NativeWindow title="Notes">
          <p>Quantity: {quantity}</p>
        </NativeWindow>
      )}
    </>
  );
}

function draw(node: NativeHostNode, onClick: (id: number) => void): ReactNode {
  if (node.tag === 'text') return node.text;
  // A window's content is drawn in that window, not in place.
  if (node.tag === 'native-window') return null;
  const children = node.children.map((child) => draw(child, onClick));
  return node.tag === 'button' ? (
    <Action key={node.id} onClick={() => onClick(node.id)}>
      {children}
    </Action>
  ) : (
    <p key={node.id} className="text-sm">
      {children}
    </p>
  );
}

export default function NativeWindows() {
  const app = useRef<NativeMount>(null);
  const [commit, setCommit] = useState<NativeCommit>();
  /** Windows without `onClose` that the user closed. The host keeps them closed. */
  const [dismissed, setDismissed] = useState<number[]>([]);
  const [outcome, setOutcome] = useState('One commit carries the content of all three windows.');

  useEffect(() => {
    let active = true;
    const mounted = mount(<App />, {
      onCommit: (next) => active && setCommit(next),
      onError: console.error,
    });
    app.current = mounted;
    return () => {
      active = false;
      mounted.unmount();
    };
  }, []);

  const send = (kind: 'click' | 'close', id: number) =>
    commit &&
    app.current?.dispatch({ protocol: protocolVersion, kind, id, revision: commit.revision });
  function click(id: number) {
    send('click', id);
    setOutcome('React rendered again and sent one commit for all windows.');
  }
  function close(node: NativeHostNode) {
    if (node.events?.includes('close')) {
      send('close', node.id);
      setOutcome('The host sent a close event. onClose ran and React stopped rendering Inspector.');
    } else {
      setDismissed([...dismissed, node.id]);
      setOutcome(
        'Notes has no onClose, so the host closed it by itself. React still renders it. It opens again only after React has stopped rendering it and mounts it anew.',
      );
    }
  }

  const windows = commit?.children.filter((node) => node.tag === 'native-window') ?? [];
  return (
    <div className="grid gap-3">
      <Panel
        title="Main window"
        tone="accent"
        aside={commit && <Badge tone="info">revision {commit.revision}</Badge>}
      >
        {commit?.children.map((node) => draw(node, click))}
      </Panel>
      <Columns>
        {['Inspector', 'Notes'].map((title) => {
          const node = windows.find((window) => window.props?.title === title);
          const open = node && !dismissed.includes(node.id);
          return (
            <Panel
              key={title}
              title={title}
              tone={open ? 'accent' : 'idle'}
              dim={!open}
              aside={
                <Badge tone={open ? 'on' : node ? 'warn' : 'idle'}>
                  {open ? 'Open' : node ? 'Closed, still rendered' : 'Not rendered'}
                </Badge>
              }
              note={title === 'Inspector' ? 'Has onClose' : 'Has no onClose'}
            >
              {/* As tall as an open window, so that closing one moves nothing below it. */}
              <div className="grid min-h-16 content-start gap-2">
                {open && node.children.map((child) => draw(child, click))}
                {open && <Action onClick={() => close(node)}>Close {title}</Action>}
              </div>
            </Panel>
          );
        })}
      </Columns>
      <Result title="What happened">{outcome}</Result>
    </div>
  );
}
