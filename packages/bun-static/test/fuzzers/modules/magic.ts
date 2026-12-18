// Names and texts that mean something to the compiler. They are taken from its source, so a seed gives another program after a change to that.

import { tokenizer } from "acorn";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Random } from "./common";

const SOURCES = join(import.meta.dir, "../../../src");
const FRONT =
  /^(bundle|compile|computed|engine|library|loader|made|origins|postpone|scope|sloppy|snapshot|system|unusual|lower|wording|modules.*|open.(eval|lower)|parts.(front|outline|scan|pure|words|lower|chunks))\.ts$/;
const [strings, patterns] = [new Set<string>(), new Set<string>()];
for (const file of [...new Bun.Glob("**/*.ts").scanSync(SOURCES)].filter(file => FRONT.test(file)).sort()) {
  const code = new Bun.Transpiler({ loader: "ts" }).transformSync(readFileSync(join(SOURCES, file), "utf8"));
  for (const { type, value } of tokenizer(code, { ecmaVersion: "latest", sourceType: "module" }) as Iterable<any>)
    if (type.label === "regexp") patterns.add(value.pattern);
    else if (
      /string|template/.test(type.label) &&
      value?.length > 2 &&
      value.length < 200 &&
      !/^[A-Z]\w+(Expression|Statement|Declaration|Pattern)$/.test(value)
    )
      strings.add(value);
}
const [STRINGS, PATTERNS] = [[...strings], [...patterns]];
function isName(word: string) {
  try {
    return (Function(`"use strict"; async function* f() { let ${word}; }`), word[0] !== "$" && word !== "__proto__");
  } catch {}
}
/** Some names are the compiler's. */
const WORDS = [
  ...new Set(
    [...STRINGS.filter(text => !/^[a-z]+ [a-z]+ /.test(text)), ...PATTERNS]
      .join(" ")
      .replace(/\\./g, " ")
      .match(/[a-zA-Z_][\w$]+/g),
  ),
].filter(
  word =>
    isName(word) &&
    !/^__(build|slot|(module|later|outside|annotations|evalIn|undeclared|dflt|stored|thisModule)$)/.test(word),
);
const GLOBALS =
  "undefined NaN Infinity Object Array Symbol Promise Error TypeError ReferenceError Function Reflect Math JSON String Number RegExp Map globalThis global self window require module exports process console Bun Buffer Worker URL args __dirname __filename require_x init_x exports_x import_x x_default constructor prototype toString valueOf hasOwnProperty name length then";

export const magicNames = (r: Random, most: number) =>
  r.times(1, most, () => (r.chance(0.5) ? r.word(GLOBALS) : r.pick(WORDS)));

/** Text that the pattern mostly matches. */
function sample(r: Random, pattern: string) {
  const pieces = pattern.match(/\(\?(<?[=!]|:|<\w+>)|\[(\\.|[^\]])*\]|\\x..|\\.|([*+?]|\{\d+,?\d*\})\??|[^]/g)!;
  function alternatives(): string {
    const options = [""];
    for (let piece; (piece = pieces.shift()) && piece !== ")";) {
      let text = piece;
      if (piece === "|") (options.push(""), (text = ""));
      else if (piece[0] === "(") text = [alternatives(), ""][+piece.endsWith("!")];
      else if (piece === "^" || piece === "$") text = "\n";
      else if (/^[[\\.]/.test(piece)) {
        let fitting: string[] = [];
        try {
          fitting = [..."ab1 \n\"'`(){}[].,;:/\\*+?|$^=<>!&-_#@A"].filter(c => RegExp(`^${piece}$`).test(c));
        } catch {}
        text = (r.chance(0.7) ? fitting[0] : r.pick(fitting)) ?? "";
      }
      const repeats = /^([*+?]|\{\d)/.test(pieces[0] ?? "") && pieces.shift()!;
      options[options.length - 1] += repeats && /^([*?]|\{0)/.test(repeats) && r.chance(0.4) ? "" : text;
    }
    return r.pick(options);
  }
  return alternatives();
}
const CODE = [
  "\n// main.js\nvar a = 1;\n",
  "\nexport {\n  a\n};\n",
  '\nimport a from "fs";\n',
  '\nimport * as path from "node:path";\n',
  "\nvar require_a = __commonJS((exports, module) => {\n",
  "\n});\n",
  "\n}\nfunction a() {\n",
  "\nvar init_a = __esm(() => {\n",
  '__require("fs")',
  'require("./missing")',
  'import("./missing.js")',
  "import.meta.url",
  "import.meta.require",
  "\nexport default require_a();\n",
  "//# sourceMappingURL=a.map",
  "\n// @bun\n",
  "$& $1 $' $$",
  'new Worker("./missing.js")',
  'new URL("./missing", import.meta.url)',
  "process.env.NODE_ENV",
  "\u2028",
  "\r\n",
  "\0",
  "é😀",
  "\ud800",
  "/*",
  "*/",
  "</script>",
  "<!--",
  "#!/bin/sh",
];
export const magicString = (r: Random) =>
  r
    .times(1, 3, () =>
      r.choose([3, () => sample(r, r.pick(PATTERNS))], [2, () => r.pick(STRINGS)], [1.5, () => r.pick(CODE)]),
    )
    .join(r.pick(["", " ", "\n"]))
    .replaceAll("__slot_", "");
/** An expression for a string. */
export function magicText(r: Random) {
  const text = magicString(r);
  const template = "`" + text.toWellFormed().replace(/[`\\]|\$\{/g, "\\$&") + "`";
  const comment = text.toWellFormed().replaceAll("*/", "* /");
  return r.choose(
    [3, () => JSON.stringify(text)],
    [3, () => template],
    [1, () => template.slice(0, -1) + " $" + "{$count}`"],
    [1, () => `(($s) => $s.raw[0])${template.replace(/[^\n -~]/g, "")}`],
    [1, () => `/x${text.replace(/[^ -~]/g, "").replace(/[\\/[(){*+?]/g, "\\$&")}/.source`],
    [1, () => `(() => { /*${r.pick(["!", "", "* @license"])} ${comment} */ return "x"; })()`],
  );
}
