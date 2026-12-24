import { LanguageDescription, type Language } from '@codemirror/language';
import { languages as catalog } from '@codemirror/language-data';
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight';

export type SyntaxKind = 'keyword' | 'string' | 'number' | 'comment' | 'function' | 'type';
export type SyntaxTree = Parameters<typeof highlightTree>[0];
type Parser = Language['parser'];

const languages = [...catalog, LanguageDescription.of({
  name: 'Svelte', extensions: ['svelte'],
  load: async () => (await import('@replit/codemirror-lang-svelte')).svelte()
})];
// Names the catalog misses, or gives to a less common language.
const aliases: Record<string, string> = {
  js: 'JSX', mjs: 'JSX', cjs: 'JSX', pyi: 'Python', zsh: 'Shell', jsonc: 'JavaScript', json5: 'JavaScript',
  m: 'Objective-C', cfg: 'Properties files'
};
const prose = new Set(['Markdown', 'Textile', 'Troff', 'LaTeX']);
// These switch languages partway through. A fragment from inside a <script>
// reads as markup, so they need everything above it.
const mixed = new Set(['HTML', 'Svelte', 'Vue', 'Liquid', 'Jinja', 'PHP']);

function describe(file: string) {
  const name = file.slice(file.lastIndexOf('/') + 1);
  const extension = /[^.]\.([^.]+)$/.exec(name)?.[1].toLowerCase();
  if (extension && Object.hasOwn(aliases, extension)) return LanguageDescription.matchLanguageName(languages, aliases[extension], false);
  // A dotfile such as .ts has no extension.
  if (!extension && name.startsWith('.')) return null;
  return LanguageDescription.matchFilename(languages, name) ??
    (extension ? LanguageDescription.matchFilename(languages, `x.${extension}`) : null);
}

// This module and each parser load on demand, so a plain file pays for neither.
export async function loadParser(file: string, whole = true): Promise<Parser | undefined> {
  const description = describe(file);
  if (!description || prose.has(description.name) || (!whole && mixed.has(description.name))) return;
  return (await description.load()).language.parser;
}

const kinds = tagHighlighter([
  { tag: [t.keyword, t.modifier], class: 'keyword' },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.escape], class: 'string' },
  { tag: [t.number, t.bool, t.null, t.atom, t.color], class: 'number' },
  { tag: t.comment, class: 'comment' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName, t.attributeName], class: 'function' },
  { tag: [t.typeName, t.className, t.meta, t.tagName], class: 'type' }
] satisfies { tag: unknown; class: SyntaxKind }[]);

const SLICE = 8;

// Parse in slices so a large file never holds up scrolling or typing, and stop
// when the reader has moved on to another diff.
export async function parseSyntax(text: string, parser: Parser, signal?: AbortSignal): Promise<SyntaxTree> {
  const parse = parser.startParse(text);
  let deadline = performance.now() + SLICE;
  for (;;) {
    const tree = parse.advance();
    if (tree) return tree;
    if (performance.now() < deadline) continue;
    await new Promise(resolve => setTimeout(resolve));
    signal?.throwIfAborted();
    deadline = performance.now() + SLICE;
  }
}

export function syntaxTokens(tree: SyntaxTree, from: number, to: number,
  add: (from: number, to: number, kind: SyntaxKind) => void) {
  highlightTree(tree, kinds, (start, end, kind) => add(start, end, kind as SyntaxKind), from, to);
}
