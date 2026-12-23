import { useState } from 'react';
import { Badge, Choice, Columns, Output, Result, TextField } from '../kit';

type Target = 'web' | 'native';
type Source = 'release' | 'link' | 'archives';

/** The `@joinbud/*` version that `create` writes, by where the packages come from. */
const versions: Record<Source, string> = {
  release: '^<version of your CLI>',
  link: 'link:@joinbud/react',
  archives: 'file:./.joinbud/packages/joinbud-react-<version of your CLI>.tgz',
};

export default function ToolsCreate() {
  const [name, setName] = useState('my-app');
  const [target, setTarget] = useState<Target>('web');
  const [source, setSource] = useState<Source>('release');
  const folder = name.replace(/\/+$/, '').split('/').at(-1) ?? '';
  const valid = /^[A-Za-z0-9_-]+$/.test(folder) && !name.startsWith('-');
  const command = [
    'joinbud create',
    name,
    target === 'native' && '--target native',
    source === 'link' && '--link',
    source === 'archives' && '--packages ./archives',
  ]
    .filter(Boolean)
    .join(' ');
  const manifest = {
    name: folder.toLowerCase(),
    ...(target === 'native' && { joinbud: { target, entry: 'src/App.tsx' } }),
    dependencies: {
      [target === 'web' ? '@joinbud/react' : '@joinbud/native-react']:
        target === 'web' ? versions[source] : versions[source].replace('react', 'native-react'),
    },
  };

  return (
    <div className="grid gap-4">
      <TextField label="Directory" value={name} onChange={setName} />
      <Columns>
        <Choice
          label="What you are building"
          options={[
            ['web', 'Web app'],
            ['native', 'Desktop app'],
          ]}
          value={target}
          onChange={setTarget}
        />
        <Choice
          label="Where @joinbud packages come from"
          options={[
            ['release', 'Registry'],
            ['link', 'Linked checkout'],
            ['archives', 'Local archives'],
          ]}
          value={source}
          onChange={setSource}
        />
      </Columns>
      <Result
        title={<code className="break-words">{command}</code>}
        tone={valid ? 'on' : 'off'}
        aside={<Badge tone={valid ? 'on' : 'off'}>{valid ? 'Valid' : 'Refused'}</Badge>}
      >
        {valid
          ? `Creates ${name}, or stops if it exists already. Then run cd ${name}, bun install and joinbud dev.`
          : 'Name the directory with letters, digits, dashes and underscores, and do not start with a dash. Nothing is written.'}
      </Result>
      {valid && (
        <Output label="Part of the package.json it writes">
          {JSON.stringify(manifest, null, 2)}
        </Output>
      )}
    </div>
  );
}
