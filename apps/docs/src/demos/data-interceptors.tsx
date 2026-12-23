import { createHttpClient, type HttpInterceptor } from '@joinbud/http';
import { useState } from 'react';
import { Action, Badge, Choice, Columns, Panel, Result, Switch } from '../kit';

type Order = 'log first' | 'bearer first';
interface Step {
  at: string;
  direction: 'request' | 'response';
  text: string;
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

async function send(order: Order, signedIn: boolean, mapErrors: boolean) {
  const steps: Step[] = [];
  const seen = (request: Request) =>
    request.headers.has('authorization') ? 'a token' : 'no token';

  const log: HttpInterceptor = async (request, next) => {
    steps.push({ at: 'log', direction: 'request', text: `sees ${seen(request)}` });
    const response = await next(request);
    steps.push({ at: 'log', direction: 'response', text: `sees status ${response.status}` });
    return response;
  };
  const bearer: HttpInterceptor = async (request, next) => {
    const headers = new Headers(request.headers);
    if (signedIn) headers.set('authorization', 'Bearer demo');
    const text = signedIn ? 'adds the token' : 'has no token to add';
    steps.push({ at: 'bearer', direction: 'request', text });
    const response = await next(new Request(request, { headers }));
    steps.push({ at: 'bearer', direction: 'response', text: 'passes it on' });
    return response;
  };
  const httpErrors: HttpInterceptor = async (request, next) => {
    steps.push({ at: 'httpErrors', direction: 'request', text: 'passes it on' });
    const response = await next(request);
    const text = response.ok ? 'passes it on' : 'throws';
    steps.push({ at: 'httpErrors', direction: 'response', text });
    if (!response.ok) throw new HttpError(response.status);
    return response;
  };

  const api = createHttpClient({
    baseUrl: 'https://shop.example/api/',
    interceptors: [
      ...(order === 'log first' ? [log, bearer] : [bearer, log]),
      ...(mapErrors ? [httpErrors] : []),
    ],
    // The transport is a fake, so nothing leaves this page.
    fetch: async (request) => {
      const status = request.headers.has('authorization') ? 200 : 401;
      steps.push({ at: 'fetch', direction: 'request', text: `gets ${seen(request)}` });
      return Response.json({ orders: 3 }, { status });
    },
  });
  try {
    const { orders } = await api.request('orders', {
      decode: (response) => response.json() as Promise<{ orders: number }>,
    });
    return { steps, ok: true, outcome: `Resolved with ${orders} orders` };
  } catch (error) {
    const kind = error instanceof HttpError ? `HttpError, status ${error.status}` : String(error);
    return { steps, ok: false, outcome: `Rejected with ${kind}` };
  }
}

export default function DataInterceptors() {
  const [order, setOrder] = useState<Order>('log first');
  const [signedIn, setSignedIn] = useState(true);
  const [mapErrors, setMapErrors] = useState(false);
  const [sent, setSent] = useState<Awaited<ReturnType<typeof send>>>();
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setSent(undefined);
    };

  return (
    <div className="grid gap-3">
      <Choice
        label="interceptors, outermost first"
        options={['log first', 'bearer first']}
        value={order}
        onChange={change(setOrder)}
      />
      <Columns>
        <Panel>
          <Switch label="Signed in" checked={signedIn} onChange={change(setSignedIn)} />
        </Panel>
        <Panel>
          <Switch label="Add httpErrors last" checked={mapErrors} onChange={change(setMapErrors)} />
        </Panel>
      </Columns>
      <div>
        <Action onClick={async () => setSent(await send(order, signedIn, mapErrors))}>
          Send GET orders
        </Action>
      </div>
      {sent && (
        <ol className="grid gap-1.5">
          {sent.steps.map((step) => (
            <li key={`${step.at} ${step.direction}`}>
              <Panel
                title={
                  <>
                    <code>{step.at}</code> {step.text}
                  </>
                }
                tone={step.at === 'fetch' ? 'accent' : 'idle'}
                aside={
                  <Badge tone={step.direction === 'request' ? 'info' : 'idle'}>
                    {step.direction === 'request' ? '↓ request' : '↑ response'}
                  </Badge>
                }
              />
            </li>
          ))}
        </ol>
      )}
      <Result
        title={sent?.outcome ?? 'Not sent yet'}
        tone={!sent ? 'idle' : sent.ok ? 'on' : 'off'}
      />
    </div>
  );
}
