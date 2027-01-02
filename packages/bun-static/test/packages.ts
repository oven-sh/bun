// Runs unmodified packages of test/node_modules under --check and compares with Bun. None of them is a benchmark.
// bun test/packages.ts <directory> [name...]

import { $ } from "bun";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";

/** Package, what to import from which file, and an expression in which `s` makes a string unknown to the build. */
// prettier-ignore
const CASES: [string, string, string, string][] = [
  ["minimatch@9.0.4", "{ minimatch }", "/dist/esm/index.js", `["a/b/c.ts", "a/.x/c.js", "b.md"].map(p => minimatch(s(p), s("a/**/*.{ts,js}")))`],
  ["qs@6.13.0", "qs", "", `qs.stringify(qs.parse(s("a[b][c]=1&d[]=x%20y&d[]=%C3%A9")))`],
  ["long@5.2.3", "Long", "/index.js", `Long.fromString(s("123456789012345678")).mul(7).div(3).toString(16)`],
  ["jssha@3.3.1", "SHA", "/dist/sha.mjs", `new SHA("SHA-512", "TEXT").update(s("abc")).getHash("HEX")`],
  ["punycode@2.3.1", "p", "", `p.toUnicode(p.toASCII(s("mañana.例え.com")))`],
  ["estraverse@5.3.0", "e", "", `(o => (e.traverse(JSON.parse(s('{"type":"Program","body":[{"type":"EmptyStatement"}]}')), { enter: n => void o.push(n.type) }), o))([])`],
  ["prismjs@1.30.0", "P", "", `P.highlight(s("const a = f(1, 'x'); // b"), P.languages.javascript, "javascript")`],
  ["color-convert@2.0.1", "c", "", `[c.keyword.hsl(s("teal")), c.hex.lab(s("12ab9f"))]`],
  ["fast-deep-equal@3.1.3", "eq", "", `eq(JSON.parse(s('{"a":[1,{"b":2}]}')), { a: [1, { b: 2 }] })`],
  ["lru-cache@4.1.5", "LRU", "", `(c => (["a", "b", "c"].forEach(k => c.set(s(k), k)), c.keys()))(new LRU(2))`],
  ["quick-lru@5.1.1", "LRU", "", `(c => (["a", "b", "c"].forEach(k => c.set(s(k), k)), [...c]))(new LRU({ maxSize: 2 }))`],
  ["pretty-format@29.7.0", "{ format }", "", `format({ a: [s("x"), 1.5, null], m: new Map([[1, 2]]) })`],
  ["path-to-regexp@8.2.0", "{ match }", "", `match(s("/users/:id/*rest"))(s("/users/7/a/b"))`],
  ["rrweb-cssom@0.8.0", "css", "", `css.parse(s("a { color: red } @media x { b { top: 0 } }")).toString()`],
  ["tldts@6.1.68", "{ parse }", "", `parse(s("https://www.example.co.uk/a"))`],
  ["sprintf-js@1.1.3", "{ sprintf }", "", `sprintf(s("%05d %s %.2f %e"), 42, "x", 1.005, 1234.5)`],
  ["ignore@5.3.1", "ignore", "", `ignore().add(s("*.log\\n!a.log\\nbuild/")).filter(["a.log", "b.log", "build/x", "c"])`],
  ["braces@3.0.3", "braces", "", `braces.expand(s("a{b,c{1..3}}d"))`],
  ["minimist@1.2.8", "minimist", "", `minimist(s("-x 3 --no-y --a.b=c z").split(" "))`],
  ["devalue@5.1.1", "{ stringify, parse }", "/index.js", `parse(stringify({ a: [s("x"), 2], b: { c: null } }))`],
  ["wrap-ansi@7.0.0", "wrap", "", `wrap(s("The quick \\x1b[31mbrown fox\\x1b[39m jumped over"), 12)`],
  ["hast-util-to-html@9.0.5", "{ toHtml }", "/index.js", `toHtml({ type: "element", tagName: s("a"), properties: { className: ["x"], href: s("a&b") }, children: [{ type: "text", value: s("<") }] })`],
  ["parse-latin@7.0.0", "{ ParseLatin }", "/index.js", `new ParseLatin().parse(s("A cat, e.g. mine. It's here!"))`],
  ["js-tokens@10.0.0", "tokens", "/index.js", `[...tokens(s("let é = a / 2 + /x/g; // c"))]`],
  ["denque@2.1.0", "Denque", "", `(d => (d.push(s("a")), d.unshift(2), d.splice(1, 1, 7), d.toArray()))(new Denque([1, 2, 3]))`],
  ["eventemitter3@5.0.1", "E", "/index.js", `((e, o) => (e.once(s("a"), x => o.push(x)), e.emit("a", 1), e.emit("a", 2), o))(new E(), [])`],
  ["object-inspect@1.13.1", "inspect", "", `inspect({ a: [s("x"), 1], r: /a/g })`],
  ["jsonschema@1.4.1", "{ validate }", "", `validate(s("x"), { type: "number" }).valid`],
  ["xmlbuilder@11.0.1", "x", "", `x.create(s("root")).ele("a", { b: 1 }, "t&").end({ pretty: true })`],
  ["postcss@8.5.3", "parse", "/lib/parse.js", `parse(s("a { color: red; /* x */ }"), { from: undefined }).toString()`],
  ["@jridgewell/trace-mapping@0.3.31", "{ TraceMap, originalPositionFor }", "", `originalPositionFor(new TraceMap({ version: 3, sources: ["a.js"], names: [], mappings: s("AAAA,IAAI;AACA") }), { line: 1, column: 5 })`],
  ["table@6.8.2", "{ table }", "", `table([[s("a"), "bb"], ["1", s("22")]])`],
  ["github-slugger@2.0.0", "Slugger", "/index.js", `(g => [g.slug(s("Héllo Wörld")), g.slug(s("HÉllo Wörld"))])(new Slugger())`],
  ["oniguruma-parser@0.5.4", "{ toOnigurumaAst }", "/dist/index.js", `toOnigurumaAst(s("a(?<n>b|[c-e]+)"))`],
  ["omggif@1.0.10", "{ GifWriter, GifReader }", "", `(b => { const w = new GifWriter(b, 2, 2, { palette: [1, 2] }); w.addFrame(0, 0, 2, 2, [0, 1, 1, s("").length]); return new GifReader(b.subarray(0, w.end())).frameInfo(0); })(new Uint8Array(99))`],
  ["fast-copy@3.0.2", "copy", "/dist/esm/index.mjs", `copy({ a: [s("x"), { b: 1 }] })`],
  ["chalk@4.1.2", "chalk", "", `new chalk.Instance({ level: 1 }).red.bold(s("x"))`],
  ["ret@0.5.0", "ret", "", `ret(s("a(b|[c-e]){2,}"))`],
  ["cookie@1.1.1", "{ parse, serialize }", "", `[parse(s("a=1; b=x%20y")), serialize("a", s("é"), { maxAge: 5 })]`],
  ["mdast-util-to-markdown@2.1.2", "{ toMarkdown }", "/index.js", `toMarkdown({ type: "root", children: [{ type: "heading", depth: 2, children: [{ type: "text", value: s("a*b") }] }] })`],
];

const [directory, ...names] = process.argv.slice(2);
const pending = CASES.filter(([spec]) => !names.length || names.some(name => spec.startsWith(name))).values();
const outcomes: string[] = [];
await Promise.all(
  Array.from({ length: availableParallelism() }, async () => {
    for (const [spec, binding, file, expression] of pending) {
      const name = spec.slice(0, spec.lastIndexOf("@"));
      const path = join(
        import.meta.dir,
        "../../../test/node_modules/.bun",
        spec.replace("/", "+"),
        "node_modules",
        name,
      );
      const exe = resolve(directory, name.replace("/", "-"));
      await Bun.write(
        `${exe}.js`,
        `import ${binding} from ${JSON.stringify(path + file)};
        const zero = process.argv.length - 2, s = text => text.slice(zero);
        console.log(JSON.stringify(${expression}));`,
      );
      const expected = await $`${process.execPath} ${exe}.js`.env({}).text();
      const build =
        await $`timeout 300 ${process.execPath} ${import.meta.dir}/../cli.ts ${exe}.js -o ${exe} --image --check --allow-traps --assume-env`
          .nothrow()
          .quiet();
      const actual = build.exitCode ? build : await $`${exe}`.env({}).nothrow().quiet();
      const errors = `${build === actual ? "" : build.stderr}${actual.stderr}`.trim();
      const outcome =
        !actual.exitCode && actual.text() === expected ? "same" : /unsupported/.test(errors) ? "unsupported" : "WRONG";
      outcomes.push(outcome);
      if (outcome !== "same")
        console.log(name, outcome, actual.exitCode, errors.slice(-400), actual.text().slice(0, 200).trim());
    }
  }),
);
for (const [outcome, list] of Map.groupBy(outcomes, o => o)) console.log(list.length, outcome);
if (outcomes.includes("WRONG")) process.exitCode = 1;
