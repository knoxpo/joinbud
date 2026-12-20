/**
 * Read and update CHANGELOG.md, the single record of what each release contains.
 *
 * The file has an `## Unreleased` section for changes on main, then one `## <version>` section per
 * release, newest first. `bun scripts/release.ts version` moves Unreleased into a new version
 * section, the release workflow publishes that section as the GitHub release notes, and the docs
 * site renders the whole file as its Changelog page.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const changelogPath = join(import.meta.dir, '..', 'CHANGELOG.md');

export interface ChangelogSection {
  /** `Unreleased` or a version such as `0.1.0`. */
  heading: string;
  body: string;
}

/** Split the changelog into its intro and its `## ` sections, in file order. */
export function parseChangelog(text: string) {
  const [intro, ...parts] = text.split(/^## /m);
  const sections: ChangelogSection[] = parts.map((part) => {
    const newline = part.indexOf('\n');
    const heading = (newline < 0 ? part : part.slice(0, newline)).trim();
    return { heading, body: newline < 0 ? '' : part.slice(newline + 1).trim() };
  });
  return { intro: intro.trimEnd(), sections };
}

/** The notes of one released version; throws if the changelog has no section for it. */
export function releaseNotes(version: string, text = readFileSync(changelogPath, 'utf8')) {
  const section = parseChangelog(text).sections.find((entry) => entry.heading === version);
  if (!section?.body) throw new Error(`CHANGELOG.md has no "## ${version}" section`);
  return section.body;
}

/** The entries waiting under `## Unreleased`; empty when nothing has been described yet. */
export function unreleasedNotes(text = readFileSync(changelogPath, 'utf8')) {
  return parseChangelog(text).sections.find((entry) => entry.heading === 'Unreleased')?.body ?? '';
}

/** The next version for these notes: a minor release when an entry is marked **Breaking** or
 * starts with `New:`, a patch release otherwise. Nothing to release gives `undefined`. */
export function suggestVersion(current: string, notes: string) {
  if (!notes.trim()) return undefined;
  const [major, minor, patch] = current.split('.').map(Number);
  return /^- (?:\*\*Breaking|New:)/m.test(notes)
    ? `${major}.${minor + 1}.0`
    : `${major}.${minor}.${patch + 1}`;
}

/** Turn the Unreleased section into the section of `version`, released on `date`. */
export function cutRelease(text: string, version: string, date: Date) {
  const { intro, sections } = parseChangelog(text);
  if (sections.some((entry) => entry.heading === version))
    throw new Error(`CHANGELOG.md already has a "## ${version}" section`);
  const unreleased = sections.find((entry) => entry.heading === 'Unreleased');
  if (!unreleased?.body)
    throw new Error('Describe the release under "## Unreleased" in CHANGELOG.md first');
  const released = date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const rest = sections.filter((entry) => entry !== unreleased);
  const ordered = [
    { heading: 'Unreleased', body: '' },
    { heading: version, body: `Released ${released}.\n\n${unreleased.body}` },
    ...rest,
  ];
  return `${intro}\n\n${ordered
    .map(({ heading, body }) => (body ? `## ${heading}\n\n${body}\n` : `## ${heading}\n`))
    .join('\n')}`;
}

export function cutReleaseFile(version: string, date = new Date()) {
  writeFileSync(changelogPath, cutRelease(readFileSync(changelogPath, 'utf8'), version, date));
}
