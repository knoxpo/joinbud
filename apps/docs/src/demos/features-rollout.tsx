import { configured, createFeatures, defineFeatures } from '@joinbud/features';
import { useMemo, useState } from 'react';
import { Badge, Choice, Range, Result } from '../kit';

const definitions = defineFeatures({
  'checkout.express': { kind: 'boolean', default: false, safeDefault: false },
});
const people = Array.from({ length: 100 }, (_, index) => `user-${index + 1}`);

/** Who has the feature, as the engine decides it for each person. */
function selected(percent: number, key: string) {
  const features = createFeatures({
    definitions,
    project: configured('shop'),
    environment: 'production',
    config: {
      schemaVersion: 1,
      revision: 1,
      project: 'shop',
      environment: 'production',
      manifestId: 'default',
      features: {
        'checkout.express': {
          ruleAssignments: [
            {
              id: 'rollout',
              rollout: { key, identity: 'subjectId', percentageBps: percent * 100, value: true },
            },
          ],
        },
      },
    },
  });
  return new Set(
    people.filter((subjectId) =>
      features
        .scope({ environment: 'production', nowMs: 0, subjectId })
        .isEnabled('checkout.express'),
    ),
  );
}

export default function FeaturesRollout() {
  const [percent, setPercent] = useState(25);
  const [key, setKey] = useState('express-checkout');
  const [before, setBefore] = useState<ReadonlySet<string>>();
  const now = useMemo(() => selected(percent, key), [percent, key]);
  const gained = before && [...now].filter((id) => !before.has(id)).length;
  const lost = before && [...before].filter((id) => !now.has(id)).length;

  return (
    <div className="grid gap-4">
      <Range
        label="Share of people"
        value={percent}
        max={100}
        format={(value) => `${value}%`}
        onChange={(value) => {
          setBefore(now);
          setPercent(value);
        }}
      />
      <Choice
        label="Rollout key"
        options={['express-checkout', 'another-key']}
        value={key}
        onChange={(value) => {
          setBefore(now);
          setKey(value);
        }}
      />
      <div
        role="img"
        aria-label={`${now.size} of 100 sample users have the feature`}
        className="grid grid-cols-10 gap-1 @md:grid-cols-20"
      >
        {people.map((id) => (
          <span
            key={id}
            title={id}
            className={`h-5 rounded-sm border text-center text-[10px] leading-[1.125rem] ${
              now.has(id)
                ? 'border-fd-primary bg-fd-primary text-fd-primary-foreground'
                : 'bg-fd-background'
            }`}
          >
            {now.has(id) && '✓'}
          </span>
        ))}
      </div>
      <Result
        title={`${now.size} of these 100 people have the feature`}
        aside={
          before && (
            <span className="flex gap-1">
              <Badge tone="on">{gained} gained it</Badge>
              <Badge tone={lost ? 'off' : 'idle'}>{lost} lost it</Badge>
            </span>
          )
        }
      >
        Raising the share only adds people. Another key assigns everyone anew.
      </Result>
    </div>
  );
}
