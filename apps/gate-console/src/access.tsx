// Signing in, and the links that set a password.
import { field, form, group } from '@joinbud/forms';
import { useInject, useSignalValue } from '@joinbud/react';
import { type ReactNode, useState } from 'react';
import { Session } from './api.ts';
import { Form, need, reading, Text, Title, useForm } from './kit.tsx';
import { InputError } from './policy.ts';

const text = () => field<string>();

export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 34 26" aria-hidden="true">
      <path className="leaf" d="M17 9C15 4 9 2 5 4c2 5 7 7 12 5ZM17 9c2-6 9-8 13-6-2 6-8 8-13 6Z" />
      <rect x="1" y="9" width="32" height="16" rx="8" />
      <circle cx="25" cy="17" r="5.5" />
    </svg>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="card">
      <Mark />
      <Title>{title}</Title>
      {children}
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
      <Card title="Set up JoinBud Gate">
        <p>
          There is no administrator yet. The server printed a link when it started. Open that link
          to create one.
        </p>
      </Card>
    );
  return (
    <Card title="Sign in">
      <Form
        model={model}
        submit="Sign in"
        save={({ name, password }) => session.signIn(name.trim(), password)}
      >
        <Text node={model.fields.name} label="Name" autoComplete="username" />
        <Text
          node={model.fields.password}
          label="Password"
          type="password"
          autoComplete="current-password"
        />
      </Form>
    </Card>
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
    <Card title={first ? 'Create the first administrator' : 'Choose a password'}>
      <Form
        model={model}
        submit={first ? 'Create administrator' : 'Save password'}
        save={async ({ name, password }) => {
          await session.openLink(code, password, first ? name.trim() : undefined);
          done();
        }}
      >
        {first && <Text node={model.fields.name} label="Name" autoComplete="username" />}
        <Text
          node={model.fields.password}
          label="Password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters."
        />
        <Text
          node={model.fields.again}
          label="Password again"
          type="password"
          autoComplete="new-password"
        />
      </Form>
    </Card>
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
      <Title>{user?.name ?? 'Account'}</Title>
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
        <Text
          node={model.fields.current}
          label="Current password"
          type="password"
          autoComplete="current-password"
        />
        <Text
          node={model.fields.password}
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters. Your other sessions end."
        />
        <Text
          node={model.fields.again}
          label="New password again"
          type="password"
          autoComplete="new-password"
        />
      </Form>
      <p role="status">{saved ? 'The password was changed.' : ''}</p>
    </>
  );
}
