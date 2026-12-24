import { expect, it } from 'vitest';
import { loadParser, parseSyntax, syntaxTokens } from './syntax';

async function tokens(text: string, file: string) {
  const found: string[] = [];
  const parser = (await loadParser(file))!;
  syntaxTokens(await parseSyntax(text, parser), 0, text.length, (from, to, kind) => found.push(`${kind}:${text.slice(from, to)}`));
  return found;
}
const colored = async (files: string[], whole?: boolean) =>
  (await Promise.all(files.map(async file => await loadParser(file, whole) ? file : ''))).filter(Boolean);

it('recognizes code across the language catalog and leaves prose and unknown files plain', async () => {
  const code = ['src/a.ts', 'a.test.TS', 'a.tsx', 'a.mjs', 'a.jsx', 'a.py', 'a.pyi', 'a.rs', 'a.go', 'a.java', 'a.rb', 'a.swift',
    'a.kt', 'a.c', 'a.cs', 'a.css', 'a.json', 'a.yml', 'a.toml', 'a.sql', 'a.sh', 'a.zsh', 'docker/Dockerfile', 'CMakeLists.txt'];
  expect(await colored(code)).toEqual(code);
  expect(await colored(['README.md', 'notes.txt', 'Makefile', '.ts', 'src/.py', 'py', 'a.constructor', 'src.rs/file', ''])).toEqual([]);
});

it('colors files that mix languages only when the text above is known', async () => {
  expect(await colored(['a.html', 'a.svelte', 'a.vue', 'a.php', 'a.ts'], false)).toEqual(['a.ts']);
  expect(await colored(['a.html', 'a.svelte', 'a.vue', 'a.php', 'a.ts'], true)).toEqual(['a.html', 'a.svelte', 'a.vue', 'a.php', 'a.ts']);
});

it('reads JSX in plain JavaScript files', async () => {
  expect(await tokens('const a = <Row size={3} />;', 'a.js')).toEqual(
    ['keyword:const', 'type:Row', 'function:size', 'number:3']);
});

it('stops parsing when the reader has moved on', async () => {
  const parser = (await loadParser('a.ts'))!;
  const controller = new AbortController();
  controller.abort();
  await expect(parseSyntax('const a = [1, "b"];\n'.repeat(200_000), parser, controller.signal)).rejects.toThrow();
});

it('colors the same kind of value the same way on both sides of an edit', async () => {
  expect(await tokens('def f(size=100): return None', 'a.py')).toEqual(
    ['keyword:def', 'function:f', 'number:100', 'keyword:return', 'number:None']);
  expect(await tokens('def f(size=250): return None', 'a.py')).toContain('number:250');
});

it('colors fragments cut out of a class or function', async () => {
  const typescript = await tokens('  }\n  const url = "/a"; // note\n  return load(url as User, 42);\n', 'a.ts');
  expect(typescript).toEqual(expect.arrayContaining(
    ['keyword:const', 'string:"/a"', 'comment:// note', 'keyword:return', 'function:load', 'type:User', 'number:42']));
  expect(await tokens('    let mut n: usize = 1;\n    println!("hi");\n}\n', 'a.rs')).toEqual(expect.arrayContaining(
    ['keyword:let', 'keyword:mut', 'type:usize', 'number:1', 'string:"hi"']));
});
