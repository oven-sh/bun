// Each turn of a loop cuts slices that only some of its ways need: behind a test, an inner loop, a handler or the loop's end,
// by themselves or inside other new values. Meanwhile the text and the positions that they were cut from move on.
import type { Random } from "./random";
import { programOf, someLength } from "./text-forms";

function scene(random: Random): string {
  const test = () =>
    random.pick(["i % 3 === 0", "i & 4", "sum & 1", "text.charCodeAt(i) === 97", "i === n", "view$[i & 7] > 3"]);
  const value = () => random.pick(["piece", "piece", "piece", "held", "held", "[piece, held]"]);
  const use = (): string =>
    random.weighted<() => string>([
      [4, () => `kept.push(${value()});`],
      [2, () => `note(${value()});`],
      [2, () => `last = ${value()};`],
      [1, () => `old$.value = ${value()};`],
      [1, () => `{ const box = [i, 0]; box[1] = ${value()}; kept.push(box); }`],
      [1, () => `if (i > 20) ${random.pick(["return", "throw"])} ${value()};`],
      [1, () => `if (i > 20) { last = ${value()}; break; }`],
      [1, () => "for (let k = 0; k < piece.length; k++) sum = (sum + piece.charCodeAt(k)) | 0;"],
      [1, () => `for (let k = 0; k < list$.length; k++) if (list$[k] === i) { ${use()} break; }`],
      [1, () => `try { if (i & 1) throw i; ${use()} } catch { ${use()} }`],
      [1, () => "text = piece + text.slice(piece.length);"],
      [2, () => `if (${test()}) { ${use()} }`],
    ])();
  const between = () =>
    random.pick([
      "",
      "",
      "at = (at + 3) & 15;",
      "sum = (sum + piece.length) | 0;",
      'if (piece === "ab") sum++;',
      "view$[i & 7] = i;",
      "list$[i & 7] = i + 1;",
      "for (let k = 0; k < list$.length; k++) sum = (sum + list$[k]) | 0;",
      "if (i === n) disturb(text);",
      "text = text.slice(1);",
      'if (i % 9 === 8) built = ""; else built += i;',
      "if (i & 1) text = other;",
      "sum = (sum + hide(i === n ? 0.5 : 1)) | 0;",
      "try { if (i === n) throw 1; } catch { sum++; }",
    ]);
  const side = random.weighted([
    [5, `if (${test()}) { ${between()} ${use()} }`],
    [1, `if (${test()}) continue; ${use()}`],
    [1, `switch (i & 7) { case 1: ${use()} case 2: sum++; break; case 5: ${between()} }`],
    [
      6,
      `const found = map.get(piece); ${between()} if (found === undefined) { map.set(piece, { count: 1 }); ${use()} } else sum += found.count++;`,
    ],
  ]);
  const source = random.pick([
    "text",
    "text",
    "text",
    "(text + other)",
    "text.slice(1)",
    "(built += text[i])",
    '(/a+b*/.exec(text)?.[0] ?? "")',
  ]);
  const cut = random.pick([
    "slice(i, i + n)",
    "slice(at, i)",
    "substring(i, at)",
    "slice(i)",
    "slice(i, i + 2)",
    "substr(at, n)",
    "slice(-i)",
  ]);
  const held = random.pick([
    "piece.slice(1)",
    "[piece]",
    "new Held$(piece, i)",
    "other.slice(at, i)",
    "[[piece.substring(0, n)], i]",
  ]);
  const map = random.pick([
    "new Map()",
    "new Map([[0.5, { count: 1 }]])",
    "hide(new Map())",
    "hide(turn & 3 ? new Map() : new (class extends Map { get(key) { note(key); return super.get(key); } })())",
    "hide(turn & 3 ? new Map() : { get: note, set: disturb, keys: () => [] })",
    "hide(turn & 3 ? new Map() : Object.assign(new Map(), { extra: 1 }))",
  ]);
  return `const view$ = new Int32Array(8), list$ = [3, 1, 4, 15, 9, 26, 5, 35], old$«any» = { value: "" };
class Held$ {
  constructor(text«string», at«number») { this.text = text; this.at = at; }
  toString() { return this.text + this.at; }
}
function run$(text«string», other«string», n«number», kept«any[]», map«Map<string, any>») {
  let sum = 0, at = 0, built = "", last«any» = "";
  for (let i = 0; i < text.length && i < 70; i++) {
    const piece = ${source}.${cut};
    ${side.includes("held") ? `const held = ${held};` : ""}
    ${between()} ${between()}
    ${side}
  }
  return [sum, last, built, ...map.keys()];
}
function scene$() {
  for (let turn = 0; turn < 40; turn++) {
    const kept«any[]» = [], text = formOf(textOf(${someLength(129)}, [97, 98], [99]));
    try { note(run$(${random.pick(["`${text}`", "`${text}`", "text"])}, \`\${formOf("ba" + text)}\`, draw(20) & 31, kept, ${map})); } catch (error) { note(error); }
    disturb(text);
    note([kept, old$.value]);
  }
}`;
}

export function generate(random: Random, typed: boolean): string {
  return programOf(random, typed, random.between(3, 8), () => scene(random));
}
