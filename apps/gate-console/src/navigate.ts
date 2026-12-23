import type { NavigateOptions } from '@joinbud/router';

type Go = (href: string, options?: NavigateOptions) => Promise<unknown>;
let go: Go | undefined;

/** Set once by the entry, so that pages do not import the routes that import them. */
export const provideNavigate = (next: Go) => {
  go = next;
};
export const navigate: Go = async (href, options) => go?.(href, options);
