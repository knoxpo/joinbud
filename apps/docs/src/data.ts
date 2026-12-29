import { pageFile, type ReferencePage } from './model';

/** Deployment base path, for example `/joinbud/` on GitHub Pages. */
export const base = import.meta.env.BASE_URL;

/** Fetch one generated JSON file of the site. */
export async function load<T>(path: string): Promise<T> {
  const response = await fetch(`${base}${path}`);
  if (!response.ok) throw new Error(`Could not load documentation (HTTP ${response.status})`);
  return response.json();
}

export const loadPage = (url: string) => load<ReferencePage>(pageFile(url));
