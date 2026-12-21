import type { ReactNode } from 'react';

/*
 * Marks for the "Built on" strip. The Rust mark is rustdoc's own logo; React, TypeScript and
 * Tailwind CSS follow their published marks; Vite and Bun are simplified drawings of theirs.
 * GPUI publishes no mark, so it gets a plain GPU glyph.
 */

const cogs = Array.from({ length: 32 }, (_, index) => index * 11.25);
const mounts = [0, 72, 144, 216, 288];

function Rust() {
  return (
    <svg viewBox="-53 -53 106 106" aria-hidden="true">
      <defs>
        <mask id="jb-rust-holes">
          <rect x="-60" y="-60" width="120" height="120" fill="white" />
          {mounts.map((angle) => (
            <circle key={angle} cy="-40" r="3" transform={`rotate(${angle})`} />
          ))}
        </mask>
      </defs>
      <g fill="currentColor" stroke="currentColor" strokeLinejoin="round">
        <path
          transform="translate(0.5 0.5)"
          strokeWidth="1"
          d="M-9-15H4C12-15 12-7 4-7H-9ZM-40 22H0V11H-9V3H1C12 3 6 22 15 22H40V3H34V5C34 13 25 12 24 7C23 2 19-2 18-2C33-10 24-26 12-26H-35V-15H-25V11H-40Z"
        />
        <g mask="url(#jb-rust-holes)">
          <circle r="43" fill="none" strokeWidth="9" />
          {cogs.map((angle) => (
            <polygon
              key={angle}
              strokeWidth="3"
              points="46,3 51,0 46,-3"
              transform={`rotate(${angle})`}
            />
          ))}
          {mounts.map((angle) => (
            <polygon
              key={angle}
              strokeWidth="6"
              points="-7,-42 0,-35 7,-42"
              transform={`rotate(${angle})`}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}

function ReactMark() {
  return (
    <svg viewBox="-11.5 -10.23 23 20.46" aria-hidden="true">
      <circle r="2.05" fill="#58c4dc" />
      <g fill="none" stroke="#58c4dc" strokeWidth="1">
        <ellipse rx="11" ry="4.2" />
        <ellipse rx="11" ry="4.2" transform="rotate(60)" />
        <ellipse rx="11" ry="4.2" transform="rotate(120)" />
      </g>
    </svg>
  );
}

function TypeScript() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect width="24" height="24" rx="2.5" fill="#3178c6" />
      <text
        x="21.5"
        y="20.5"
        textAnchor="end"
        fill="#fff"
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        fontSize="11"
        fontWeight="700"
        letterSpacing="-0.4"
      >
        TS
      </text>
    </svg>
  );
}

function Tailwind() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#38bdf8"
        d="M12 4.8c-3.2 0-5.2 1.6-6 4.8 1.2-1.6 2.6-2.2 4.2-1.8.913.228 1.565.89 2.288 1.624C13.666 10.618 15.027 12 18 12c3.2 0 5.2-1.6 6-4.8-1.2 1.6-2.6 2.2-4.2 1.8-.913-.228-1.565-.89-2.288-1.624C16.337 6.182 14.976 4.8 12 4.8zM6 12c-3.2 0-5.2 1.6-6 4.8 1.2-1.6 2.6-2.2 4.2-1.8.913.228 1.565.89 2.288 1.624C7.665 17.818 9.026 19.2 12 19.2c3.2 0 5.2-1.6 6-4.8-1.2 1.6-2.6 2.2-4.2 1.8-.913-.228-1.565-.89-2.288-1.624C10.337 13.382 8.976 12 6 12z"
      />
    </svg>
  );
}

function Vite() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="jb-vite" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#41d1ff" />
          <stop offset="1" stopColor="#bd34fe" />
        </linearGradient>
      </defs>
      <path
        fill="url(#jb-vite)"
        d="M23.4 3.6 12.5 23a.6.6 0 0 1-1 0L.6 3.6a.6.6 0 0 1 .6-.9l10.7 1.9h.2l10.6-1.9a.6.6 0 0 1 .7.9z"
      />
      <path
        fill="#ffc517"
        d="M17.2.1 9.4 1.6a.3.3 0 0 0-.3.3l-.5 8.1a.3.3 0 0 0 .4.3l2.2-.5a.3.3 0 0 1 .4.4l-.7 3.2a.3.3 0 0 0 .4.4l1.3-.4a.3.3 0 0 1 .4.4l-1 4.9c-.1.3.3.5.5.2l.1-.2 6-12a.3.3 0 0 0-.3-.5l-2.3.5a.3.3 0 0 1-.4-.4L17.6.5a.3.3 0 0 0-.4-.4z"
      />
    </svg>
  );
}

function Bun() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#fbf0df"
        stroke="#3b2c21"
        strokeWidth="1"
        d="M12 4.2c5.9 0 10.6 4.3 10.6 9 0 3.8-4.7 6.6-10.6 6.6S1.4 17 1.4 13.2c0-4.7 4.7-9 10.6-9z"
      />
      <path
        fill="none"
        stroke="#ccbea7"
        strokeLinecap="round"
        strokeWidth="0.9"
        d="M8.5 6.2c.5 1.2.4 2.3-.3 3.3M11.3 5.6c.5 1 .5 2.1 0 3.2M14.2 6c.6 1 .7 2 .3 3.1"
      />
      <circle cx="9" cy="13" r="1.2" fill="#3b2c21" />
      <circle cx="15" cy="13" r="1.2" fill="#3b2c21" />
      <path fill="#b71422" d="M10.6 14.8h2.8c0 .9-.6 1.6-1.4 1.6s-1.4-.7-1.4-1.6z" />
      <ellipse cx="7.2" cy="15" rx="1.3" ry=".7" fill="#febbd0" />
      <ellipse cx="16.8" cy="15" rx="1.3" ry=".7" fill="#febbd0" />
    </svg>
  );
}

function Gpu() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="5" y="5" width="14" height="14" rx="1.5" />
      <rect x="9" y="9" width="6" height="6" />
      <path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3" />
    </svg>
  );
}

export const builtOn: Array<{ name: string; mark: () => ReactNode; href: string }> = [
  { name: 'React', mark: ReactMark, href: 'https://react.dev' },
  { name: 'TypeScript', mark: TypeScript, href: 'https://www.typescriptlang.org' },
  { name: 'Rust', mark: Rust, href: 'https://www.rust-lang.org' },
  { name: 'GPUI', mark: Gpu, href: 'https://github.com/zed-industries/zed/tree/main/crates/gpui' },
  { name: 'Vite', mark: Vite, href: 'https://vite.dev' },
  { name: 'Bun', mark: Bun, href: 'https://bun.com' },
  { name: 'Tailwind CSS', mark: Tailwind, href: 'https://tailwindcss.com' },
];
