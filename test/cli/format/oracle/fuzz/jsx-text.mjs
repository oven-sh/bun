// JSX text with the characters that only some JSX transforms take for whitespace (U+00A0, U+3000, U+200B and so on):
// formats random children with `bun fmt`, and compares what Bun, esbuild, TypeScript and Babel make of the element
// before and after. Runs of spaces and tabs count as one space.
//
//   bun jsx-text.mjs --bun=<bun> --modules=<dir> [--seed=1] [--count=700] [--show=5] [--flags="--flavor=oxfmt"]
//
// - `--modules`: a directory with node_modules/esbuild, typescript, @babel/core and @babel/plugin-transform-react-jsx.
//
// It reports, for each transform, how many elements have other children after formatting, how many files `bun fmt`
// changes again the second time ("unstable"), and how many `--debug-check` refuses. Prettier itself is unstable where
// `{" "}` follows a child that only just fits: `aaaaaaaaaaaaaa<i>{abc}</i> {a + b}` at width 20.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const named = Object.fromEntries(process.argv.slice(2).map(it => it.replace(/^--/, "").split(/=(.*)/s)));
const require = createRequire(join(resolve(named.modules), "noop.js"));
const [babel, esbuild, ts] = [require("@babel/core"), require("esbuild"), require("typescript")];
const jsxPlugin = require.resolve("@babel/plugin-transform-react-jsx");
const [bun, count, shown] = [resolve(named.bun), Number(named.count ?? 700), Number(named.show ?? 5)];
const flags = named.flags?.split(" ") ?? [];

let seed = Number(named.seed ?? 1);
const random = n => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
const pick = list => list[random(list.length)];

const edges = [
  "\u3000",
  "\u00a0",
  "\u2003",
  "\v",
  "\f",
  "\ufeff",
  "\u200b",
  "\u0085",
  "\u2028",
  "\u2029",
  "\u3000\u3000",
];
const words = ["a", "bb", "ccc", "word", "longerword", "\u65e5\u672c", "x.", ","];
const spaces = [" ", " ", "  ", "\t", "\n", "\n  ", " \n ", "\n\n  ", " "];
const nodes = ["{a}", "{b}", '{" "}', "<b>x</b>", "<br />", "{a + b}", "<i>{a}</i>"];
const tags = [
  ["<p>", "</p>"],
  ["<p>", "</p>"],
  ["<p>", "</p>"],
  ["<>", "</>"],
  ["<fbt>", "</fbt>"],
  ['<div className="some long attribute value">', "</div>"],
];
// What follows the closing tag on its line decides whether the last child fits.
const places = [
  e => `x = ${e};\n`,
  e => `x = ${e};\n`,
  e => `render(${e});\n`,
  e => `x = [${e}, 1];\n`,
  e => `x = <div>${e}\u3000</div>;\n`,
  e => `function f() {\n  return ${e};\n}\n`,
  e => `x = <div>\u00a0${e}</div>;\n`,
];

function children() {
  let out = "";
  for (let i = 1 + random(9); i > 0; i--) {
    const kind = random(10);
    out += pick(kind < 3 ? words : kind < 6 ? edges : kind < 8 ? spaces : nodes);
  }
  return out;
}
const cases = Array.from({ length: count }, (_, i) => {
  const [open, close] = pick(tags);
  return places[i % places.length](`${open}${children()}${close}`);
});

let outermost;
const h = (tag, _props, ...children) => {
  const merged = [];
  for (const child of children.flat(Infinity)) {
    if (typeof child === "string" && typeof merged.at(-1) === "string") merged[merged.length - 1] += child;
    else merged.push(child);
  }
  const collapsed = merged.map(child => (typeof child === "string" ? child.replace(/[ \t]+/g, " ") : child));
  return (outermost = { tag: typeof tag === "string" ? tag : "F", children: collapsed });
};
function evaluate(js) {
  outermost = undefined;
  const run = new Function("h", "F", "a", "b", "render", `var x; ${js}; if (typeof f === "function") f();`);
  run(h, "F", { a: 1 }, { b: 2 }, () => {});
  return JSON.stringify(outermost);
}
const bunTranspiler = new Bun.Transpiler({
  loader: "tsx",
  tsconfig: { compilerOptions: { jsx: "react", jsxFactory: "h", jsxFragmentFactory: "F" } },
});
const transforms = {
  bun: code => bunTranspiler.transformSync(code),
  esbuild: code => esbuild.transformSync(code, { loader: "tsx", jsxFactory: "h", jsxFragment: "F" }).code,
  typescript: code =>
    ts.transpileModule(code, {
      compilerOptions: {
        jsx: ts.JsxEmit.React,
        jsxFactory: "h",
        jsxFragmentFactory: "F",
        target: ts.ScriptTarget.ESNext,
      },
    }).outputText,
  babel: code =>
    babel.transformSync(code, {
      babelrc: false,
      configFile: false,
      plugins: [[jsxPlugin, { runtime: "classic", pragma: "h", pragmaFrag: "F" }]],
    }).code,
};

const escaped = text =>
  JSON.stringify(text).replace(/[^\x20-\x7e]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
const directory = mkdtempSync(join(tmpdir(), "jsx-text-"));
const env = { ...process.env, BUN_DEBUG_QUIET_LOGS: "1" };
const fmt = (...args) => spawnSync(bun, ["fmt", ...args, ...flags, "."], { cwd: directory, env });
const read = () => cases.map((_, i) => readFileSync(join(directory, `${i}.tsx`), "utf8"));
const counts = {};
let left = shown;
for (const width of [80, 40, 20]) {
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  cases.forEach((text, i) => writeFileSync(join(directory, `${i}.tsx`), text));
  const check = fmt("--debug-check", `--print-width=${width}`);
  const refused = new Set((check.stderr.toString().match(/at (\d+)\.tsx/g) ?? []).map(it => Number(it.slice(3, -4))));
  fmt(`--print-width=${width}`);
  const first = read();
  fmt(`--print-width=${width}`);
  const second = read();
  cases.forEach((input, i) => {
    const problems = [];
    for (const [name, transform] of Object.entries(transforms)) {
      let before;
      try {
        before = evaluate(transform(input));
      } catch {
        counts[`${name} rejects the input`] = (counts[`${name} rejects the input`] ?? 0) + 1;
        continue;
      }
      let after;
      try {
        after = evaluate(transform(first[i]));
      } catch (error) {
        after = `error: ${error.message}`;
      }
      if (before !== after) problems.push(name);
    }
    if (first[i] !== second[i]) problems.push("unstable");
    if (refused.has(i)) problems.push("debug-check");
    for (const problem of problems) counts[problem] = (counts[problem] ?? 0) + 1;
    if (problems.length > 0 && left-- > 0) {
      const again = first[i] === second[i] ? "" : `\n  again:  ${escaped(second[i])}`;
      console.log(
        `width ${width}: ${problems.join(", ")}\n  input:  ${escaped(input)}\n  output: ${escaped(first[i])}${again}`,
      );
    }
  });
}
rmSync(directory, { recursive: true, force: true });
console.log(`seed ${named.seed ?? 1}: ${count} elements at 3 widths`, JSON.stringify(counts));
