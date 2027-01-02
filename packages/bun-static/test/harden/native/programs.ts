// Makes the operations of a program from grammar.txt.

import { readFileSync } from "node:fs";
import { SHORTCUTS } from "../../../src/runtime";
import { below, patternText, pick, reseed, times } from "./data.js";
import { patternOf } from "./patterns.js";

const read = (name: string) => readFileSync(`${import.meta.dir}/${name}`, "utf8");
const formsIn = (text: string) =>
  text
    .split("¦")
    .map(form => form.trim())
    .filter(Boolean);
const RULES = new Map(
  Array.from(read("grammar.txt").matchAll(/^([A-Z]+):(.*(?:\n  .*)*)/gm), ([, name, text]) => [
    name,
    text.split("¶").map(formsIn),
  ]),
);

/** Every method that has a shortcut also gets arguments of the wrong kinds, and too few or too many. */
const RECEIVERS: Record<string, string> = {
  String: "few($S)",
  Array: "l",
  Map: "m",
  Set: "z",
  Buffer: "few($B)",
  RegExp: "$R",
};
const METHODS = [...SHORTCUTS.keys()].flatMap(code => {
  const [, owner, name] = /^(\w+)\.prototype\.(\w+)$/.exec(code) ?? [];
  return RECEIVERS[owner] && !/^(keys|values|entries|sort|push|unshift|splice|set|add|match|flat)$/.test(name)
    ? [`${RECEIVERS[owner]}.${name}`]
    : [];
});
const ODD = formsIn(
  "$T ¦ $T ¦ $N ¦ $K ¦ $F ¦ sly($T, l) ¦ undefined ¦ null ¦ NaN ¦ -0 ¦ i + 0.5 ¦ -Infinity ¦ 2 ** 31 ¦ 2 ** 32 + j ¦ -(2 ** 32) + j ¦ 1e30 ¦ true",
);

function expand(form: string, depth: number): string {
  return form.replace(/\$([A-Z]+)\b/g, (_, name) => {
    if (name === "PATTERN")
      return `/${patternText()}/${pick(["", "", "g", "g", "i", "gi", "m", "gs", "u", "gu", "y", "d"])}`;
    if (name === "RARITY")
      return `/${below(2) ? "(?:ab|the|€A|é漢|a[€-漢])" : ""}(?:${patternText(1, false)})/${pick(["", "g", "gi", "gm"])}`;
    const [leaves, others] = RULES.get(name)!.map(forms => forms.filter(form => form[0] !== "§"));
    const goesOn =
      !leaves.length || (others.length && depth > 0 && below(10) < (name.length > 1 ? 9 : /[TN]/.test(name) ? 3 : 7));
    const made = expand(pick(goesOn ? others : leaves), depth - 1);
    return name === "STEP" || /^[a-z]$/.test(made) ? made : `(${made})`;
  });
}

const USES: Record<string, string> = {
  ...{
    S: "hold(@);",
    JSON: "hold(@);",
    STEP: "@ hold(s);",
    SUM: "@",
    SPECIAL: "for (n = 0; n < 12; n++) see(@);",
    LOSS: "const x = Buffer.from(Uint8Array.of(1, ...few(u)).buffer); see(@); see(x);",
    ENGINE: "@",
    TASK: "return @;",
    LATER: "return @;",
    R: "see((@).exec(a));",
    P: "see((@).exec(few(a)));",
  },
  ...{
    B: "store(world.buffers, @);",
    J: "store(world.trees, @);",
    L: "store(world.lists, @);",
    D: "store(world.tables, @);",
  },
};
const POOLS = { u: "buffers", v: "buffers", o: "trees", l: "lists", m: "maps", z: "sets", d: "tables" };
const KINDS: Record<string, string> = { TASK: "task", ENGINE: "engine", LOSS: "loss", SUM: "sum" };

const DEPTHS: Record<string, number[]> = {
  PIECE: [],
  WHOLE: [],
  PEEK: [],
  TASK: [1, 1, 2, 2],
  ENGINE: [1, 1, 2],
  LATER: times(6, () => 0),
  SUM: times(24, n => 1 + (n % 3)),
};

const [STATEMENTS, CALLS] = ["loops.txt", "calls.txt"].map(name =>
  formsIn(read(name).replace(/^#.*/, "").replaceAll("\n", "¦")),
);
const CLASSES: Record<string, string> = {
  A: "Array",
  F: "Function",
  M: "Map",
  N: "Number",
  O: "Object",
  R: "RegExp",
  S: "String",
  Z: "Set",
  X: "",
};
function oddCall(form: string) {
  const kinds: string[] = [];
  const code = form.replace(/\b[A-Z]\b/g, letter => "x" + kinds.push(CLASSES[letter]));
  const borrowed = code.replace(/^x1\.(\w+)\(/, `${kinds[0]}.prototype.$1.call(x1, `);
  return `for (n = 0; n < 4; n++) see(odd.call(${JSON.stringify(kinds)}, (${kinds.map((_, n) => "x" + (n + 1))}) => ${borrowed === code ? "" : `n & 1 ? ${borrowed} : `}${code}));`;
}

const statement = () =>
  pick(["", "", "", "", "if (n % 2) ", "if (n % 50 === 0) ", "if (n % 3000 === 0) "]) +
  pick(STATEMENTS.slice(0, below(3) ? undefined : 30));
function loopOf(body: string) {
  const start =
    "let t = s, o = { s }, c = 0, u = Buffer.alloc(99); const l = [], m = new Map(), z = new Set(), d = {};";
  const end =
    "return [c, s.length, t.length, o.s.length, l.length, m.size, z.size, d.a, s.slice(-999), t.slice(0, 999)];";
  return `${body.includes("await") ? "async " : ""}(goesOn, p, s) => { ${start} for (let n = 0; goesOn(n); n++) { ${body}; } ${end} },`;
}

export function programFor(seed: number) {
  reseed(seed, 0);
  const made: { kind: string; body: string }[] = [];
  const add = (name: string, form: string, depth: number) =>
    made.push({
      kind: KINDS[name] ?? (form[0] === "§" ? "engine" : "plain"),
      body: expand(
        (USES[name] ?? "see(@);").replace("@", () => form.replace("§ ", "")),
        depth,
      ),
    });
  for (const [name, [, forms]] of RULES)
    for (const form of forms) for (const depth of DEPTHS[name] ?? [0, 2]) add(name, form, depth);
  for (const method of METHODS) {
    const start = (/\$B|normalize/.test(method) ? "§ " : "") + method;
    add("X", `${start}(${times(below(4), () => pick(ODD))})`, 0);
    add("SPECIAL", `${start}(...oddArguments(p, i, l))`, 0);
  }
  for (const form of CALLS) made.push({ kind: "odd", body: oddCall(form) });
  made.push({ kind: "worst", body: "writeWorst();" }, { kind: "relatives", body: "addRelatives();" });
  // Most of a long text is skipped in chunks.
  times(60, () => add("X", 'data.sparse(p + q + few(a, 40)).replace($RARITY, "<>")', 0));
  for (const form of RULES.get("PEEK")![1]) add("SUM", `t = a; see(${form});`, 1);
  times(120, () =>
    add("X", pick(["$PATTERN.exec(few(a))", "$PATTERN.test(few(a, j & 63))", 'few(a).replace($PATTERN, "<$1>")']), 0),
  );
  times(200, () => add("STEP", "$STEP ".repeat(1 + below(4)), 2 + below(2)));
  for (const n of times(300, () => below(2 ** 30))) {
    const { source, flags } = patternOf(n);
    made.push({
      kind: "pattern",
      body: `see(exercise(${below(20) ? `${n}, /${source}/${flags}` : pick([n, "data.below(1e9)"])}));`,
    });
  }
  const functions = made.map(({ kind, body }) => {
    const used = Object.entries(POOLS).filter(([name]) => RegExp(`(?<![\\\\/])\\b${name}\\b`).test(body));
    // With these, the compiler knows the types.
    const known = below(2) ? "a = `\${a}`, b = `\${b}`, p = `\${p}`, q = `\${q}`, i |= 0, j |= 0; " : "";
    const start = `${known}let s = ${pick(['""', "`\${a}`", "`\${b}\${p}`"])}, t = ${pick(["a", "b", "p + a"])}, n = 0;`;
    const parameters = [..."abpqij", ...used.map(([name]) => name)].join(", ");
    return `["${kind}", ${JSON.stringify(used.map(([, pool]) => pool))}, (${parameters}) => { ${start} ${body} }],`;
  });
  const loops: string[] = times(80, () => times(2 + below(4), statement).join("; "));
  const main = `import { createHash, createHmac } from "node:crypto";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import zlib from "node:zlib";
import { measure } from "./costs.js";
import * as data from "./data.js";
import { pick } from "./data.js";
import * as engine from "./engine.js";
import { addRelatives, writeWorst } from "./extremes.js";
import { reachLimit } from "./limits.js";
import * as odd from "./odd.js";
import * as order from "./order.js";
import * as paths from "./paths.js";
import { exercise } from "./patterns.js";
import * as tasks from "./tasks.js";
import { churn, collect, compare, detaching, few, flooded, hold, item, main, meddle, meddlingOnce, oddArguments, see, sly, stir, store, within, world } from "./world.js";
const [kept, decoders] = [/[ab]+|\\n/g, { web: new TextDecoder(), node: new StringDecoder() }];
const cursors = data.times(4, () => [].keys());
const operations = [\n${functions.join("\n")}\n];
const loops = [\n${loops.map(loopOf).join("\n")}\n];
if (process.argv[3] === "cost") measure(loops);
else if (process.argv[3] === "limit") reachLimit();
else Promise.resolve(process.argv[3].includes("task") && tasks.start()).then(() => main(operations));
`;
  const files: Record<string, string> = { "main.js": main, "network.json": read("../../system/peers/network.json") };
  for (const name of [
    "costs.js",
    "data.js",
    "world.js",
    "tasks.js",
    "engine.js",
    "extremes.js",
    "limits.js",
    "odd.js",
    "order.js",
    "paths.js",
    "patterns.js",
    "server.js",
  ])
    files[name] = read(name);
  return { files, loops, bodies: made.map(({ body }) => body) };
}
