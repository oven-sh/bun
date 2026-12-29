import { file } from "bun";
import { expect, test } from "bun:test";
import path from "path";
import { globAllSources } from "../../../scripts/glob-sources.ts";

const root = path.resolve(import.meta.dir, "..", "..", "..");
const TOKEN = /r(#*)"[^]*?"\1|"(?:[^"\\]|\\[^])*"|'(?:[^'\\]|\\.)'|\/\/.*|\w+|\S/g;

/** The lines of the calls whose template, the last argument but one, has markup that would be printed as it is. */
function linesWithRawTags(source: string): number[] {
  const lines: number[] = [];
  for (const call of source.matchAll(/[oO]utput::err(?:_generic)?\(/g)) {
    const args: string[][] = [[]];
    let depth = 0;
    for (const [token] of source.slice(call.index + call[0].length).matchAll(TOKEN)) {
      if ("([{".includes(token)) depth++;
      if (")]}".includes(token) && depth-- === 0) break;
      if (token === "," && depth === 0) args.push([]);
      else if (!token.startsWith("//")) args.at(-1)!.push(token);
    }
    const template = args.filter(tokens => tokens.length > 0).at(-2) ?? [];
    const isWrapped = (i: number) => template.slice(0, i).join("").endsWith("pretty_str!(stderr,");
    if (template.some((token, i) => /<\/?\w+>|\\[<>]/.test(token) && !isWrapped(i))) {
      lines.push(source.slice(0, call.index).split("\n").length);
    }
  }
  return lines;
}

test("only unwrapped markup in the template itself counts", () => {
  const source = `Output::err_generic("<b>{}<r>", (name,));
    Output::err(get(a, ')'), match it { A => "a", B => "<b>b<r>" }, (),);
    Output::err(err, pretty_str!(stderr, "<b>{}<r>"), (name,));
    Output::err_generic("{:<8}", ("<stdin>",));
    Output::err_generic("at least \\\\>= 1", ());
    Output::err_generic(match it { A => pretty_str!(stderr, "<b>a<r>"), B => "<b>b<r>" }, ());
    Output::err_generic(pretty_str!(stdout, "<b>a<r>"), ());`;
  expect(linesWithRawTags(source)).toEqual([1, 2, 5, 6, 7]);
});

test("a template of Output::err or Output::err_generic with tags is wrapped in pretty_str!(stderr, ..)", async () => {
  const sources = globAllSources().rust.filter(it => it.endsWith(".rs"));
  expect(sources).not.toBeEmpty();
  const offenders: string[] = [];
  for (const source of sources) {
    const lines = linesWithRawTags(await file(source).text());
    offenders.push(...lines.map(line => `${path.relative(root, source)}:${line}`));
  }
  expect(offenders).toEqual([]);
});
