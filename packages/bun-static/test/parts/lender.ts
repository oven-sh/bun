// Random programs that pass objects around and keep a few. They are typed, so that little throws and most sites can be proven.
//
//   bun lender.ts <seed> <groups of functions>

/** A type is a string of these around "n" or "s". In the patterns, # is the container and $ what it has. */
const CONTAINERS: Record<string, [make: string, read: string, write: string]> = {
  o: [
    "({ v: $ }) | ({ w: $, v: $ }) | ({ ...# }) | ({ ...#, w: $ }) | wrap($) | tie({ v: $ }) | (#.ring?.() ?? #) | Object.fromEntries(Object.entries(#))",
    "#.v | #[same('v')] | (({ v }) => v)(#) | (#.w ?? $) | (({ w, ...r }) => r.v)(#)",
    "#.v = $ | #.w ??= $ | assign(#, $) | Object.assign(#, { v: $ })",
  ],
  a: [
    "[$] | [$, $] | [...#, $] | #.slice(0, 2) | #.concat(#) | #.filter(() => !!$ + 1) | [1, 2].map(() => $) | [1, 2, 3].map(() => $) | [1, 2].flatMap(() => #) | #.map(same) | all($, $) | #.reverse() | [...new Set(#)] | Array.from(#) | [...each(#)] | #.reduce((l, v) => (l.push(v), l), [])",
    "#[0] | #.at(-1) | #.find(() => true) | (([v]) => v)(#) | first(#) | same(...#) | each(#).next().value | #.values().next().value | #.reduce((a, b) => b)",
    "#.push($) | #[0] = $ | #.unshift($) | put(#, $) | #.fill($) | #.splice(0, 1, $) | #.push(...[$, $])",
  ],
  f: ["hold($) | (v => w => (w ? (v = w[0]) : v))($)", "#() | apply(#) | #.call(null)", "#([$])"],
  m: [
    "new Map([[0, $]]) | new Map().set(0, $) | new Map(#)",
    "#.get(0) | [...#.values()][0] | [...#][0][1]",
    "#.set(0, $)",
  ],
  l: [
    "({ v: $, get() { return this.v; }, write(v) { this.v = v; } })",
    "#.get() | #.v",
    "#.write($) | #.get = hold($)",
  ],
  c: ["new Box($) | new Crate($) | #.copy()", "#.v | #.read() | #.seen", "#.v = $ | #.write($)"],
};
const HELPERS = `const same = v => v, wrap = v => ({ v }), all = (...l) => l, apply = (f, v) => f(v), put = (l, v) => l.push(v);
const assign = (o, v) => { o.v = v; }, hold = v => w => (w ? (v = w[0]) : v), tie = o => ((o.ring = () => o), o);
const first = l => { for (const v of l) return v; }, swap = (a, b, n) => (n ? swap(b, a, n - 1) : a);
const each = function* (l) { for (const v of l) yield v; };
class Box { constructor(v) { this.v = v; } read() { return this.v; } write(v) { this.v = v; } get seen() { return this.v; } copy() { return new Box(this.v); } }
class Crate extends Box { more = []; write(v) { this.more.push(this.v); this.v = v; } }`;

export function lender(seed: number, groups: number) {
  const below = (n: number) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 8) % n;
  const pick = <T>(all: ArrayLike<T>) => all[below(all.length)];
  const text = ["let sum = 0, tick = 0; const later = [], see = n => void (sum = (Math.imul(sum, 31) + n) | 0);"];
  for (let group = 0, names = 0; group < groups; group++) {
    const types = [pick("nns")];
    while (types.length < 5) types.push(pick("oooaaafmcl") + pick(types.slice(-2)));
    const functions: [name: string, result: string, ...params: string[]][] = [];
    let scope: [string, string][] = [];
    const fill = (type: string, part: number, depth: number, given?: string): string =>
      pick(CONTAINERS[type[0]][part].split(" | ").slice(0, depth < 0 ? 1 : 99)).replace(/[#$]/g, c =>
        c === "#" ? (given ?? value(type, depth - 1)) : value(type.slice(1), depth - 1),
      );
    function value(type: string, depth: number): string {
      const [known, outer, callee] = [
        pick(scope.filter(v => v[1] === type)),
        pick(types.filter(t => t.slice(1) === type)),
        pick(functions.filter(f => f[1] === type)),
      ];
      const [way, other] = [depth < 0 ? -1 : below(10), () => value(type, depth - 1)];
      if (known && way < 3 && below(5)) return known[0];
      if (outer && (way === 3 || way === 4)) return fill(outer, 1, depth);
      if (callee && (way === 5 || way === 6))
        return callee[0] + "(" + callee.slice(2).map(t => value(t, depth - 1)) + ")";
      if (way === 7)
        return pick(["(tick & 1 ? # : #)", "same(#)", "swap(#, #, tick & 3)", "apply(() => #)"]).replaceAll("#", other);
      if (type === "s")
        return depth < 0
          ? "('a text that is long enough for a view ' + tick++)"
          : pick([
              "#.slice(1)",
              "(# + #).slice(-70)",
              "#.trim()",
              "#.split('!')[0]",
              "[#].join()",
              "(# + '')",
              "#.toUpperCase()",
              "JSON.stringify([#.slice(-900), #.slice(-90).repeat(9)])",
              "['-'.repeat(300), #.slice(-900)].join('é€')",
              "('='.repeat(300) + #.slice(-900))",
              "/.*/.exec(#)[0]",
            ]).replaceAll("#", other);
      return type === "n" ? "(tick++)" : fill(type, 0, depth);
    }
    const digest = (code: string, type: string): string =>
      type === "n"
        ? code
        : type === "s"
          ? "(s => { let h = 0; for (let k = s.length; k > 0; k -= 1 + (s.length - k >> 2)) h = (3 * h + s.charCodeAt(k - 1)) | 0; return h; })(" +
            code +
            ")"
          : digest(fill(type, 1, -1, code), type.slice(1));
    function block(depth: number, result?: string, isAsync = false): string {
      const [before, lines] = [scope.length, [] as string[]];
      for (let n = 1 + below(4); n--;) {
        const [way, type, known, name] = [below(14), pick(types.slice(1)), pick(scope), "v" + names++];
        if (way < 2 && depth)
          lines.push(
            pick([
              "for (let k = 0; k < 2; k++) #",
              "if (tick & 2) #",
              "[1, 2].forEach(() => #)",
              "(() => #)()",
              "[1, 2].filter(() => #)",
              "try { #; if (tick & 1) throw 0; } catch #",
            ]).replaceAll("#", () => block(depth - 1)),
          );
        else if (way < 4 && known) lines.push(known[0] + " = " + value(known[1], 1));
        else if (way < 8) lines.push(fill(type, 2, 2));
        else if (way === 8 && below(2))
          lines.push("{ const v = " + value(type, 1) + "; later.push(() => " + digest("v", type) + "); }");
        else (lines.push("let " + name + " = " + value(type, 2)), scope.push([name, type]));
        if (isAsync && below(2)) lines.push("await 0");
      }
      for (const [name, type] of scope) if (below(3)) lines.push("see(" + digest(name, type) + ")");
      if (result) lines.push("return " + value(result, 1));
      scope.length = before;
      return "{ " + lines.join(";\n") + "; }";
    }
    const code = [HELPERS];
    for (let n = 0; n < 4; n++) {
      scope = Array.from({ length: below(3) }, () => ["v" + names++, pick(types)]);
      const [name, result] = ["f" + names++, pick(types)];
      code.push("function " + name + "(" + scope.map(v => v[0]) + ") " + block(1, result));
      functions.push([name, result, ...scope.map(v => v[1])]);
    }
    scope = [];
    code.push("function main() " + block(2), "async function task() " + block(1, undefined, true));
    code.push(
      "for (let n = 0; n < 100; n++) main(), await task();",
      "for (const f of later.splice(0)) see(f());",
      "console.log(" + group + ", sum); sum = tick = 0;",
    );
    text.push(
      code
        .join("\n")
        .replace(
          /(?<![\w)\]]\.)\b(same|wrap|all|apply|put|assign|hold|tie|first|swap|each|Box|Crate|main|task)\b/g,
          "$1_" + group,
        ),
    );
  }
  return text.join("\n");
}
if (import.meta.main) console.log(lender(+process.argv[2], +process.argv[3]));
