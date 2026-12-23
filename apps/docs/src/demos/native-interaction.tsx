import { mount, type NativeMount, protocolVersion } from '@joinbud/native-react';
import type { NativeCommit, NativeHostNode } from '@joinbud/native-types';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Action, Badge, Columns, Output, Panel, Result } from '../kit';

/** The native app. It runs in the real renderer, as it would in the worker. */
function OrderApp() {
  const [placed, setPlaced] = useState(false);
  return (
    <main>
      <p>{placed ? 'Your order is placed.' : 'Your basket is ready.'}</p>
      <button type="button" onClick={() => setPlaced(!placed)}>
        {placed ? 'Cancel order' : 'Place order'}
      </button>
    </main>
  );
}

/** The host's part: draw a committed node. */
function draw(node: NativeHostNode, onClick: (id: number) => void): ReactNode {
  if (node.tag === 'text') return node.text;
  const children = node.children.map((child) => draw(child, onClick));
  if (node.tag === 'button')
    return (
      <Action key={node.id} onClick={() => onClick(node.id)}>
        {children}
      </Action>
    );
  return (
    <div key={node.id} className="grid gap-2 text-sm">
      {children}
    </div>
  );
}

const outline = (node: NativeHostNode, depth = 0): string =>
  [
    `${'  '.repeat(depth)}${node.id} ${node.text === undefined ? node.tag : `"${node.text}"`}`,
    ...node.children.map((child) => outline(child, depth + 1)),
  ].join('\n');

const clicksOn = (node: NativeHostNode): number | undefined =>
  node.clickable ? node.id : node.children.map(clicksOn).find((id) => id !== undefined);

export default function NativeInteraction() {
  const app = useRef<NativeMount>(null);
  const [commit, setCommit] = useState<NativeCommit>();
  const [log, setLog] = useState<string[]>([]);
  const [outcome, setOutcome] = useState('Click the button in the window.');

  useEffect(() => {
    setLog([]);
    let active = true;
    const mounted = mount(<OrderApp />, {
      onCommit(next) {
        if (!active) return;
        setCommit(next);
        setLog((lines) => [...lines, `worker → host  commit, revision ${next.revision}`]);
      },
      onError: console.error,
    });
    app.current = mounted;
    return () => {
      active = false;
      mounted.unmount();
    };
  }, []);

  /** Every click names the commit that the user was looking at. */
  async function click(id: number, times: number) {
    if (!commit) return;
    const { revision } = commit;
    let ran = 0;
    for (let index = 0; index < times; index++) {
      setLog((lines) => [...lines, `host → worker  click, id ${id}, revision ${revision}`]);
      if (await app.current?.dispatch({ protocol: protocolVersion, kind: 'click', id, revision }))
        ran++;
      else setLog((lines) => [...lines, `worker         dropped, old revision`]);
    }
    setOutcome(
      ran === times
        ? 'The click was handled once and React committed a new tree.'
        : `${times} clicks were sent and ${ran} was handled. The late one named an old revision, so it did not press the button that has another meaning now.`,
    );
  }

  const button = commit?.children.map(clicksOn).find((id) => id !== undefined);
  return (
    <div className="grid gap-3">
      <Columns>
        <Panel
          title="Window"
          tone="accent"
          aside={commit && <Badge tone="info">shows revision {commit.revision}</Badge>}
        >
          {commit?.children.map((node) => draw(node, (id) => click(id, 1)))}
        </Panel>
        <Output label="Latest commit: element ids and tags">
          {commit?.children.map((node) => outline(node)).join('\n') ?? ''}
        </Output>
      </Columns>
      <Action
        disabled={button === undefined}
        onClick={() => button !== undefined && click(button, 2)}
      >
        Click twice before the window redraws
      </Action>
      <Result title="What happened">{outcome}</Result>
      <Output label="Messages, latest last">{log.slice(-7).join('\n')}</Output>
    </div>
  );
}
