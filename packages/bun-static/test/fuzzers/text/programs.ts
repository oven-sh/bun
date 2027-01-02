// Makes the cases of a program.

import { join } from "node:path";
import { KINDS, MATCHING, OBJECTS, OPERATIONS, OPTIONS, STRANGE_PATTERNS } from "./operations";
// @ts-expect-error It has no types, since the generated programs import it too.
import * as values from "./values.js";
import { wasmCase } from "./wasm";

const { below, pick, rarely } = values;
/** The body of a function. Any of "steps" can be left out. Findings with one label count as one. */
export interface Case {
  label: string;
  top?: string[];
  setup: string[];
  steps?: string[];
  result: string;
  salt?: number;
}
const list = <T>(length: number, make: (n: number) => T) => Array.from({ length }, (_, n) => make(n));
const evaluate = (code: string) => new Function(...Object.keys(values), "return " + code)(...Object.values(values));
function literal(x: unknown) {
  if (typeof x === "string") return values.quote(x.slice(0, 600), 600);
  if (x instanceof Uint8Array) return `new Uint8Array([${x.subarray(0, 99)}])`;
  return `(${typeof x === "bigint" ? x + "n" : values.show(x)})`;
}
function choose(line: string) {
  line = line.replace(/\{\{(.*?)\}\}/g, (_, words) => pick(words.split(" ")).trim().replaceAll("\t", " "));
  return line.replace(/(?:(?:, )?[#\w"]+\?(?=[,)\]]))+/g, optional => {
    const all = optional.split("?");
    return all.slice(0, rarely(2) ? all.length : below(all.length)).join("");
  });
}
function optionsOf(kind: string) {
  const all = OPTIONS[kind].split("; ").map(option => option.split(" "));
  const spelled = (value: string) => (/^(true|false|\d+|#\w+)$/.test(value) ? value : `"${value}"`);
  const isWide = rarely(2);
  const chosen = all.filter(() => below(all.length + 2) < (isWide ? 8 : 3));
  return `{ ${chosen.map(([name, ...rest]) => `${name}: [${rest.map(spelled)}][below(${rest.length << +isWide})]`)} }`;
}
/**
 * - tiny: one or two cases, so that the types are narrow and little is spelled.
 * - huge: long inputs.
 * - strange: operands of other types, some of which report their conversions.
 * - early: objects are made during the build, where they can be.
 * - foreign: the engine runs, and has made the operands.
 */
export const STYLES = ["plain", "tiny", "huge", "strange", "early", "foreign"];
let style = "plain";
/** Declarations at the top level. */
let hoisted: string[] = [];
const STRANGERS = `undefined null true NaN -0 1.5 -1 "" "2" "Infinity" 3n Symbol.iterator ({}) ([]) ([1,2]) /a/g Object.create(null) ({length:2}) (new\tDate(5)) (new\tUint16Array(3)) (new\tArrayBuffer(4)) (new\tDataView(new\tArrayBuffer(4))) Buffer.from("ab") (new\tMap([["a","b"]])) (new\tError("e"))`;
function strange(code: string, n: number) {
  const reports = (name: string) => `${name}: () => (note("${name}${n}"${rarely(2) ? " + disturb()" : ""}), ${code})`;
  const made = pick([
    ...list(4, () => pick(STRANGERS.split(" "))),
    ...list(2, () => `{ ${reports("valueOf")}, ${reports("toString")} }`),
    `{ [Symbol.toPrimitive]: hint => (note(hint + ${n}), ${code}) }`,
    `{ toString() { throw EvalError("${n}"); } }`,
    `Object(${code})`,
    `[${code}]`,
  ]);
  return rarely(3) ? `(rarely(2) ? ${made} : ${code})` : `(${made})`;
}
/** Moves each "new" and Buffer that only has literals, and some literals. */
function hoist(code: string) {
  return code.replace(
    /(?:new\s[\w.]+|Buffer\.\w+)\((?:"(?:[^"\\]|\\.)*"|\([^()"]*\)|[^()"])*\)|"(?:[^"\\]|\\.)*"|\(-?\d+n\)/g,
    made => {
      if (/\b(v\d+|[a-z]|below|note)\b/.test(made.replace(/"([^"\\]|\\.)*"/g, "")) || (/^["(]/.test(made) && rarely(2)))
        return made;
      // A date would end the part of the program that the build runs.
      if (made.includes("Date(")) return made;
      try {
        evaluate(made);
      } catch {
        return made;
      }
      const name = "early" + below(1e9);
      return (hoisted.push(`const ${name} = ${made};\n`), `(${name})`);
    },
  );
}
/** Those of this program. */
let objects: string[] = [];
function objectOf(depth: number, hasCycles: boolean): string {
  const [line, isCycle] = pick(objects).split(" // ");
  if (depth <= 0 || (isCycle && !hasCycles))
    return values.word("#short|#few|#n|#odd|#short|#few|null|undefined|" + (rarely(6) ? "1n|Symbol.iterator" : "1"));
  return choose(line).replaceAll("@", () => objectOf(depth - 1 - below(2), hasCycles));
}
function expand(line: string, setup: string[], lines: string[], depth: number): string {
  const operands: string[] = [];
  const input = (code: string, shown = "show") => {
    const name = "v" + setup.length;
    return (setup.push(`const ${name} = ${code}; note(${shown}(${name}));`), name);
  };
  const operand = (kind: string): string => {
    if (kind === "value" || kind === "tree") {
      if (!setup.includes("let root;")) setup.push("let root;");
      return `(root = ${expand(objectOf(1 + below(3), kind === "value"), setup, [], 0)})`;
    }
    if (OPTIONS[kind] && style === "early")
      return JSON.stringify(evaluate(optionsOf(kind).replace("#zone", KINDS.zone[0]))).replace(/"(\w+)":/g, "$1:");
    if (OPTIONS[kind]) return input(expand(optionsOf(kind), setup, [], 0), "JSON.stringify");
    const inner = lines.filter(line => line.startsWith(kind + " "));
    if (depth && inner.length && rarely(2))
      return `(${expand(choose(pick(inner).slice(kind.length + 1)), setup, lines, depth - 1)})`;
    const [make, other] = KINDS[kind];
    if (other && rarely(5)) return operand(other);
    if (rarely(style === "early" ? 2 : style === "tiny" ? 3 : 6)) return literal(evaluate(make));
    if (style !== "foreign" || rarely(3)) return input(make);
    // The engine leaves even a short part of a wide string in UTF-16.
    return input(
      typeof evaluate(make) === "string"
        ? `deserialize(serialize(/(?<=.)[^]*/)).exec("\\u3042" + (${make}))[0] + ""`
        : `deserialize(serialize(${make}))`,
    );
  };
  const styled = (code: string) => (style === "strange" && rarely(3) ? strange(code, operands.length) : code);
  if (style === "strange" && rarely(2))
    line = line.replace(
      /^#(s|short|n|b)\.(\w+)\(/,
      (_, kind, name) =>
        `${{ n: "Number", b: "BigInt" }[kind as string] ?? "String"}.prototype.${name}.call(#${kind}, `,
    );
  return line.replace(/#(\w+)/g, (_, kind) => operands[(+kind || operands.push(styled(operand(kind)))) - 1]);
}
function operations(topic: string) {
  const all = OPERATIONS[topic].trim().split("\n");
  // With few of them, types stay narrow and the program closed.
  const lines = rarely(3) ? all : list(2 + below(8), () => pick(all));
  return list(Math.min(12 * lines.length, 200), (): Case => {
    const [line, setup, depth] = [
      pick(lines).replace(/\S+ /, ""),
      [],
      rarely(3) && !/huge|strange/.test(style) && topic !== "objects" ? 2 : 0,
    ];
    const result = expand(choose(line), setup, lines, depth);
    return {
      label: depth ? "nested" : line,
      top: (hoisted = []),
      setup,
      result: style === "early" ? hoist(result) : result,
    };
  });
}

function patterns(areKnown: boolean) {
  const lines = rarely(2) ? MATCHING : MATCHING.slice(0, -1);
  return list(areKnown ? 250 : 60, (): Case => {
    const [setup, top]: string[][] = [[], []];
    while (areKnown && !setup.length)
      try {
        const { source, flags, a, b, room } = values.pattern();
        const spelled = "" + new RegExp(source, flags);
        let made = rarely(4) || !spelled.isWellFormed() ? `new RegExp(${JSON.stringify(source)}, "${flags}")` : spelled;
        if (style === "strange") made = choose(pick(STRANGE_PATTERNS)).replace("#r", () => made);
        if (style === "foreign") made = `deserialize(serialize(${made}))`;
        if (style === "early") {
          const name = "early" + below(1e9);
          top.push(`const ${name} = ${made}; ${name}.test(${literal(a.slice(0, room))});\n`);
          made = name;
        }
        setup.push(`const r = ${made}, s = subject(${literal(a)}, ${literal(b)}, ${room});`);
      } catch {}
    const isBroken = !areKnown && rarely(4);
    if (!areKnown)
      setup.push(
        `const p = pattern(), source = ${isBroken ? 'mutated(p.source, 1, "()[]{}|\\\\\\\\\\\\?*+^-<>=!:,kcpu019&/")' : "p.source"};`,
        `note(quote(source, 2000) + p.flags);`,
        `const r = new RegExp(source, p.flags), s = subject(p.a, p.b, ${isBroken ? 6 : "p.room"});`,
      );
    setup.push("note(show(s));", rarely(3) ? "note(show((r.lastIndex = index())));" : "");
    const line = pick(lines);
    return { label: isBroken ? "syntax" : line, top, setup, result: expand(choose(line), setup, [], 0) };
  });
}

/** Strings grow in place, so these look for a second owner that sees it. */
function building(): Case {
  const places = list(2 + below(4), () => values.word("a|b|c|o.x|o.y|p.x|all[0]|all[1]|all[k & 1]|shared|table[key]"));
  const place = () => pick(places);
  const part = (depth = 2): string =>
    pick([
      place,
      place,
      () => values.word("short()|text()|unit|unit|piece|piece|k|int32()"),
      () => values.word("unit|piece"),
      () => literal(rarely(2) ? values.short() : values.text()),
      () =>
        `${place()}.${values.word("slice(1)|slice(0, -1)|slice(-30)|slice(0, size())|slice(size())|trim()|toLowerCase()|charAt(0)|toString()|padEnd(3)|replace('zz', '')")}`,
      () => (depth ? `(${change(depth - 1)})` : place()),
      () => (depth ? `(rarely(2) ? ${part(depth - 1)} : ${part(depth - 1)})` : place()),
      () => (depth && rarely(2) ? `{ toString: () => ${change(depth - 1)} }` : `same(${place()})`),
      () => values.word("fails()|grown(piece)|o.add(unit)|[piece, unit].join()"),
    ])();
  const change = (depth = 2, to = place()): string =>
    pick([
      () => `${to} += ${part(depth)}`,
      () => `${to} += ${part(depth)}`,
      () => `${to} += "" + ${part(depth)} + ${part(depth)}`,
      () => `${to} = ${to} + ${part(depth)} + ${part(depth)}`,
      () => `${to} = "" + ${part(depth)} + ${to}${rarely(2) ? "" : " + " + part(depth)}`,
      () => `${to} = \`\${${to}}\${${part(depth)}}${values.word("|-")}\``,
      () => `${to} = ${place()}.concat(${part(depth)})`,
      () => `${to} = ${place()} + ${part(depth)}`,
      () => `${to} = "" + ${part(depth)}`,
      () => `${to} = grown(${place()})`,
    ])();
  const isShort = [...new Set(places)].map(place => place + ".length").join(" + ") + " < 20000";
  const step = (depth: number): string =>
    pick([
      ...list(4, () => () => change() + ";"),
      () => `kept.push(${place()});`,
      () => `seen.${values.word("add|has")}(${place()});`,
      () => `keys[${place()}.slice(0, 40)] = k;`,
      () => `{ const old = ${place()}; ${change()}; kept.push(old); }`,
      () => `for (const one of ${place()}) { ${place()} += one; if (rarely(20)) break; }`,
      () => `kept.push(${place()}.replace(/a|$/, m => (${change()}, m)));`,
      () => `kept.push("" + (${place()} ${values.word("===|<")} (${change()})));`,
      () => (depth ? `try { ${step(depth - 1)} ${step(depth - 1)} } catch { ${step(0)} }` : ""),
      ...list(
        3,
        () => () =>
          depth
            ? `for (let k = below(${pick([4, 30])}); k > 0 && ${isShort}; k--) { ${list(1 + below(3), () => step(depth - 1)).join(" ")} }`
            : "",
      ),
    ])();
  return {
    label: "building",
    setup: [
      `let a = "", b = text(), c = short(), k = below(2); shared = "";`,
      `const unit = character(below(3) ? 2 : 8), piece = text().slice(0, 300), key = "k" + k, table = { [key]: "" };`,
      `const o = new Holder(), p = rarely(2) ? o : new Holder(), all = ["", text()], kept = [], seen = new Set(), keys = {};`,
    ],
    steps: list(2 + below(7), () => `if (${isShort}) { ${step(2)} }`),
    result: `[${places}, unit, piece, ...kept.slice(-9), ...Object.keys(keys), "" + seen.size + seen.has(stored(${place()}))]`,
  };
}

/** Patterns at the limits of the compiler and of the matcher. */
function extremes(): Case {
  const n = pick([9, 13, 31, 64, 85, 100, 127, 128, 255, 256, 1000, 1365, 2040]) + below(3) - 1;
  const unit = values.word("(a)|(a?)|()|(?:a*)*|(a*)+b|(?=(a))a|(?<=a?)|[ab]|\\w\\b|a??|(a)\\1|\\u{1f600}?|.");
  const open = values.word("(|(?:|(?=|(?<=|(a|(?:a?");
  const many = pick([n, 4096, 16667, 65536, 2 ** 29, 2 ** 31, 2 ** 32 - 2, 2 ** 53]);
  const source = pick([
    () => "^" + unit.repeat(/\?\)|\*|\?$/.test(unit) ? Math.min(n, 13) : n),
    () => "^" + open.repeat(n) + "a" + ")".repeat(n),
    () => list(n, k => values.word("(a)|a|b|A|") + k.toString(3).replace(/./g, d => "abA"[+d])).join("|"),
    () => "(a)".repeat(n) + "\\" + (n + below(3) - 1),
    () => list(n, k => `(?<n${k}>a)`).join("") + `\\k<n${n - 1}>`,
    () => "^" + "(?:c?)*".repeat(n) + "(a)".repeat(below(2040)),
    () =>
      `^${values.word("a|(a)|(?:ab?)|.|[^]|(?:a{" + n + "})")}{${pick([many, many + ",", "0," + many, n + "," + many, many + 1 + "," + many])}}${values.word("|?|$|?$")}`,
    () => `[${values.word("|^")}${list(n, k => String.fromCharCode(0x100 + 7 * k)).join("")}a]+`,
  ])();
  const flags = values.word("|g|d|i|u|iv|y");
  return {
    label: "extremes",
    setup: [
      `const r = new RegExp(${JSON.stringify(source)}${rarely(2) ? "" : " + word('')"}, "${flags}");`,
      `const s = mutated(word("a|a|a|ab|abA").repeat(pick([1, ${n}, ${2 * n}, 4096]) + below(3) - 1), 3, "ab\\u0107"); note(show(s));`,
    ],
    result: pick([
      "described(r.exec(s))",
      's.replace(r, "$1$10$99")',
      "s.replace(r, (...all) => all.length)",
      "s.split(r, 3000)",
    ]),
  };
}

/** Loops over text, whose checks the compiler may move or drop. */
function scanning(): Case {
  const at = () => choose("{{i i i i+1 i-1 i++ --j j s.length-1-i i>>1 i/2 i%s.length -i}}");
  const text = () => choose("{{s s s t}}");
  const word = () => literal(values.word("a|a|b||ab|aa|A|0|\n|\xe9|\u0161|\u0100|\ud83d|\u{1f600}|\0"));
  const part = () =>
    pick([
      `${text()}[${at()}]`,
      `${text()}.${choose("{{charAt at slice}}")}(${at()})`,
      `${text()}.${choose("{{slice substring substr}}")}(${at()}, ${pick(["i + 1", "i + 2", 1, 2, at()])})`,
      "c",
      `String.fromCharCode(${code()})`,
    ]);
  const code = () => `${text()}.${choose("{{charCodeAt charCodeAt codePointAt}}")}(${at()})`;
  const order = () => choose("{{=== === !== == != < <= > >=}}");
  const test = (): string =>
    pick([
      () => `${part()} ${order()} ${rarely(3) ? part() : rarely(6) ? choose("{{undefined null 0}}") : word()}`,
      () => `${code()} ${order()} ${rarely(3) ? code() : choose("{{97 98 0 -1 255 256 65535 97.5 NaN undefined}}")}`,
      () => `${choose("{{! !! isNaN}}")}(${rarely(2) ? part() : code()})`,
      () =>
        `${choose('{{"ab\\n".includes /[a-z]/.test /^\\s?$/.test ["a","",undefined].includes ~"bundefined".indexOf}}')}(${part()})`,
      () => `${text()}.${choose("{{startsWith endsWith}}")}(${word()}, ${at()})`,
      () => `(${test()} ${choose("{{&& ||}}")} ${test()})`,
    ])();
  const step = (depth: number): string =>
    pick([
      () => `out += ${part()};`,
      () => `c = ${part()};`,
      () => `sum = (sum * 31 + ${code()}) ${choose("{{|0 >>>0 %1009}}")};`,
      () => `out += ${code()} ${choose("{{-48 &255 >>8 *0 ||1 ??2}}")};`,
      () =>
        `out += ${pick([`({ a: 1, "": 2, 0: 3, undefined: 4 })[${part()}]`, `[1, 2][${code()} - 97]`, `+${part()}`])};`,
      () =>
        `if (${test()}) ${pick(["s = t;", "s = s.slice(2);", "s = s.slice(0, i);", `s += ${word()};`, "swap();", "i += 2;", "i -= 2;", "continue;", `i = s.indexOf(${word()}, i);`])}`,
      () => (depth ? `if (${test()}) { ${step(0)} } else { ${step(0)} }` : "sum++;"),
      () => `out += ${test()} ? "y" : "n";`,
      () => {
        const isText = rarely(2);
        return `switch (${isText ? part() : code()}) { ${list(1 + below(9), n => `case ${rarely(12) ? "undefined" : isText ? word() : pick([0, -1, 10, 96 + below(6), 96 + below(6), 353])}: out += ${n}; ${rarely(4) ? "" : "break;"}`).join(" ")} }`;
      },
    ])();
  const head = () =>
    pick([
      "i = 0; i < s.length; i++",
      "i = 0, n = s.length; i < n; i++",
      "i = 0; i <= s.length; i += 2",
      "i = s.length; i-- > 0; ",
      "i = s.length - 1; i >= 0; i--",
      "i = -1; i < t.length; i++",
      "i = 0; s[i]; i++",
    ]);
  const steps = list(
    2,
    () => `for (let ${head()}) { if (fuel-- < 0) break; ${list(1 + below(4), () => step(1)).join(" ")} }`,
  );
  const swap = steps.join().includes("swap") ? "const swap = () => { [s, t] = [t, s]; };" : "";
  return {
    label: "scanning",
    setup: [
      `let s = text(), t = ${pick(["needle()", "short()", word()])}, j = s.length, c = "", out = "", sum = 0, fuel = 200; ${swap} note(show([s, t]));`,
    ],
    steps,
    result: "[out, c, sum, s]",
  };
}

export const TOPICS: Record<string, () => Case[]> = {
  ...Object.fromEntries(Object.keys(OPERATIONS).map(topic => [topic, () => operations(topic)])),
  literals: () => patterns(true),
  patterns: () => patterns(false),
  extremes: () => list(12, extremes),
  scanning: () => list(60, scanning),
  building: () => list(40, building),
  wasm: () => list(25, wasmCase),
};
export function generate(topic: string, how: string, seed: number) {
  values.seed(seed, 0);
  style = topic === "objects" && how !== "tiny" ? "plain" : how;
  objects = list(rarely(3) ? 99 : 2 + below(5), () => pick(OBJECTS.trim().split("\n")));
  // Few strange operands leave a program closed.
  const most = style === "tiny" ? 1 + below(2) : style === "huge" ? 40 : style !== "plain" && rarely(2) ? 6 : Infinity;
  const first = style === "huge" && !/building|scanning/.test(topic) ? ["allowHuge(1 + below(2));"] : [];
  return TOPICS[topic]()
    .slice(0, most)
    .map((made, n) => ({ ...made, setup: [...first, ...made.setup], salt: n }));
}

/** A program gets those whose name it spells. */
const HELPERS = {
  StringDecoder: 'import { StringDecoder } from "node:string_decoder";',
  deserialize: 'import { serialize, deserialize } from "bun:jsc";',
  legacy: 'import legacy from "node:url";',
  styleText: 'import { styleText } from "node:util";',
  inspect: 'import { inspect } from "node:util";',
  utilFormat: 'import { format as utilFormat } from "node:util";',
  isUtf8: 'import { isUtf8 } from "node:buffer";',
  isAscii: 'import { isAscii } from "node:buffer";',
  fileURLToPath: 'import { fileURLToPath } from "node:url";',
  pathToFileURL: 'import { pathToFileURL } from "node:url";',
  stripVT: 'import { stripVTControlCharacters } from "node:util";',
  described: `const described = m => m && show(m) + m.index + JSON.stringify(m.groups && Object.entries(m.groups)) + JSON.stringify([m.indices, m.indices?.groups]);`,
  // A field has no more room than its inferred type needs.
  // Uses the buffers and the registers that the runtime shares.
  disturb: String.raw`function disturb() {
  const s = word("ab|\u3042b|").repeat(rarely(9) ? 9000 : 3);
  try { JSON.stringify([s, { toJSON() { if (rarely(2)) throw 0; } }]); } catch {}
  return [s.replace(/(.)(b)/g, "$2$1"), JSON.parse(JSON.stringify({ s })).s, new URL("http://d/" + s).host, s.toUpperCase(), Number(" 1" + s)].join().length;
}`,
  results: "const results = [];",
  Holder: `let shared = "";
class Holder { x = ""; y = short(); add(s) { return (this.x += s); } }
const same = s => s, grown = s => ((s += "!"), (shared += "?"), s);
function fails() { if (rarely(30)) throw new Error("failed"); return "f"; }`,
};
export const bodyOf = (c: Case) =>
  [
    ...c.setup,
    ...(c.steps ?? []),
    `return show(${c.salt! & 1 ? `(results[0] = { at${c.salt}: ${c.result} }).at${c.salt}` : c.result});`,
  ].join("\n  ");
export function sourceOf(cases: Case[]) {
  const text = cases.map(c => `{ salt: ${c.salt}, run() {\n  ${bodyOf(c)}\n} },\n`).join("");
  const helpers = Object.entries(HELPERS).flatMap(([name, code]) => (text.includes(name) ? [code + "\n"] : []));
  return `import { ${Object.keys(values)} } from ${JSON.stringify(join(import.meta.dir, "values.js"))};\n${[...helpers, ...new Set(cases.flatMap(c => c.top ?? []))].join("")}run([\n${text}]);\n`;
}
