// Syntax colours for the code frame, as Starlight's code blocks have them:
// Shiki, with the theme Starlight ships as `starlight-dark` (Night Owl with no
// italics; night-owl-dark.jsonc here is that file, with its licence). It is
// loaded apart from the page's own script, which shows the code plain until
// this arrives.

import { createHighlighterCoreSync } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import html from 'shiki/langs/html.mjs'; // brings JavaScript and CSS with it, for what is in a <script> or a <style>
import markdown from 'shiki/langs/markdown.mjs';
import tsx from 'shiki/langs/tsx.mjs';
import type { Language } from './code';
import theme from './night-owl-dark.jsonc';

export interface Token {
  text: string;
  color?: string;
}

const highlighter = createHighlighterCoreSync({
  themes: [theme],
  langs: [html, tsx, markdown],
  engine: createJavaScriptRegexEngine(),
});

/** The code as lines of coloured tokens. */
export function highlight(code: string, lang: Language): Token[][] {
  return highlighter
    .codeToTokensBase(code, { lang, theme: theme.name })
    .map((line) => line.map((token) => ({ text: token.content, color: token.color })));
}
