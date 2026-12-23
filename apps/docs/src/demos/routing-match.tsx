import { createRouteMatcher, type RouteDefinition } from '@joinbud/router';
import { useEffect, useMemo, useState } from 'react';
import { Action, Badge, Panel, Result, Switch, TextField } from '../kit';

const createPage = { id: 'product.new', path: 'products/new' };

/** The routes of the shop. The order of two of them is up to the reader. */
function shop(newFirst: boolean): RouteDefinition[] {
  const product = {
    id: 'product',
    path: 'products/:productId',
    children: [
      { id: 'product.details', path: '' },
      { id: 'product.reviews', path: 'reviews' },
    ],
  };
  return [
    {
      id: 'app',
      path: '',
      children: [
        { id: 'home', path: '' },
        { id: 'products', path: 'products' },
        ...(newFirst ? [createPage, product] : [product, createPage]),
        { id: 'not-found', path: '**' },
      ],
    },
  ];
}
const rows = (routes: readonly RouteDefinition[], depth = 0): [RouteDefinition, number][] =>
  routes.flatMap((route) => [[route, depth], ...rows(route.children ?? [], depth + 1)]);

const examples = ['/', '/products/desk-lamp', '/products/desk-lamp/reviews', '/products/new'];

export default function RoutingMatch() {
  const [href, setHref] = useState('/products/desk-lamp/reviews');
  const [newFirst, setNewFirst] = useState(true);
  const [found, setFound] = useState<{ ids: string[]; params: object; error?: string }>();
  const routes = useMemo(() => shop(newFirst), [newFirst]);

  useEffect(() => {
    let stale = false;
    createRouteMatcher(routes, { rootId: 'shop' })
      .recognize(href)
      .then(
        ({ matches }) => ({
          ids: matches.map((match) => match.route.id),
          params: matches.at(-1)?.params ?? {},
        }),
        (error: Error) => ({ ids: [], params: {}, error: error.message }),
      )
      .then((next) => {
        if (!stale) setFound(next);
      });
    return () => {
      stale = true;
    };
  }, [routes, href]);

  return (
    <div className="grid gap-3">
      <TextField label="URL" value={href} onChange={setHref} />
      <div className="flex flex-wrap gap-2">
        {examples.map((example) => (
          <Action key={example} onClick={() => setHref(example)}>
            {example}
          </Action>
        ))}
      </div>
      <Panel>
        <Switch
          label="Declare product.new before product"
          note="Routes are tried in the order of declaration"
          checked={newFirst}
          onChange={setNewFirst}
        />
      </Panel>
      <ul className="grid gap-1.5" aria-label="Declared routes, in order">
        {rows(routes).map(([route, depth]) => {
          const matched = found?.ids.includes(route.id);
          return (
            <li key={route.id} style={{ marginInlineStart: `${depth * 1.25}rem` }}>
              <Panel
                title={
                  <>
                    {route.id}{' '}
                    <code className="text-xs text-fd-muted-foreground">'{route.path}'</code>
                  </>
                }
                tone={matched ? 'on' : 'idle'}
                aside={matched && <Badge tone="on">Matched</Badge>}
              />
            </li>
          );
        })}
      </ul>
      {found && (
        <Result
          title={found.error ? 'Rejected' : found.ids.join(' → ')}
          tone={found.error ? 'off' : 'on'}
        >
          <code>{found.error ?? `params: ${JSON.stringify(found.params)}`}</code>
        </Result>
      )}
    </div>
  );
}
