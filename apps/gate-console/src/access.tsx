// Signing in, and the links that set a password.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { Card, CardContent, CardHeader } from '@joinbud/ui/card';
import { TextField } from '@joinbud/ui/form-fields';
import { PageHeader, Section } from '@joinbud/ui/page';
import { ThemeSwitch } from '@joinbud/ui/theme';
import { type ReactNode, useState } from 'react';
import mark from '../../../assets/modules/gate.svg';
import { Session } from './api.ts';
import { Form, need, reading, useForm } from './kit.tsx';
import { InputError } from './policy.ts';

const text = () => field<string>();

/** The mark of Gate, the same file as in the documentation. */
export const Mark = ({ className = 'w-8' }: { className?: string }) => (
  <img className={className} src={mark} alt="" width={224} height={208} />
);

export function Entrance({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="grid min-h-svh place-items-center p-4">
      <div className="flex w-full max-w-sm flex-col items-center gap-6">
        <Mark className="w-14" />
        <Card className="w-full">
          <CardHeader>
            <h1 tabIndex={-1} className="text-lg font-semibold outline-none">
              {title}
            </h1>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">{children}</CardContent>
        </Card>
      </div>
    </main>
  );
}

export function SignIn() {
  const session = useInject(Session);
  const setup = useSignalValue(session.setup);
  const model = useForm(() =>
    form({
      structure: group({ name: text(), password: text() }),
      initialValue: () => ({ name: '', password: '' }),
      mode: 'submit',
      schema: reading((input: { name: string; password: string }) => {
        need(input, 'name', 'password');
        return input;
      }),
    }),
  );
  if (setup)
    return (
      <Entrance title="Set up JoinBud Gate">
        <p>
          There is no administrator yet. The server printed a link when it started. Open that link
          to create one.
        </p>
      </Entrance>
    );
  return (
    <Entrance title="Sign in">
      <Form
        model={model}
        submit="Sign in"
        save={({ name, password }) => session.signIn(name.trim(), password)}
      >
        <TextField node={model.fields.name} label="Name" autoComplete="username" />
        <TextField
          node={model.fields.password}
          label="Password"
          type="password"
          autoComplete="current-password"
        />
      </Form>
    </Entrance>
  );
}

const readPassword = (input: { password: string; again: string }) => {
  if (input.password.length < 12) throw new InputError(['password'], 'Use at least 12 characters.');
  if (input.password !== input.again) throw new InputError(['again'], 'The passwords differ.');
};

/** The page of a link: the first one creates an administrator, others set a password. */
export function UseLink({ first, code, done }: { first: boolean; code: string; done: () => void }) {
  const session = useInject(Session);
  const model = useForm(() =>
    form({
      structure: group({ name: text(), password: text(), again: text() }),
      initialValue: () => ({ name: '', password: '', again: '' }),
      mode: 'submit',
      schema: reading((input: { name: string; password: string; again: string }) => {
        if (first) need(input, 'name');
        readPassword(input);
        return input;
      }),
    }),
  );
  return (
    <Entrance title={first ? 'Create the first administrator' : 'Choose a password'}>
      <Form
        model={model}
        submit={first ? 'Create administrator' : 'Save password'}
        save={async ({ name, password }) => {
          await session.openLink(code, password, first ? name.trim() : undefined);
          done();
        }}
      >
        {first && <TextField node={model.fields.name} label="Name" autoComplete="username" />}
        <TextField
          node={model.fields.password}
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters."
        />
        <TextField
          node={model.fields.again}
          label="Password again"
          type="password"
          autoComplete="new-password"
        />
      </Form>
    </Entrance>
  );
}

export function Account() {
  const session = useInject(Session);
  const user = useSignalValue(session.user);
  const [saved, setSaved] = useState(false);
  const model = useForm(() =>
    form({
      structure: group({ current: text(), password: text(), again: text() }),
      initialValue: () => ({ current: '', password: '', again: '' }),
      mode: 'submit',
      schema: reading((input: { current: string; password: string; again: string }) => {
        need(input, 'current');
        readPassword(input);
        return input;
      }),
    }),
  );
  return (
    <>
      <PageHeader description={user?.admin ? 'Administrator' : 'Member'}>{user?.name}</PageHeader>
      <Section title="Theme" hint="Kept in this browser.">
        <ThemeSwitch />
      </Section>
      <Section title="Password">
        <Form
          model={model}
          submit="Change password"
          save={async ({ current, password }) => {
            setSaved(false);
            await session.send('POST', '/password', { current, password });
            model.reset();
            setSaved(true);
          }}
        >
          <TextField
            node={model.fields.current}
            label="Current password"
            type="password"
            autoComplete="current-password"
          />
          <TextField
            node={model.fields.password}
            label="New password"
            type="password"
            autoComplete="new-password"
            hint="At least 12 characters. Your other sessions end."
          />
          <TextField
            node={model.fields.again}
            label="New password again"
            type="password"
            autoComplete="new-password"
          />
        </Form>
        <p role="status">{saved ? 'The password was changed.' : ''}</p>
      </Section>
    </>
  );
}
