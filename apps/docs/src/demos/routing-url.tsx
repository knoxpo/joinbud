import {
  createRouteMatcher,
  defineQuery,
  defineRoutes,
  parseRouteUrl,
  query,
  serializeRouteUrl,
} from '@joinbud/router';
import { useEffect, useState } from 'react';
import { Action, Columns, Output, Result, TextField } from '../kit';

const matcher = createRouteMatcher(
  defineRoutes([
    {
      id: 'list',
      path: 'products/:category',
      query: defineQuery({
        page: query.integer({ default: 1, min: 1 }),
        sort: query.enum(['name', 'price'], { default: 'name' }),
        tag: query.repeated(),
      }),
    },
  ]),
  { rootId: 'shop' },
);

const examples = [
  ['Unordered', '/products/lamps/?tag=red&sort=price&page=2&tag=desk'],
  ['Encoded slash', '/products/home%2foffice?utm=mail+may'],
  ['Page 0', '/products/lamps?page=0'],
  ['Empty segment', '/products//lamps'],
  ['No route', '/lamps'],
] as const;

async function read(href: string) {
  const { matches, url } = await matcher.recognize(href);
  const { params, queryParams } = matches[0];
  const declared = Object.keys(queryParams);
  return {
    canonical: serializeRouteUrl(parseRouteUrl(href)),
    params: JSON.stringify(params, null, 2),
    typed: JSON.stringify(queryParams, null, 2),
    others: url.queryPairs.map(([key]) => key).filter((key) => !declared.includes(key)),
  };
}

export default function RoutingUrl() {
  const [href, setHref] = useState<string>(examples[0][1]);
  const [seen, setSeen] = useState<Awaited<ReturnType<typeof read>> | string>();

  useEffect(() => {
    let stale = false;
    read(href)
      .catch((error: Error) => error.message)
      .then((next) => {
        if (!stale) setSeen(next);
      });
    return () => {
      stale = true;
    };
  }, [href]);

  return (
    <div className="grid gap-3">
      <TextField label="URL" value={href} onChange={setHref} />
      <div className="flex flex-wrap gap-2">
        {examples.map(([name, example]) => (
          <Action key={name} onClick={() => setHref(example)}>
            {name}
          </Action>
        ))}
      </div>
      {typeof seen === 'object' && (
        <>
          <Output label="Canonical form, as written to history">{seen.canonical}</Output>
          <Columns>
            <Output label="params">{seen.params}</Output>
            <Output label="queryParams, decoded by the codecs">{seen.typed}</Output>
          </Columns>
        </>
      )}
      {seen && (
        <Result
          title={typeof seen === 'string' ? 'Rejected' : 'Accepted'}
          tone={typeof seen === 'string' ? 'off' : 'on'}
          aside={typeof seen === 'string' && <code className="text-xs">{seen}</code>}
        >
          {typeof seen === 'object' &&
            (seen.others.length
              ? `Kept in the URL, but declared by no route: ${seen.others.join(', ')}`
              : 'Every query key is declared by the route.')}
        </Result>
      )}
    </div>
  );
}
