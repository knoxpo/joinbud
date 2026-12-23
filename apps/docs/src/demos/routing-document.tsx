import { inject, token } from '@joinbud/di';
import { createRouteMatcher, defineRoutes, RouteError, type TransferValue } from '@joinbud/router';
import { prepareRouteDocument } from '@joinbud/router/server';
import { useEffect, useState } from 'react';
import { Badge, Choice, Columns, Output, Result } from '../kit';

type User = 'guest' | 'customer' | 'admin';
const CurrentUser = token<User>('CurrentUser');
const product = { name: 'Desk lamp', price: 4999, supplierCost: 2100 };

const matcher = createRouteMatcher(
  defineRoutes([
    {
      id: 'product',
      path: 'products/:id',
      resolve: {
        product({ route }) {
          if (route.params.id !== 'desk-lamp') throw new RouteError('record-not-found');
          return product;
        },
      },
    },
    {
      id: 'admin',
      path: 'admin',
      canActivate: [
        () => {
          const user = inject(CurrentUser);
          return user === 'guest' ? { redirectTo: '/login' } : user === 'admin';
        },
      ],
    },
  ]),
  { rootId: 'shop' },
);

async function answer(path: string, user: User) {
  const prepared = await prepareRouteDocument(new Request(`https://shop.example${path}`), matcher, {
    generation: 'build-12',
    providers: () => [{ provide: CurrentUser, useValue: user }],
    selectData(frame): Record<string, TransferValue> {
      const data = frame.data.product as typeof product | undefined;
      return data ? { product: { name: data.name, price: data.price } } : {};
    },
  });
  if (prepared instanceof Response)
    return { status: prepared.status, location: prepared.headers.get('location') };
  const [route] = prepared.snapshot.routes.values();
  const text = {
    server: JSON.stringify(route.data, null, 2),
    page: JSON.stringify(prepared.transfer.routes[0].data, null, 2),
  };
  prepared.close();
  return { status: 200, text };
}

const meaning: Record<number, string> = {
  200: 'A prepared document: render it, stream it, then close it.',
  307: 'A Response: a guard redirected.',
  403: 'A Response: a guard refused. No resolver ran.',
  404: 'A Response: no route matched, or a resolver found no record.',
};

export default function RoutingDocument() {
  const [path, setPath] = useState('/products/desk-lamp');
  const [user, setUser] = useState<User>('guest');
  const [outcome, setOutcome] = useState<Awaited<ReturnType<typeof answer>>>();

  useEffect(() => {
    let stale = false;
    answer(path, user).then((next) => {
      if (!stale) setOutcome(next);
    });
    return () => {
      stale = true;
    };
  }, [path, user]);

  return (
    <div className="grid gap-3">
      <Choice
        label="GET request for"
        options={['/products/desk-lamp', '/products/sofa', '/admin', '/unknown']}
        value={path}
        onChange={setPath}
      />
      <Choice
        label="Signed in as"
        options={['guest', 'customer', 'admin']}
        value={user}
        onChange={setUser}
      />
      {outcome && (
        <Result
          title={meaning[outcome.status]}
          tone={outcome.status === 200 ? 'on' : outcome.status === 307 ? 'warn' : 'off'}
          aside={<Badge>{outcome.status === 200 ? 'PreparedDocument' : `${outcome.status}`}</Badge>}
        >
          {outcome.location && `Location: ${outcome.location}`}
        </Result>
      )}
      {outcome?.text && (
        <Columns>
          <Output label="Route data on the server">{outcome.text.server}</Output>
          <Output label="Selected for the page by selectData">{outcome.text.page}</Output>
        </Columns>
      )}
    </div>
  );
}
