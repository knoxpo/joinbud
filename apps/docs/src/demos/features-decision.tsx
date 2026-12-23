import { configured, createFeatures, defineFeatures, type TraceStep } from '@joinbud/features';
import { useState } from 'react';
import { Badge, Choice, Columns, Panel, Result, Switch, type Tone } from '../kit';

const definitions = defineFeatures(
  {
    'reports.module': { kind: 'boolean', default: true, safeDefault: false },
    'reports.chart': {
      kind: 'variant',
      variants: ['table', 'canvas', 'gpu'],
      default: 'canvas',
      safeDefault: 'table',
      variantMetadata: { gpu: { requiredCapabilities: ['webgpu'] } },
      authority: { user: 'eligible-preference' },
      requires: [{ feature: 'reports.module', equals: true }],
    },
  },
  { attributes: { plan: 'string' } },
);

const start = {
  killSwitch: false,
  plan: 'pro' as 'free' | 'pro',
  prefers: 'nothing' as 'nothing' | 'table' | 'canvas' | 'gpu',
  channel: 'beta' as 'stable' | 'beta',
  webgpu: true,
  module: true,
};

function explain({ killSwitch, plan, prefers, channel, webgpu, module }: typeof start) {
  return createFeatures({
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
        'reports.module': { assign: module },
        'reports.chart': {
          killSwitch,
          entitlement: { attribute: 'plan', op: 'eq', value: 'pro' },
          ruleAssignments: [
            {
              id: 'beta-gpu',
              if: { attribute: 'channel', op: 'eq', value: 'beta' },
              value: 'gpu',
            },
          ],
        },
      },
    },
  })
    .scope(
      {
        environment: 'production',
        nowMs: 0,
        channel,
        capabilities: webgpu ? ['webgpu'] : [],
        attributes: { plan },
      },
      { preferences: prefers === 'nothing' ? {} : { 'reports.chart': prefers } },
    )
    .explain('reports.chart');
}

const questions: Partial<Record<TraceStep['stage'], string>> = {
  expiry: 'Is the configuration still valid?',
  'kill-switch': 'Is the kill switch off?',
  entitlement: 'Is the plan pro?',
  preference: 'May the user’s choice count?',
  rule: 'Does the rule beta-gpu match?',
  candidate: 'Which source gives the value?',
  variant: 'Can the client run the variant?',
  prerequisite: 'Is reports.module on?',
};
const tones: Partial<Record<TraceStep['outcome'], Tone>> = { pass: 'on', match: 'on', deny: 'off' };

export default function FeaturesDecision() {
  const [input, setInput] = useState(start);
  const set = (change: Partial<typeof start>) => setInput({ ...input, ...change });
  const { decision, steps } = explain(input);

  return (
    <div className="grid gap-3">
      <Columns>
        <Panel title="Configuration and other features">
          <Switch
            label="Kill switch"
            checked={input.killSwitch}
            onChange={(killSwitch) => set({ killSwitch })}
          />
          <Switch
            label="reports.module is on"
            checked={input.module}
            onChange={(module) => set({ module })}
          />
          <Switch
            label="Client has WebGPU"
            checked={input.webgpu}
            onChange={(webgpu) => set({ webgpu })}
          />
        </Panel>
        <Panel title="The user">
          <Choice
            label="Plan"
            options={['free', 'pro']}
            value={input.plan}
            onChange={(plan) => set({ plan })}
          />
          <Choice
            label="Channel"
            options={['stable', 'beta']}
            value={input.channel}
            onChange={(channel) => set({ channel })}
          />
          <Choice
            label="Prefers"
            options={['nothing', 'table', 'canvas', 'gpu']}
            value={input.prefers}
            onChange={(prefers) => set({ prefers })}
          />
        </Panel>
      </Columns>
      <ol className="jb-stages">
        {steps.map(({ stage, outcome, id }) => (
          <li key={stage} className="jb-stage flex flex-wrap items-center justify-between gap-x-3">
            <span className="text-sm">{questions[stage] ?? stage}</span>
            {/* This refusal only replaces the value, and the decision goes on. */}
            <Badge tone={stage === 'variant' && outcome === 'deny' ? 'warn' : tones[outcome]}>
              {stage === 'candidate' ? id : outcome}
            </Badge>
          </li>
        ))}
      </ol>
      <Result
        title={`reports.chart is ${decision.available ? decision.value : `unavailable, safe default ${decision.value}`}`}
        tone={
          decision.status === 'resolved' ? 'on' : decision.status === 'fallback' ? 'warn' : 'off'
        }
        aside={
          <code className="text-xs">
            {decision.status}, reason: {decision.reason}
          </code>
        }
      >
        {decision.status === 'fallback'
          ? 'The client cannot run gpu. That replaces the value and does not deny the feature.'
          : decision.available
            ? 'explain() lists only the steps that apply. A kill switch that is off, for example, is not listed.'
            : 'The last step denied the feature, so nothing after it was tested.'}
      </Result>
    </div>
  );
}
