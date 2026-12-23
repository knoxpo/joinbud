import { useState } from 'react';
import { Badge, Choice, Panel, Result, Switch, type Tone } from '../kit';

interface Outcome {
  title: string;
  tone: Tone;
  page: string;
  kept: string;
  next: string;
}

/** What Vite and the Joinbud plugin do with one save, and with one that has a mistake in it. */
const edits: Record<string, { file: string; good: Outcome; bad?: Outcome }> = {
  Component: {
    file: 'src/panel.tsx, which exports only components',
    good: {
      title: 'The component is replaced in place',
      tone: 'on',
      page: 'Shows the new component, through React Fast Refresh.',
      kept: 'The state of its hooks, and everything around it.',
      next: 'Nothing.',
    },
    bad: {
      title: 'The previous component keeps running',
      tone: 'warn',
      page: 'Vite shows the syntax error over it.',
      kept: 'Everything.',
      next: 'Fix the mistake and save.',
    },
  },
  Style: {
    file: 'src/style.css',
    good: {
      title: 'The style is replaced in place',
      tone: 'on',
      page: 'Shows the new style.',
      kept: 'Everything.',
      next: 'Nothing.',
    },
  },
  Routes: {
    file: 'src/routes.ts',
    good: {
      title: 'A new route contract is written, and the page waits for you',
      tone: 'info',
      page: 'Keeps the old routes and shows a notice that they changed.',
      kept: 'The current page, drafts and history. Navigation tied to the old contract starts no new attempt.',
      next: 'Save your draft, then reload the page.',
    },
    bad: {
      title: 'The last valid route contract is kept',
      tone: 'warn',
      page: 'Shows a notice with the diagnostic.',
      kept: 'Everything, and .joinbud/routes.ts is not touched.',
      next: 'Fix the mistake and save.',
    },
  },
  Service: {
    file: 'src/editor.joinbud.ts, registered for hot replacement',
    good: {
      title: 'The service is replaced in place',
      tone: 'on',
      page: 'Callbacks that components already hold run the new code.',
      kept: 'The state that the service hands over, if its compatibility string is the same.',
      next: 'Nothing. After an incompatible edit, the app mounts the subtree that uses it again.',
    },
    bad: {
      title: 'The previous service keeps running',
      tone: 'warn',
      page: 'The registry reports the error.',
      kept: 'The service and its state.',
      next: 'Fix the mistake and save.',
    },
  },
  Rust: {
    file: 'a Rust file of a compute crate',
    good: {
      title: 'The WebAssembly module is built and replaced',
      tone: 'on',
      page: 'Functions you already imported reach the new code.',
      kept: 'Everything except data kept inside Rust. Calls in flight are rejected with CANCELLED.',
      next: 'Nothing.',
    },
    bad: {
      title: 'The previous module keeps running',
      tone: 'warn',
      page: 'Shows the compiler error in the overlay.',
      kept: 'Everything.',
      next: 'Fix the mistake and save.',
    },
  },
};

export default function ToolsSave() {
  const [kind, setKind] = useState('Component');
  const [mistake, setMistake] = useState(false);
  const { file, good, bad } = edits[kind];
  const outcome = (mistake && bad) || good;

  return (
    <div className="grid gap-4">
      <Choice label="You edit" options={Object.keys(edits)} value={kind} onChange={setKind} />
      <Switch
        label="The edit has a mistake"
        note="Not shown for styles"
        checked={mistake && !!bad}
        disabled={!bad}
        onChange={setMistake}
      />
      <Result
        title={outcome.title}
        tone={outcome.tone}
        aside={
          <Badge tone={outcome.tone}>{outcome.tone === 'info' ? 'You reload' : 'No reload'}</Badge>
        }
      >
        After you save {file}.
      </Result>
      <Panel>
        <dl className="grid gap-x-4 gap-y-1 text-sm @md:grid-cols-[auto_1fr]">
          {[
            ['The page', outcome.page],
            ['What is kept', outcome.kept],
            ['What you do', outcome.next],
          ].map(([term, text]) => (
            <div key={term} className="@md:contents">
              <dt className="font-medium">{term}</dt>
              <dd className="text-fd-muted-foreground">{text}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  );
}
