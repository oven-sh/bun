// Code from strings. One executable evaluates the texts of a file, some of which have had their tokens changed.

import { tokenizer } from "acorn";
import type { Random, Subject } from "./common";
import { featuresOf, helpers, isValidBody, until, Writer } from "./scopes";

const HELPERS = helpers({
  names: true,
  magicText: true,
  arguments: true,
  generators: true,
  using: true,
  with: true,
  eval: true,
});
const SHARED = HELPERS.match(/(?<=^(function|class) )\S+?\b(?=[( ])/gm)!.join(", ");
const DRIVER = `${HELPERS}
Object.assign(globalThis, { ${SHARED} });
const $ways = {
  F: $text => new Function("a", "b = 2", "c", "f", $text).call({}, 1, undefined, 3, $L),
  P: $text => new Function("a, b, c, f, g", $text).call(5, 1, 2, 3, $L, $L),
  I: $text => (0, eval)("let a = 1, b = 2, c = 3, f = $L, g = $L;" + $text),
  D: function ($text) { var a = 1, f = $L, g = $L; let b = 2; const c = 3; try { return eval($text); } finally { $L(a), $L(b), $L(f); } },
  V: function ($text) { var a = 1, b = 2, c = 3, f = $L, g = $L; try { return eval($text); } finally { $L(a), $L(b), $L(f); } },
  O: function ($text) { var a = 1, b = 2, c = 3, f = $L, g = $L; try { return (function () { try { return eval($text); } finally { $L(a), $L(b), $L(f); } })(); } finally { $L(a), $L(b), $L(f); } },
  N: function ($text) { var a = 1, c = 3, f = $L, g = $L; let b = 0; for (let b of [2]) try { return eval($text), eval($text); } finally { $L(a), $L(b), $L(f), $L(typeof C), $L(typeof v1); } },
  W: function ($text) { var a = 1, b = 2, c = 3, f = $L, g = $L; with ({ __proto__: null, $other: 0 }) try { return eval($text); } finally { $L(a), $L(b), $L(f); } },
  S: function ($text) { "use strict"; var a = 1, f = $L, g = $L; let b = 2, c = 3; try { return eval($text); } finally { $L(a), $L(b), $L(f); } },
};
process.on("unhandledRejection", () => {});
const $texts = JSON.parse(require("fs").readFileSync(process.env.TEXTS ?? "texts.json", "utf8"));
for (let $n = +process.env.FROM || 0; $n < $texts.length; $n++) {
  $log = ""; $count = $turns = 0; $kept = [];
  const [$way, $text] = $texts[$n];
  const $fresh = ($text.match(/[a-zA-Z_][\\w$]*/g) ?? []).filter($name => /^(.|[lv]\\d+|undeclared.|of|let|get|set|async|await|yield|static|arguments)$/.test($name));
  try { $L($ways[$way]($text)); } catch ($e) { $E($e); }
  $later();
  for (const $name of $fresh) delete globalThis[$name];
  console.log("#" + $n, JSON.stringify($log));
}
`;
const TOKENS = (
  "( ) [ ] { } , ; : ? ?. . ... => = == += ++ -- + - * ** / % ! ~ && || ?? < > in of instanceof typeof void delete new this null true let var const function return throw break continue " +
  "if else case default try catch finally get set async await yield static arguments undefined NaN debugger a b c f p 0 1. .5 01 08 0b1 0o7 0xF 1e3 1n 1_0 'x' '\\x41' '\\u{41}' '\\0' '\\1' `x` `$" +
  "{a}` /x/g /[/]/ /(/ /x/gg /**/ \\u0061 #x l0: --> <!--"
)
  .split(" ")
  .concat("\n", "\n", "\n", "//\n", "/*\n*/", "\u2028", "\r\n", '"use strict";');

function mutate(r: Random, text: string) {
  const tokens = Array.from(tokenizer(text, { ecmaVersion: "latest" }), t => text.slice(t.start, t.end));
  r.times(1, 3, () => {
    const at = r.below(tokens.length);
    r.choose<unknown>(
      [2, () => tokens.splice(at, 1)],
      [3, () => tokens.splice(at, 0, r.pick(TOKENS))],
      [3, () => (tokens[at] = r.pick(TOKENS))],
      [2, () => tokens.forEach((token, n) => token === ";" && r.chance(0.5) && (tokens[n] = "\n"))],
      [
        4,
        () => {
          const from = tokens.findIndex((token, n) => n >= at && token === "(" && !/[\w$]$/.test(tokens[n - 1]));
          let depth = 0;
          const to = tokens.findIndex((token, n) => n >= from && !(depth += +(token === "(") - +(token === ")")));
          if (from >= 0 && to > from) tokens[from] = tokens[to] = "";
        },
      ],
    );
  });
  return tokens.reduce(
    (all, token) => all + ((/[\w$.]$/.test(all) && /^[\w$\\]/.test(token)) || r.chance(0.5) ? " " : "") + token,
    "",
  );
}
/** No loop without its test, no change to a helper, and no function's text. */
const isHarmless = (text: string) =>
  !/\$[A-Z](?!\s*[(,){;])|(var|let|const|function|class)\s+\$[A-Z]/.test(text) &&
  (text.match(/\bwhile\b|\bfor\b(?![^;]*\b(of|in)\b)/g)?.length ?? 0) <=
    (text.match(/[(;,] ?\$T ?\( ?\) ?[;)]/g)?.length ?? 0);

export function texts(r: Random): Subject {
  function make() {
    const has = {
      ...featuresOf(r),
      async: false,
      magicText: false,
      magicNames: false,
      contextualNames: false,
      numberedNames: false,
    };
    // The engine gets those.
    if (r.chance(0.9))
      has.classes = has.generators = has.accessors = has.with = has.eval = has.using = has.derived = has.target = false;
    const [way, writer] = [r.word("F P P I D V S O N W"), new Writer(r, has)];
    // See "Known bugs" in README.md.
    if ("DVONW".includes(way)) has.blockFunctions = false;
    if ("DVSONW".includes(way)) has.this = false;
    const isFunction = "FP".includes(way);
    const at = { ...writer.start(r.below(4)), returns: isFunction, hasArguments: way !== "I", hasThis: true };
    if (r.chance(0.08)) return { [way]: r.times(1, 6, () => r.pick(TOKENS)).join(" ") };
    const text =
      (has.sloppy ? "" : '"use strict"; ') +
      until(
        () => (r.chance(0.2) ? writer.whole() : writer.statements({ ...at, own: new Set(), lexical: [] })),
        text => text.length < 3000 && (r.chance(0.3) || isValidBody(text, has.sloppy)),
      );
    try {
      return { [way]: text.length < 500 && r.chance(0.6) ? mutate(r, text) : text };
    } catch {
      return { [way]: text };
    }
  }
  const isValid = (files: object) =>
    isHarmless(Object.values(files)[0]) &&
    !/^O,[^]*\b(delete|eval)\b|^S,[^]*\bNaN\b|^N,[^]*\barguments\b|^[DVSONW],[^]*\bcallee\b|\bconstructor\b[^]*\bsuper\s*[.[]/.test(
      `${Object.entries(files)}`,
    );
  return {
    cases: r.times(500, 500, () => until(make, isValid)),
    isValid,
    input: "texts.json",
    modes: ["open", "parts", "sealed"],
    join: cases => ({ "main.cjs": DRIVER, "texts.json": JSON.stringify(cases.flatMap(Object.entries)) }),
  };
}
