// The inputs of a condition, for rules and for who may choose a feature in Labs.
import { array, field, group, type NodeFor } from '@joinbud/forms';
import { useSignalValue } from '@joinbud/react';
import { Button } from '@joinbud/ui/button';
import { FieldLegend, FieldSet } from '@joinbud/ui/field';
import { AreaField, SelectField } from '@joinbud/ui/form-fields';
import { SuggestField, TagsField } from '@joinbud/ui/suggest';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { useContext } from 'react';
import { SegmentNames, useKnown } from './known.ts';
import {
  type Attributes,
  attributeNames,
  attributesOf,
  operators,
  operatorsFor,
  segmentChoice,
} from './policy.ts';

const text = () => field<string>();
const comparison = group({
  attribute: text(),
  op: text(),
  value: text(),
  values: field<readonly string[]>(),
  negate: text(),
});
export const condition = group({ mode: text(), items: array(comparison), json: text() });

function Comparison({
  node,
  attributes,
  segments,
  remove,
}: {
  node: NodeFor<typeof comparison>;
  attributes: Attributes;
  segments: readonly string[];
  remove: () => void;
}) {
  const { attribute, op, value, values, negate } = node.fields;
  const name = useSignalValue(attribute.value);
  const operator = useSignalValue(op.value);
  const type = attributes[name];
  const all = useKnown();
  const known = Object.hasOwn(all, name) ? all[name] : undefined;
  const inSegment = name === segmentChoice;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(8.5rem,100%),1fr))] items-end gap-3 rounded-lg bg-muted/50 p-3">
      <SelectField
        node={negate}
        label="Match"
        options={[
          ['', 'if'],
          ['not', 'if not'],
        ]}
      />
      <SelectField
        node={attribute}
        label="Attribute"
        options={[
          ...(segments.length || inSegment ? [[segmentChoice, 'in segment'] as const] : []),
          ...attributesOf(attributes).map((key) => [key, attributeNames[key] ?? key] as const),
        ]}
      />
      {inSegment ? (
        <SelectField node={value} label="Segment" options={[['', 'Choose'], ...segments]} />
      ) : (
        <SelectField
          node={op}
          label="Comparison"
          options={[...new Set([...operatorsFor(attributes, name), operator])].map(
            (key) => [key, operators[key] ?? key] as const,
          )}
        />
      )}
      {!inSegment &&
        operator !== 'exists' &&
        (type === 'boolean' ? (
          <SelectField
            node={value}
            label="Value"
            options={[
              ['', 'Choose'],
              ['true', 'yes'],
              ['false', 'no'],
            ]}
          />
        ) : operator === 'in' ? (
          <TagsField node={values} label="Values" known={known} />
        ) : (
          <SuggestField
            node={value}
            label="Value"
            known={known}
            inputMode={type === 'number' ? 'decimal' : undefined}
          />
        ))}
      <Button variant="ghost" className="justify-self-start" onClick={remove}>
        <Trash2Icon />
        Remove condition
      </Button>
    </div>
  );
}

/** Edits a condition, or shows it as JSON when it is nested. */
export function When({
  node,
  legend,
  attributes,
}: {
  node: NodeFor<typeof condition>;
  legend: string;
  attributes: Attributes;
}) {
  const segments = useContext(SegmentNames);
  const mode = useSignalValue(node.fields.mode.value);
  const items = useSignalValue(node.fields.items.controls);
  const add = () =>
    node.fields.items.add(
      { attribute: 'subjectId', op: 'eq', value: '', values: [], negate: '' },
      { source: 'user' },
    );
  return (
    <FieldSet>
      <FieldLegend variant="label">{legend}</FieldLegend>
      {mode === 'json' ? (
        <AreaField
          node={node.fields.json}
          label="Condition as JSON"
          hint="This condition is nested, which the inputs cannot show."
        />
      ) : (
        <>
          {items.length > 1 && (
            <SelectField
              node={node.fields.mode}
              label="Combine"
              options={[
                ['all', 'All conditions must hold'],
                ['any', 'One condition is enough'],
              ]}
            />
          )}
          {items.map((item) => (
            <Comparison
              key={item.id}
              node={item}
              attributes={attributes}
              segments={segments}
              remove={() => node.fields.items.remove(item.id, { source: 'user' })}
            />
          ))}
          <Button variant="outline" size="sm" className="self-start" onClick={add}>
            <PlusIcon />
            Add condition
          </Button>
        </>
      )}
    </FieldSet>
  );
}
