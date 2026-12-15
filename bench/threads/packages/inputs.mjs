// bun inputs.mjs path/to/vscode
import { parse } from "acorn";
import { load } from "js-yaml";
import MarkdownIt from "markdown-it";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import Papa from "papaparse";
import postcss from "postcss";
import { writeInputs } from "../versus-go/lib/inputs.mjs";

const corpus = resolve(process.argv[2]);
const out = `${import.meta.dirname}/.cache/in`;
const md = new MarkdownIt();
const paths = (cwd, glob) => [...new Bun.Glob(glob).scanSync({ cwd, absolute: true, dot: true })].sort(),
  read = p => readFileSync(p, "utf8");
const pick = (cwd, glob, ok = () => true) => {
  const l = paths(cwd, glob)
    .map(read)
    .filter(t => {
      try {
        return t.length > 2000 && t.length < 40000 && ok(t);
      } catch {}
    });
  if (l.length < 20) throw new Error(`Only ${l.length} usable files match ${glob} in ${cwd}`);
  return l.filter((_, i) => i % Math.ceil(l.length / 150) === 0);
};
const js = pick(resolve(import.meta.dirname, "../../../test/js/node/test/parallel"), "**/*.js", t =>
    JSON.stringify(parse(t, { ecmaVersion: "latest" })),
  ),
  docs = pick(corpus, "**/*.md"),
  files = paths(corpus, "src/**/*.ts");
const rows = files.map((p, id) => {
  const t = read(p);
  return {
    id,
    path: p.slice(corpus.length),
    bytes: t.length,
    lines: t.split("\n").length,
    test: p.includes("test"),
    sample: `> ${t.slice(400, 440)}`,
  };
});
const words = files.slice(0, 2000).flatMap(
    p =>
      read(p)
        .slice(400)
        .match(/[a-z]{6,}/gi) ?? [],
  ),
  range = (length, f) => Array.from({ length }, (_, i) => f(i));
const terms = [
  "\\frac{a_N+b}{c^2}",
  "\\sum_{i=1}^{N} x_i^2",
  "\\sqrt{N+\\alpha}",
  "\\int_0^{N} e^{-t}\\,dt",
  "\\begin{pmatrix}N&b\\\\c&d\\end{pmatrix}",
  "\\left(\\sin N\\theta\\right)",
  "\\mathbb{R}^{N}",
];
const all = {
  acorn: js,
  astring: js,
  markdown: docs,
  parse5: docs.map(d => md.render(d)),
  postcss: pick(corpus, "src/**/*.css", t => postcss.parse(t)),
  yaml: pick(corpus, "**/*.{yml,yaml}", t => Bun.deepEquals(load(t), JSON.parse(JSON.stringify(load(t))))),
  papaparse: range(32, i => Papa.unparse(rows.slice(i * 250, i * 250 + 250))),
  katex: range(150, i => range(2 + (i % 4), k => terms[(i + 3 * k) % 7].replace("N", i)).join("+")),
  paths: files.slice(0, 2000),
  minisearch: range(5000, i => `${words[(i * 7919) % words.length]} ${words[(i * 104729) % words.length]}`),
  graphology: range(50000, i => (i * 7919) % 100000),
  rbush: range(50000, i => (i * 611953) % 1e6),
  flatbush: range(50000, i => (i * 611953) % 1e6),
};

rmSync(out, { recursive: true, force: true });
mkdirSync(resolve(out, ".."), { recursive: true });
writeInputs(corpus, out);
for (const [name, list] of Object.entries(all)) writeFileSync(`${out}/${name}.json`, JSON.stringify(list));
