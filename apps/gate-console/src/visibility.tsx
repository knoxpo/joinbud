// What applications of users get to know, and what is recorded about its use.
import { useInject } from '@joinbud/react';
import { RouterLink } from '@joinbud/react/router';
import { Card } from '@joinbud/ui/card';
import { Choice } from '@joinbud/ui/form-fields';
import { Disclosure, Facts, Muted, PageHeader, Section } from '@joinbud/ui/page';
import { Switch } from '@joinbud/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@joinbud/ui/table';
import { EyeIcon } from 'lucide-react';
import { useState } from 'react';
import { type Project, Session, useLoad } from './api.ts';
import { Nothing, nameLink, Problem, Show, useAction } from './kit.tsx';
import { WithProject } from './overview.tsx';
import { useDefinitions } from './project.tsx';
import { projectHref } from './scope.tsx';
import { type Answer, addSources, saySources, unlessDenied } from './usage.tsx';
import { orNothing, visibilities, visibilityOf } from './words.ts';

/** The configuration that applications of users download, as it is. */
function Received({ project }: { project: Project }) {
  const session = useInject(Session);
  const [environment, setEnvironment] = useState(project.environments[0]?.name ?? '');
  const loaded = useLoad(JSON.stringify(['client', project.name, environment]), async () => {
    const client = session.client({ project: project.name, environment });
    return (await client.clientConfig().catch(orNothing)) ?? null;
  });
  return (
    <Section
      title="What clients receive"
      hint="The published configuration as every client can read it, without the rules that stay on the server."
      actions={
        <Choice
          label="Environment"
          hideLabel
          className="w-48"
          value={environment}
          onChange={setEnvironment}
          options={project.environments.map(({ name }) => name)}
        />
      }
    >
      <Show loaded={loaded}>
        {(config) => {
          if (!config) return <Muted>Nothing is published in {environment} yet.</Muted>;
          const names = Object.keys(config.features);
          return (
            <>
              <p className="text-sm">
                {names.length
                  ? `The rules of ${names.join(', ')}.`
                  : 'No rules. All of them stay on the server.'}
              </p>
              <Disclosure title="Exact configuration">
                <pre className="max-h-96 overflow-auto rounded-lg border p-3 font-mono text-xs">
                  {JSON.stringify(config, null, 2)}
                </pre>
              </Disclosure>
            </>
          );
        }}
      </Show>
    </Section>
  );
}

function VisibilityOf({ project }: { project: Project }) {
  const { name, environments, defines } = project;
  const session = useInject(Session);
  const { loaded } = useDefinitions(name);
  const { busy, error, run } = useAction();
  const path = `/admin/projects/${encodeURIComponent(name)}/unrecorded`;
  const unrecorded = useLoad(path, () => session.send<string[]>('GET', path));
  const usage = useLoad(`sources ${name}`, async () => {
    const answers = await Promise.all(
      environments.map((one) => {
        const parts = ['projects', name, 'environments', one.name, 'usage'];
        const url = `/${parts.map(encodeURIComponent).join('/')}?days=30`;
        return session.send<Answer>('GET', url).catch(unlessDenied);
      }),
    );
    return addSources(answers.flatMap((answer) => answer ?? []));
  });
  const record = (feature: string, recorded: boolean) =>
    run(async () => {
      await session.send('PUT', path, { feature, recorded });
      await unrecorded.reload();
    });
  return (
    <>
      <Problem error={error ?? unrecorded.error ?? usage.error} />
      <Show loaded={loaded}>
        {({ definitions }) => {
          const features = Object.entries(definitions.features);
          if (!features.length)
            return (
              <Nothing icon={<EyeIcon />} title="No features">
                <RouterLink href={projectHref(name, '/features')}>Create one</RouterLink>
              </Nothing>
            );
          return (
            <Card className="py-0">
              <Table aria-label="Visibility">
                <TableHeader>
                  <TableRow>
                    <TableHead>Feature</TableHead>
                    <TableHead className="max-lg:hidden">What a client receives</TableHead>
                    <TableHead className="max-md:hidden">Uses in 30 days</TableHead>
                    <TableHead className="text-right">Count uses</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {features.map(([key, definition]) => {
                    const uses = usage.value?.get(key);
                    const said = uses ? saySources(uses) : usage.value && 'None counted';
                    return (
                      <TableRow key={key}>
                        <TableCell className="whitespace-normal">
                          <RouterLink
                            className={nameLink}
                            href={projectHref(name, `/features/${encodeURIComponent(key)}`)}
                          >
                            {key}
                          </RouterLink>
                          <Muted>{visibilityOf(definition).name}</Muted>
                          <Muted className="md:hidden">{said}</Muted>
                        </TableCell>
                        <TableCell className="whitespace-normal text-muted-foreground max-lg:hidden">
                          {visibilityOf(definition).client}
                        </TableCell>
                        <TableCell className="whitespace-normal text-muted-foreground max-md:hidden">
                          {said}
                        </TableCell>
                        <TableCell className="text-right">
                          {unrecorded.value && (
                            <Switch
                              aria-label={`Count uses of ${key}`}
                              checked={!unrecorded.value.includes(key)}
                              disabled={!defines || busy}
                              onCheckedChange={(on) => void record(key, on)}
                            />
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Card>
          );
        }}
      </Show>
      <Muted className="-mt-5">
        The numbers are of all environments together. The API key of an application tells whether it
        is a client or a server. Only numbers are stored, and never who used a feature. With the
        switch off, new counts are dropped, and old ones stay.
      </Muted>
      <Section
        title="What the three choices mean"
        hint="You choose one in the form of a feature. There is none for the client alone: what a client decides, the server knows and can decide too, with the same result."
      >
        <Facts facts={Object.values(visibilities).map((one) => [one.name, one.client] as const)} />
      </Section>
      {environments.length > 0 && <Received project={project} />}
    </>
  );
}

export function Visibility() {
  return (
    <>
      <PageHeader description="Where each feature is decided, what applications of your users get to know about it, and what is counted.">
        Visibility
      </PageHeader>
      <WithProject>
        {(project) => <VisibilityOf key={project.name} project={project} />}
      </WithProject>
    </>
  );
}
