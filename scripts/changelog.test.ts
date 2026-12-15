import { expect, test } from 'bun:test';
import { cutRelease, parseChangelog, releaseNotes } from './changelog';

const text = `# Changelog

Intro.

## Unreleased

- New thing.

## 0.1.0

Released 14 December 2026.

- First.
`;

test('the changelog splits into Unreleased and version sections', () => {
  expect(parseChangelog(text).sections.map((entry) => entry.heading)).toEqual([
    'Unreleased',
    '0.1.0',
  ]);
  expect(releaseNotes('0.1.0', text)).toBe('Released 14 December 2026.\n\n- First.');
  expect(() => releaseNotes('0.2.0', text)).toThrow('has no "## 0.2.0" section');
});

test('cutting a release moves Unreleased into a dated version section', () => {
  const cut = cutRelease(text, '0.2.0', new Date('2027-01-05T12:00:00Z'));
  expect(cut).toBe(`# Changelog

Intro.

## Unreleased

## 0.2.0

Released 5 January 2027.

- New thing.

## 0.1.0

Released 14 December 2026.

- First.
`);
  expect(() => cutRelease(cut, '0.3.0', new Date())).toThrow('under "## Unreleased"');
  expect(() => cutRelease(text, '0.1.0', new Date())).toThrow('already has');
});
