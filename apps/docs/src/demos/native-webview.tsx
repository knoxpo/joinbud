import { useState } from 'react';
import { Action, Badge, Panel, Result, Switch, TextField } from '../kit';

const src = 'https://app.example.com/orders';
const examples = [
  'https://app.example.com/help',
  'https://sso.example.com/login',
  'http://app.example.com/orders',
  'https://app.example.com.evil.test/',
  'file:///etc/hosts',
];

/** The steps of `origin` in the host's webview.rs, on the address as a browser engine parses it. */
function origin(url: string) {
  if (!URL.canParse(url)) return undefined;
  const [, scheme, authority] = /^(https?):\/\/([^/?#]*)/i.exec(new URL(url).href) ?? [];
  const host = authority?.split('@').at(-1);
  return host && `${scheme}://${host}`.toLowerCase();
}

export default function NativeWebview() {
  const [sso, setSso] = useState(false);
  const [url, setUrl] = useState(examples[1]);
  const allowed = [src, ...(sso ? ['https://sso.example.com'] : [])].map(origin);
  const target = origin(url);
  const ok = target !== undefined && allowed.includes(target);

  return (
    <div className="grid gap-3">
      <Panel title="The web view" note={<code>src="{src}"</code>}>
        <Switch
          label="Add https://sso.example.com to allowedOrigins"
          checked={sso}
          onChange={setSso}
        />
      </Panel>
      <Panel title="The page goes to another address">
        <TextField label="Address" value={url} onChange={setUrl} />
        <div className="flex flex-wrap gap-2">
          {examples.map((example) => (
            <Action key={example} onClick={() => setUrl(example)}>
              {example}
            </Action>
          ))}
        </div>
      </Panel>
      <Result
        title={ok ? 'The page loads' : 'The host blocks the navigation'}
        tone={ok ? 'on' : 'off'}
        aside={<Badge tone={ok ? 'on' : 'off'}>allowed: {String(ok)}</Badge>}
      >
        <p>
          {target
            ? `The origin is ${target}. ${ok ? 'It is' : 'It is not'} one of: ${allowed.join(', ')}.`
            : 'This is not a web address, so it has no origin that could be allowed.'}
        </p>
        {target && <p>onNavigate runs either way, with allowed: {String(ok)}.</p>}
        {ok && <p>Messages between this page and the app are delivered.</p>}
      </Result>
    </div>
  );
}
