import {
  type ApiResult,
  createClient,
  createLocalTransport,
  createRegistry,
  defineHandler,
  defineRoute,
  NativeApiError,
  type RouteExposure,
} from '@joinbud/native-api';
import { useEffect, useState } from 'react';
import { Badge, Choice, Columns, Panel, Switch } from '../kit';

/** A Standard Schema written by hand. An application would use Zod or a similar library. */
const integer = (key: string) => ({
  '~standard': {
    version: 1 as const,
    vendor: 'demo',
    validate: (value: unknown) =>
      Number.isInteger((value as Record<string, unknown>)[key])
        ? { value }
        : { issues: [{ message: `${key} must be an integer` }] },
  },
});

type Behaviour = 'value' | 'expected' | 'bug';
interface Call {
  exposure: RouteExposure;
  permission: boolean;
  credential: 'none' | 'guest' | 'staff';
  quantity: '2' | '"two"';
  behaviour: Behaviour;
}

/** Make the same call through both transports. */
function run({ exposure, permission, credential, quantity, behaviour }: Call) {
  const quote = defineRoute({
    id: 'orders.quote',
    exposure,
    input: integer('quantity'),
    output: integer('cents'),
    ...(permission && { permission: 'orders:read' }),
  });
  const registry = createRegistry({
    handlers: [
      defineHandler(quote, (input) => {
        if (behaviour === 'expected') throw new NativeApiError('NOT_FOUND');
        if (behaviour === 'bug') throw new Error('Database password is wrong');
        return { cents: (input as { quantity: number }).quantity * 1250 };
      }),
    ],
    authorize: (ctx) => ctx.authorization === 'staff',
  });
  const input = { quantity: JSON.parse(quantity) as unknown };
  const options = credential === 'none' ? {} : { authorization: credential };
  return Promise.all([
    createClient({ quote }, createLocalTransport(registry)).quote(input, options),
    // The HTTP server's worker hands requests to the registry like this.
    registry.dispatch({ ...options, routeId: quote.id, input, transport: 'http' }),
  ]);
}

export default function NativeApi() {
  const [call, setCall] = useState<Call>({
    exposure: 'portable',
    permission: false,
    credential: 'none',
    quantity: '2',
    behaviour: 'value',
  });
  const [results, setResults] = useState<ApiResult<unknown>[]>([]);
  const set = (change: Partial<Call>) => setCall({ ...call, ...change });

  useEffect(() => {
    let active = true;
    run(call).then((next) => active && setResults(next));
    return () => {
      active = false;
    };
  }, [call]);

  return (
    <div className="grid gap-3">
      <Columns>
        <Panel title="Route orders.quote">
          <Choice
            label="exposure"
            options={['portable', 'local', 'server']}
            value={call.exposure}
            onChange={(exposure) => set({ exposure })}
          />
          <Switch
            label="Needs a permission"
            checked={call.permission}
            onChange={(permission) => set({ permission })}
          />
        </Panel>
        <Panel title="Caller">
          <Choice
            label="authorization (only staff has the permission)"
            options={['none', 'guest', 'staff']}
            value={call.credential}
            onChange={(credential) => set({ credential })}
          />
          <Choice
            label="quantity"
            options={['2', '"two"']}
            value={call.quantity}
            onChange={(quantity) => set({ quantity })}
          />
        </Panel>
      </Columns>
      <Choice
        label="The handler"
        options={[
          ['value', 'returns a value'],
          ['expected', 'throws NativeApiError'],
          ['bug', 'throws another error'],
        ]}
        value={call.behaviour}
        onChange={(behaviour) => set({ behaviour })}
      />
      <div role="status">
        <Columns>
          {results.map((result, index) => (
            <Panel
              key={index === 0 ? 'local' : 'http'}
              title={index === 0 ? 'In the same process' : 'Over HTTP'}
              tone={result.ok ? 'on' : 'off'}
              aside={
                <Badge tone={result.ok ? 'on' : 'off'}>
                  {result.ok ? 'ok' : result.error.code}
                </Badge>
              }
            >
              <code className="text-xs break-words">
                {JSON.stringify(result.ok ? result.value : result.error.message)}
              </code>
            </Panel>
          ))}
        </Columns>
      </div>
    </div>
  );
}
