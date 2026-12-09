// Unmodified npm packages out of test/node_modules, each with a driver whose input is read at run time.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Workload } from "./workloads";

const lines = (count: number, line: (n: number) => string) =>
  Array.from({ length: count }, (_, n) => line(n)).join("\n");
const WORDS = "alpha beta gamma delta parser heap string value owner borrow region count stack table index".split(" ");
const word = (n: number) => WORDS[(Math.imul(n + 1, 2654435761) >>> 8) % WORDS.length];
const sentence = (n: number) => Array.from({ length: 5 + (n % 7) }, (_, k) => word(n * 13 + k)).join(" ");

// prettier-ignore
const INPUTS = {
  prose: () => lines(1500, sentence),
  js: () => readFileSync(join(import.meta.dir, "../node_modules/acorn/dist/acorn.mjs"), "utf8"),
  yaml: () => lines(400, n => `item${n}:\n  name: "${word(n)} ${n}"\n  size: ${n * 7}\n  on: ${n % 2 === 0}\n  tags: [${word(n + 1)}, ${word(n + 2)}]\n  steps:\n    - run: ${sentence(n)}\n    - weight: ${n}.5`),
  markup: () => `<div>${lines(800, n => `<section id="s${n}" class="${word(n)}"><h2>${word(n + 1)} &amp; ${n}</h2><p>${sentence(n)} <a href="/p/${n}">more</a></p></section>`)}</div>`,
  css: () => lines(800, n => `/* ${word(n)} */ @media (min-width: ${n}px) { .${word(n)} > a:hover, #n${n} { color: #${100 + n}; margin: ${n % 9}px 0.5em; content: "${word(n + 1)}" } }`),
  markdown: () => lines(100, n => `## ${word(n)} ${n}\n\n${sentence(n)} *${word(n + 1)}* and \`code\` [link](/p/${n}).\n\n- ${sentence(n + 1)}\n- **${word(n)}**\n\n> ${sentence(n + 2)}\n`),
  graphql: () => lines(300, n => `query Q${n}($id: ID!, $n: Int = ${n}) { ${word(n)}(id: $id) { id ...F edges(first: $n, by: "${word(n + 1)}") { node { ${sentence(n)} } } } }`),
  json: () => `[${lines(1000, n => (n ? "," : "") + JSON.stringify({ id: n, name: `${word(n)} ${n}`, team: word(n + 3), score: (n * 37) % 101, tags: [word(n + 1), word(n + 2)] }))}]`,
  versions: () => lines(1000, n => `${n % 7}.${(n * 5) % 23}.${n % 11}${n % 5 ? "" : `-${word(n)}.${n % 3}`}`),
  paths: () => lines(2000, n => `${word(n)}/${word(n + 1)}/${n}/${word(n + 2)}.${["ts", "js", "md"][n % 3]}`),
  numbers: () => lines(500, n => `${(Math.imul(n + 1, 2654435761) >>> 4) + 1}`),
};

const BYTES =
  "const bytes = new Uint8Array(text.length); for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);";

/** Package, iterations, input, imports (`~` is the package), and a function body from `text` to a string. */
// prettier-ignore
const PACKAGES: [string, number, keyof typeof INPUTS, string, string][] = [
  ["js-yaml@4.1.0", 100, "yaml", `import { load, dump } from "~/dist/js-yaml.mjs"`, `return dump(load(text));`],
  ["yaml@1.10.2", 30, "yaml", `import YAML from "~"`, `return YAML.stringify(YAML.parse(text));`],
  ["parse5@7.2.1", 100, "markup", `import { parse, serialize } from "~/dist/index.js"`, `return serialize(parse(text));`],
  ["graphql@16.8.2", 60, "graphql", `import { parse, print } from "~/language/index.mjs"`, `return print(parse(text));`],
  ["@babel/parser@7.29.7", 50, "js", `import { parse } from "~"`, `return parse(text, { sourceType: "module" }).program.body.map(n => n.type + n.end).join();`],
  ["micromark@4.0.2", 30, "markdown", `import { micromark } from "~/index.js"`, `return micromark(text);`],
  ["@adobe/css-tools@4.4.1", 80, "css", `import { parse, stringify } from "~/dist/index.mjs"`, `return stringify(parse(text));`],
  ["@csstools/css-tokenizer@3.0.3", 200, "css", `import { tokenize } from "~/dist/index.mjs"`, `return tokenize({ css: text }).map(t => t[0] + t[1]).join("");`],
  ["diff@5.2.0", 90, "prose", `import { createPatch } from "~/lib/index.mjs"`, `return createPatch("a", text, text.split("\\n").map((l, i) => (i % 9 ? l : l + "!")).join("\\n"));`],
  ["semver@7.7.4", 100, "versions", `import semver from "~"`, `return semver.sort(text.split("\\n")).filter(v => semver.satisfies(v, "^1.2.0 || >=4.5 <6")).join();`],
  ["picomatch@4.0.4", 400, "paths", `import picomatch from "~/posix.js"`, `const paths = text.split("\\n"); return paths.slice(0, 20).map(p => { const is = picomatch(p.split("/")[0] + "/**/*.{ts,js}"); return paths.filter(q => is(q)).length; }).join();`],
  ["immutable@4.3.7", 60, "prose", `import { Map as IMap, List } from "~/dist/immutable.es.js"`, `let m = IMap(), l = List(); text.split(" ").forEach((w, i) => { m = m.set(w + (i % 300), i); l = l.push(w); }); return m.size + " " + m.reduce((a, b) => a + b, 0) + l.filter(w => w.length > 5).join();`],
  ["lodash@4.17.21", 700, "json", `import groupBy from "~/groupBy.js"; import sortBy from "~/sortBy.js"; import cloneDeep from "~/cloneDeep.js"`, `return JSON.stringify(groupBy(sortBy(cloneDeep(JSON.parse(text)), "score"), "team"));`],
  ["decimal.js@10.4.3", 200, "numbers", `import Decimal from "~/decimal.mjs"`, `return text.split("\\n").map(n => new Decimal(n).div(7).sqrt().times(n).toFixed(6)).join();`],
  ["jsbn@1.1.0", 60, "numbers", `import { BigInteger } from "~"`, `const d = text.split("\\n").join(""), n = i => new BigInteger(d.slice(i, i + 300) + "1", 10); return n(0).modPow(n(300), n(600)).toString(16);`],
  ["pako@1.0.11", 90, "js", `import pako from "~"`, `${BYTES} const packed = pako.deflate(bytes), back = pako.inflate(packed); return packed.length + " " + back.length + " " + packed[999] + " " + back[99999];`],
  ["lz-string@1.5.0", 100, "prose", `import LZ from "~"`, `const packed = LZ.compressToBase64(text); return packed + LZ.decompressFromBase64(packed);`],
  ["js-sha3@0.8.0", 700, "prose", `import sha3 from "~"`, `return sha3.sha3_256(text);`],
  ["@noble/hashes@1.8.0", 2000, "prose", `import { sha256 } from "~/esm/sha2.js"`, `${BYTES} return sha256(bytes).join();`],
  ["source-map-js@1.2.1", 100, "prose", `import { SourceMapGenerator } from "~/lib/source-map-generator.js"`, `const g = new SourceMapGenerator({ file: "out.js" }); text.split("\\n").forEach((l, i) => l.split(" ").forEach((name, k) => g.addMapping({ generated: { line: i + 1, column: k * 4 }, original: { line: i + 2, column: k * 7 }, source: "in.js", name }))); return g.toString();`],
  ["magic-string@0.30.21", 300, "prose", `import MagicString from "~/dist/magic-string.es.mjs"`, `const s = new MagicString(text); for (let i = 0; (i = text.indexOf("heap", i)) >= 0; i += 4) s.overwrite(i, i + 4, "arena").appendLeft(i, "<"); return s.toString() + s.generateDecodedMap({ hires: true }).mappings.length;`],
  ["fast-xml-parser@4.4.1", 100, "markup", `import { XMLParser } from "~"`, `return JSON.stringify(new XMLParser({ ignoreAttributes: false }).parse(text));`],
  ["saxes@6.0.0", 400, "markup", `import { SaxesParser } from "~"`, `const out = [], p = new SaxesParser(); p.on("opentag", t => out.push(t.name, t.attributes.id)); p.on("text", t => out.push(t)); p.write(text).close(); return out.join();`],
  ["zod@3.24.2", 900, "json", `import { z } from "~/lib/index.mjs"; const User = z.object({ id: z.number().int(), name: z.string().min(1), team: z.string(), score: z.number().max(95), tags: z.array(z.string()) })`, `return JSON.parse(text).map(u => { const r = User.safeParse(u); return r.success ? r.data.name : r.error.issues[0].message; }).join();`],
  ["three@0.174.0", 600, "numbers", `import { Vector3 } from "~/src/math/Vector3.js"; import { CatmullRomCurve3 } from "~/src/extras/curves/CatmullRomCurve3.js"`, `const c = new CatmullRomCurve3(text.split("\\n").map(n => new Vector3(n % 97, n % 89, n % 83))); return c.getLength().toFixed(2) + c.computeFrenetFrames(3000, false).tangents[1500].x.toFixed(3);`],
  ["tinycolor2@1.6.0", 500, "numbers", `import tinycolor from "~/esm/tinycolor.js"`, `return text.split("\\n").map(n => tinycolor("#" + n.padEnd(6, "0").slice(0, 6)).lighten(10).spin(30).toHslString()).join();`],
  ["uri-js@4.4.1", 90, "paths", `import URI from "~"`, `return text.split("\\n").map(p => URI.resolve("http://Example.com:80/a/b/c", "../" + p + "?q=%7e#top")).join();`],
  ["entities@4.5.0", 90, "markup", `import { encodeHTML, decodeHTML } from "~/lib/esm/index.js"`, `const encoded = encodeHTML(text); return encoded + decodeHTML(encoded);`],
  ["highlight.js@10.7.3", 8, "js", `import hljs from "~/lib/core.js"; import js from "~/lib/languages/javascript.js"; hljs.registerLanguage("js", js)`, `return hljs.highlight(text, { language: "js" }).value;`],
  ["rxjs@7.8.1", 700, "prose", `import { from, mergeMap, filter, map, scan } from "~/dist/esm/index.js"`, `const out = []; from(text.split("\\n")).pipe(mergeMap(l => from(l.split(" "))), filter(w => w.length > 4), map(w => w.length), scan((a, b) => a + b, 0)).subscribe(n => out.push(n)); return out.join();`],
  ["ipaddr.js@2.2.0", 800, "numbers", `import ipaddr from "~"`, `return text.split("\\n").map(n => { const a = ipaddr.parse(n % 2 ? [n % 251, n % 241, n % 239, 1].join(".") : "2001:db8::" + (n % 9999)); return a.toString() + a.range(); }).join();`],
  ["markdown-table@3.0.4", 400, "prose", `import { markdownTable } from "~/index.js"`, `return markdownTable(text.split("\\n").map(l => l.split(" ")), { align: ["l", "c", "r"] });`],
];

// The hash of its name decides which half a package is in.
const byHash = PACKAGES.toSorted((a, b) => Bun.hash.crc32(a[0]) - Bun.hash.crc32(b[0]));

export const packages: Workload[] = byHash.map(([spec, iterations, input, imports, body], n) => {
  const name = spec.slice(0, spec.lastIndexOf("@"));
  const path = join(import.meta.dir, "../../../test/node_modules/.bun", spec.replace("/", "+"), "node_modules", name);
  return {
    name: name.replace("@", "").replace("/", "-"),
    group: n % 2 ? "npm-b" : "npm-a",
    extension: "js",
    allowTraps: true,
    args: [`${iterations}`],
    input: INPUTS[input],
    source: () => `import { readFileSync } from "node:fs";
      ${imports.replaceAll("~", path)};
      function work(text) { ${body} }
      function driver(iterations, text) {
        let out = "", length = 0, hash = 0;
        for (let i = 0; i < iterations; i++) length += (out = String(work(text))).length;
        for (let i = 0; i < out.length; i++) hash = (Math.imul(hash, 31) + out.charCodeAt(i)) | 0;
        console.log(length, hash);
      }
      driver(Number(process.argv[2]), readFileSync(process.argv[3], "utf8"));`,
  };
});
