import { defineFeatures, type FeaturePolicy } from '@joinbud/features';
import {
  type AuditEntry,
  ControlError,
  createControlPlane,
  type Draft,
  type Revision,
} from '@joinbud/features-server/control';
import { memoryControlStore } from '@joinbud/features-server/memory';
import { authorizeByRole, type Role } from '@joinbud/features-server/roles';
import { useRef, useState } from 'react';
import { Action, Badge, Choice, Columns, Panel, Result, type Tone } from '../kit';

const definitions = defineFeatures({
  'checkout.express': { kind: 'boolean', default: false, safeDefault: false },
});
const roles: Record<string, readonly Role[]> = {
  dana: ['developer'],
  rita: ['reviewer'],
  olga: ['release-operator'],
  emil: ['emergency-operator'],
};
const [dana, rita, olga, emil] = [{ id: 'dana' }, { id: 'rita' }, { id: 'olga' }, { id: 'emil' }];
const scope = { project: 'shop', environment: 'production' };

const policies = (percentageBps: number) => ({
  'checkout.express': {
    ruleAssignments: [
      {
        id: 'rollout',
        rollout: { key: 'express', identity: 'subjectId', percentageBps, value: true },
      },
    ],
  },
});
const shareOf = ({ content }: Draft | Revision) => {
  const policy = content['checkout.express'] as FeaturePolicy | undefined;
  return `${(policy?.ruleAssignments?.[0]?.rollout?.percentageBps ?? 0) / 100}%`;
};

interface State {
  readonly draft?: Draft;
  readonly revision?: Revision;
  readonly audit: readonly AuditEntry[];
}

export default function FeaturesControlPlane() {
  const [control] = useState(() =>
    createControlPlane({
      store: memoryControlStore(),
      authorize: authorizeByRole(({ id }) => roles[id] ?? []),
      manifest: () => definitions,
    }),
  );
  const [{ draft, revision, audit }, setState] = useState<State>({ audit: [] });
  const [share, setShare] = useState<'1000' | '5000' | '10000'>('1000');
  const [message, setMessage] = useState<{ text: string; tone: Tone }>({
    text: 'Nothing is published yet',
    tone: 'idle',
  });
  const busy = useRef(false);
  const known = revision?.revision ?? 0;
  const killed = !!revision?.kills['checkout.express'];

  const run = async (action: () => Promise<unknown>, text: string) => {
    // A second click before the answer would act on state that is no longer shown.
    if (busy.current) return;
    busy.current = true;
    try {
      await action();
      setMessage({ text, tone: 'on' });
    } catch (error) {
      if (!(error instanceof ControlError)) throw error;
      setMessage({ text: `Refused: ${error.code}`, tone: 'off' });
    }
    const [drafts, revisions, entries] = await Promise.all([
      control.drafts(olga, scope),
      control.revisions(olga, scope),
      control.audit(olga, scope),
    ]);
    setState({ draft: drafts[0], revision: revisions[0], audit: entries });
    busy.current = false;
  };
  const save = () => {
    const content = policies(Number(share));
    return draft
      ? control.updateDraft(dana, scope, draft.id, draft.digest, content)
      : control.createDraft(dana, scope, content);
  };

  return (
    <div className="grid gap-3">
      <Columns>
        <Panel title="Dana, developer">
          <Choice
            label="Share of people for checkout.express"
            options={[
              ['1000', '10%'],
              ['5000', '50%'],
              ['10000', '100%'],
            ]}
            value={share}
            onChange={setShare}
          />
          <Action onClick={() => run(save, 'The draft is saved and needs one approval')}>
            {draft ? 'Change the draft' : 'Create a draft'}
          </Action>
        </Panel>
        <Panel title="Rita, reviewer" note="Approves exactly the content she saw">
          <Action
            disabled={!draft}
            onClick={() =>
              draft &&
              run(
                () => control.approve(rita, scope, draft.id, draft.digest),
                'The draft is approved',
              )
            }
          >
            Approve the draft
          </Action>
        </Panel>
        <Panel title="Olga, release operator">
          <Action
            disabled={!draft}
            onClick={() =>
              draft &&
              run(
                () => control.publish(olga, scope, draft.id, known, 'Release', draft.digest),
                `Revision ${known + 1} is published`,
              )
            }
          >
            Publish the draft
          </Action>
          <Action
            disabled={known < 2}
            onClick={() =>
              run(
                () => control.rollback(olga, scope, 1, known, 'Back to the start'),
                `Revision ${known + 1} has the content of revision 1`,
              )
            }
          >
            Roll back to revision 1
          </Action>
        </Panel>
        <Panel title="Emil, emergency operator" note="Needs no review">
          <Action
            onClick={() =>
              run(
                () =>
                  control.emergency(emil, scope, {
                    feature: 'checkout.express',
                    killed: !killed,
                    reason: killed ? 'Payments work' : 'Payments fail',
                  }),
                killed ? 'The kill switch is lifted' : 'The feature is off for everyone',
              )
            }
          >
            {killed ? 'Restore the feature' : 'Kill the feature'}
          </Action>
        </Panel>
      </Columns>
      <Result title={message.text} tone={message.tone} />
      <Columns>
        <Panel
          title="Open draft"
          dim={!draft}
          aside={
            <Badge tone={draft?.approvals.length ? 'on' : 'idle'}>
              {!draft ? 'None' : draft.approvals.length ? 'Approved' : 'Not approved'}
            </Badge>
          }
          note={draft && `${shareOf(draft)} of people, digest ${draft.digest.slice(0, 8)}`}
        />
        <Panel
          title={known ? `Revision ${known} in effect` : 'No revision'}
          dim={!known}
          tone={killed ? 'off' : 'idle'}
          aside={killed && <Badge tone="off">Kill switch</Badge>}
          note={
            revision &&
            (revision.contentRevision
              ? `${shareOf(revision)} of people, content of revision ${revision.contentRevision}`
              : 'No reviewed content')
          }
        />
      </Columns>
      <Panel title="Audit log" note="Newest first. Each entry contains the hash of the one before.">
        <ol className="grid max-h-56 gap-1 overflow-y-auto text-xs">
          {audit.toReversed().map(({ seq, actor, action, revision, previousHash, hash }) => (
            <li key={seq} className="flex flex-wrap gap-x-2 border-t pt-1">
              <span>
                {seq}. <strong>{actor}</strong> {action}
                {revision && `, revision ${revision}`}
              </span>
              <code className="ms-auto text-fd-muted-foreground">
                {previousHash.slice(0, 6) || 'start'} → {hash.slice(0, 6)}
              </code>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}
