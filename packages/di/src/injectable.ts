import { decoratorsOf, defineDecorator } from '@joinbud/decorators';
import { type Service, type ServiceOptions, service } from './contracts.js';

const options = Symbol('injectable');
const services = new WeakMap<() => unknown, Service<unknown>>();

/**
 * Marks a zero-argument factory as a service. Read the descriptor with {@link serviceOf}:
 *
 * ```ts
 * @injectable({ providedIn: 'root' })
 * export function createUserApi() {
 *   const http = inject(Http);
 *   return { get: (id: string) => http.get(`/users/${id}`) };
 * }
 * const api = inject(serviceOf(createUserApi));
 * ```
 * @typeParam F - The factory; it takes no arguments.
 * @param settings - Display name (defaults to the function name without a leading `create`)
 *   and root binding policy.
 * @returns The decorator.
 */
export function injectable<F extends () => unknown>(settings: Partial<ServiceOptions> = {}) {
  return defineDecorator<F>('injectable', (_fn, context) => {
    context.metadata[options] = {
      // `createCart` is named `Cart` in errors and cycle paths: the key you import.
      name: settings.name ?? context.name.replace(/^create(?=[A-Z])/, ''),
      providedIn: settings.providedIn ?? null,
    };
    return undefined;
  });
}

/**
 * The service descriptor of an `@injectable` factory. Each call returns the same descriptor, so
 * it works as a provider and as an injection key.
 * @typeParam T - What the factory returns.
 * @param factory - A function decorated with {@link injectable}.
 * @returns The service descriptor.
 */
export function serviceOf<T>(factory: () => T): Service<T> {
  let found = services.get(factory);
  if (!found) {
    const settings = decoratorsOf(factory)?.metadata[options] as ServiceOptions | undefined;
    if (!settings) throw new TypeError(`${factory.name || 'This function'} is not @injectable`);
    found = service(factory, settings);
    services.set(factory, found);
  }
  return found as Service<T>;
}
