import { createHighlighterCore } from '@shikijs/core';
import { createJavaScriptRegexEngine } from '@shikijs/engine-javascript';
import json from '@shikijs/langs/json';
import rust from '@shikijs/langs/rust';
import shellscript from '@shikijs/langs/shellscript';
import toml from '@shikijs/langs/toml';
import tsx from '@shikijs/langs/tsx';
import typescript from '@shikijs/langs/typescript';
import yaml from '@shikijs/langs/yaml';
import githubDark from '@shikijs/themes/github-dark';
import githubLight from '@shikijs/themes/github-light';
import type { SyntaxToken } from '../src/model';

const shiki = await createHighlighterCore({
  langs: [typescript, tsx, shellscript, json, toml, rust, yaml],
  themes: [githubLight, githubDark],
  engine: createJavaScriptRegexEngine(),
});
const themes = { light: 'github-light', dark: 'github-dark' } as const;
const aliases: Record<string, string> = {
  ts: 'typescript',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  shell: 'shellscript',
  console: 'shellscript',
  jsonc: 'json',
  yml: 'yaml',
  rs: 'rust',
  js: 'typescript',
  jsx: 'tsx',
};

/** Light and dark token colors for the interactive code view, which links API names. */
export function highlightTokens(
  code: string,
  lang: 'typescript' | 'tsx' = 'typescript',
): SyntaxToken[] {
  const lines = shiki.codeToTokens(code.trimEnd(), { lang, themes }).tokens;
  return lines.flatMap((line, index) => [
    ...(index ? [{ text: '\n', color: '', dark: '' }] : []),
    ...line.map((token) => ({
      text: token.content,
      color: token.htmlStyle?.color ?? token.color ?? '',
      dark: token.htmlStyle?.['--shiki-dark'] ?? '',
    })),
  ]);
}

function decode(html: string) {
  return html
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
}

/** Replace the plain fenced code blocks of rendered Markdown with dual-theme Shiki markup. */
export function highlightHtml(html: string) {
  return html.replace(
    /<pre><code(?: class="language-([\w-]+)")?>([\s\S]*?)<\/code><\/pre>/g,
    (_, language: string | undefined, body: string) => {
      const lang = aliases[language ?? ''] ?? language ?? 'text';
      const known = shiki.getLoadedLanguages().includes(lang);
      return shiki.codeToHtml(decode(body).replace(/\n$/, ''), {
        lang: known ? lang : 'text',
        themes,
        defaultColor: false,
      });
    },
  );
}

export function disposeHighlighter() {
  shiki.dispose();
}
