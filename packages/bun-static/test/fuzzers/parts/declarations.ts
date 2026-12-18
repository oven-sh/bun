// Random modules, whose declarations wait for their first use or are evaluated during the build.
// A sealed program may only differ from Bun where it breaks the rule of README.md, and --verify-prebuilt has to find that.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, counts, firstDifference, run, scratch } from "./batch";
import { randomFrom } from "./programs";

/** A module imports from those with lower numbers. The name of a variable ends in `_$`. */
type Line = { module: number; text: string; name?: string };
interface Graph {
  seed: number;
  lines: Line[];
  /** The modules that each run loads. */
  orders: number[][];
}

const split = (text: string) => text.trim().split(/\s*[¦\n]\s*/);
/** @kind is a variable or a new value, and #kind a variable if there is one. */
const VALUES: Record<string, string[]> = {
  prim: split(`
    1 ¦ "a" ¦ -0 ¦ null ¦ !0 ¦ 2.5 ¦ "b" ¦ @prim + @prim ¦ \`\${@prim}-\` ¦ typeof @any ¦ @any === #any ¦ [@prim, 2].join(@prim) ¦ #pattern.source ¦ @prim || @prim
    #list.length ¦ #map.size ¦ #set.has(@any) ¦ #counter() ¦ #pattern.test("aab") ¦ #pattern.lastIndex ¦ #steps.next().done ¦ #bytes[0] ¦ #weak.has(#object) ¦ "x" in #object
    Object.keys(#object).join() ¦ Object.isFrozen(#object) ¦ #object instanceof #class ¦ #date.getTime() ¦ String(@prim).repeat(30).slice(2) ¦ #class.count ¦ #list.push(@any) ¦ #bytes[0]++`),
  any: split(`
    @prim ¦ @prim ¦ @object ¦ @list ¦ @map ¦ @factory ¦ Symbol("t") ¦ Symbol.for("t") ¦ 10n ** 20n ¦ #object.x ¦ #object.y ¦ #list[0] ¦ #list.at(-1) ¦ #map.get(@any) ¦ #weak.get(#object)
    #factory(@any) ¦ #factory(@any) ¦ #factory.x ¦ #class.x ¦ #steps.next().value ¦ @prim ? @any : @any ¦ @any ?? @any ¦ #list.pop() ¦ (@change, @any) ¦ #object.read?.() ¦ #object.own?.(@any)`),
  list: split(`
    [] ¦ [1, 2] ¦ [@any, @any] ¦ [, @any] ¦ [...#list] ¦ [...#map] ¦ [...#set] ¦ #list.map(#factory) ¦ Object.entries(#object) ¦ Object.freeze([@any]) ¦ #list.concat(@any) ¦ "aab".match(RegExp(#pattern, "g")) ?? []`),
  object: split(`
    {} ¦ { x: @any } ¦ { x: @prim, y: @any } ¦ { [@prim]: @any } ¦ { ...#object, y: @any } ¦ { __proto__: #object } ¦ { get x() { return @any; } } ¦ { read: () => @any } ¦ new #class(@any) ¦ new #class(@prim)
    Object.freeze({ x: @any }) ¦ Object.assign(#object, { y: @any }) ¦ Object.create(null) ¦ #class.prototype ¦ new Proxy(#object, {}) ¦ new WeakRef(#object).deref() ¦ { set y(v) { @change; } } ¦ JSON.parse('{"x":[1]}')`),
  map: split(`new Map() ¦ new Map([[@any, @any], [1, 2]]) ¦ new Map(#map) ¦ #map.set(@any, @any)`),
  set: split(`new Set() ¦ new Set([@any, @prim]) ¦ new Set(#list) ¦ #set.add(@any)`),
  weak: split(`new WeakMap() ¦ new WeakMap([[#object, @any]]) ¦ new WeakMap([[@any, 1]])`),
  bytes: split(
    `new Uint8Array(2) ¦ new Float64Array([@prim]) ¦ #bytes.subarray(0) ¦ #bytes.slice() ¦ new Uint8Array(#bytes.buffer)`,
  ),
  date: split(`new Date(5) ¦ new Date(#date)`),
  pattern: split(`/a/ ¦ /a/g ¦ /(a)b?/y ¦ new RegExp("a|" + #pattern.source, "g") ¦ RegExp(#pattern)`),
  steps: split(
    `[1, 2, 3].values() ¦ #list.values() ¦ #map.keys() ¦ #set.values() ¦ (function* (n) { for (;;) yield [n++, @any]; })(0) ¦ "aaa".matchAll(/a/g)`,
  ),
  counter: split(
    `(n => () => n++)(0) ¦ [0].map(n => () => n++)[0] ¦ (o => () => o.n++)({ n: 0 }) ¦ function f() { return (f.n = (f.n ?? 0) + 1); } ¦ [].push.bind(#list, 1)`,
  ),
  factory: split(`
    a => a ¦ a => ({ x: a, y: @any }) ¦ (a, b = @any) => [a, b] ¦ function (a) { const f = () => a; f.x = @any; return f; } ¦ () => @any ¦ a => (@change, a) ¦ #factory.bind(null, @any)
    (kept => a => (kept ??= [a]))() ¦ (m => a => m.get(a) ?? (m.set(a, [m.size]), 0))(new Map()) ¦ function () { return arguments.length; } ¦ a => #list.push(a)`),
  class: split(`
    class {} ¦ class { constructor(a) { this.x = a; this.y = @any; } } ¦ class { x = @any; static x = @any; } ¦ class extends #class { y = @any; } ¦ class C { static count = 0; x = C.count++; }
    class { %p = @any; own(a) { const b = this.%p; this.%p = a; return b; } read() { return this.%p; } } ¦ class { static { this.x = @any; } } ¦ class { get x() { return 1; } constructor(a) { this.x = a; } }
    function (a) { this.x = a; } ¦ class { constructor() { #list.push(this); } } ¦ class C { static %n = 0; static get count() { return C.%n++; } }`),
  change: split(`
    #list.push(1) ¦ #list.push(@any) ¦ #list.length = 0 ¦ #list[0] = @any ¦ #list.reverse() ¦ #object.x = @any ¦ #object.y = @any ¦ delete #object.x ¦ Object.freeze(#object) ¦ Object.setPrototypeOf(#object, { x: @any })
    Object.defineProperty(#object, "x", { enumerable: false }) ¦ #map.set(@any, @any) ¦ #map.delete(1) ¦ #map.clear() ¦ #set.add(@any) ¦ #weak.set(#object, @any) ¦ #weak.delete(#object) ¦ #bytes[0] = 7 ¦ #date.setTime(9)
    #pattern.lastIndex = 1 ¦ #counter() ¦ #steps.next() ¦ #factory(@any) ¦ #factory.x = @any ¦ #class.x = @any ¦ #class.prototype.y = @any ¦ #object.own?.(@any) ¦ new #class(@any)`),
};

const CHANGES = /\.(push|pop|set|add|assign|own)\b|@change/;

export function graphOf(seed: number): Graph {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const kinds = Object.keys(VALUES).filter(kind => kind !== "change" && (kind === "any" || random() < 0.4));
  const [lines, variables] = [[] as Line[], [] as string[][]];
  function expand(text: string, depth = 0): string {
    return text.replace(/([@#])(\w+)/g, (_, sign, kind) => {
      const known = pick(variables.filter(v => kind === "any" || v[1] === kind));
      if (known && (sign === "#" || (depth && random() < 0.5))) return known[0];
      const has = (p: string) => [...p.matchAll(/#(\w+)/g)].every(m => variables.some(v => v[1] === m[1]));
      const options = VALUES[kind].filter((p, n) => !n || (depth < 3 && has(p) && (mayChange || !CHANGES.test(p))));
      return `(${expand(pick(options), depth + 1)})`;
    });
  }
  const [modules, effects, outside] = [pick([2, 3, 5]), pick([0, 0, 0.2]), pick([0, 0.1])];
  // Verifying does not see what a declaration stores in the object of an earlier one.
  let mayChange = !effects;
  for (let module = 0; module < modules; module++)
    for (let count = pick([1, 3, 6]); count--;) {
      const [name, kind, form] = [`v${lines.length}_$`, pick([...kinds, "any", "prim"]), random()];
      const add = (text: string, name?: string) =>
        lines.push({ module, name, text: expand(text).replaceAll("%", "#") });
      if (random() < effects) {
        mayChange = true;
        add(pick(["@change;", "@change;", "if (process.argv[2] > 0) @change;", "for (const n of [1, 2]) @change;"]));
        mayChange = false;
        continue;
      }
      if (random() < outside) add(`export const ${name} = process.argv[2] > 0 ? @${kind} : @${kind};`, name);
      else if (kind === "factory" && form < 0.4)
        add(`export function ${name}(a) { ${pick(["", "", mayChange ? "@change;" : ""])} return [a, @any]; }`, name);
      else if (form < 0.1) add(`export const [${name} = @${kind}] = [${pick(["", "@" + kind])}];`, name);
      else if (form < 0.2) {
        add(`export let ${name} = @${kind};`, name);
        const setter = `v${lines.length}_$`;
        add(`export const ${setter} = a => (${name} = @${kind});`, setter);
        variables.push([setter, "factory"]);
      } else add(`export ${pick(["const", "const", "let", "var"])} ${name} = @${kind};`, name);
      variables.push([name, kind]);
    }
  const order = () => Array.from({ length: pick([1, 2, 4]) }, () => Math.floor(random() * modules));
  return { seed, lines, orders: [order(), order(), order()] };
}

const ENTRY = `
function look(x) {
  try {
    if (typeof x === "function") return [x.x, x.count, x.prototype?.y, /^(class|function ?.a. . *this)/.test(x) ? new x(1) : x(1)];
    return [x, x?.x, x?.y, x?.lastIndex, x?.next?.(), x?.read?.(), x instanceof Date && +x, Object.isFrozen(x)];
  } catch (e) {
    return caught(e);
  }
}
for (const orders of graphs) {
  [trace, known] = ["", new Map()];
  const loaded = [];
  for (const load of orders[process.argv[2]]) await load().then(m => loaded.push(m), e => log(caught(e)));
  for (const m of loaded) for (const name of Object.keys(m).sort()) ((trace += name.split("_")[0] + "="), log(look(m[name])));
  console.log(trace);
}`;
const usedBy = (text: string) => new Set(text.match(/v\d+_\$/g));

/** Returns what is wrong with each graph. */
async function compare(graphs: Graph[], flags: string[], isMinified: boolean) {
  using directory = scratch();
  const [entry, exe, mismatches] = ["main.mjs", "exe", "mismatches"].map(directory.file);
  const loaders = graphs.map(({ lines, orders }, n) => {
    for (let module = 0; module < 5; module++) {
      const text = lines.flatMap(l => (l.module === module ? l.text + "\n" : [])).join("");
      const imported = lines.filter(l => l.module !== module && usedBy(text).has(l.name!));
      const imports = imported.map(l => `import { ${l.name} } from "./m${n}-${l.module}.mjs";\n`).join("");
      writeFileSync(directory.file(`m${n}-${module}.mjs`), (imports + text + "export {};").replaceAll("_$", "_" + n));
    }
    return `[${orders.map(order => `[${order.map(module => `() => import("./m${n}-${module}.mjs")`)}]`)}]`;
  });
  const harness = readFileSync(join(import.meta.dir, "harness.js"), "utf8");
  writeFileSync(
    entry,
    `${harness.slice(0, harness.indexOf("const mark"))}const graphs = [${loaders.join(",\n")}];${ENTRY}`,
  );
  const isSealed = flags.includes("--sealed");
  if (flags.includes("--no-bundle")) {
    const { outputs } = await Bun.build({ entrypoints: [entry], target: "bun", minify: { syntax: isMinified } });
    writeFileSync(entry, await outputs[0].text());
  }
  const error =
    (await build(entry, exe, flags, true)) ||
    (isSealed && (await build(entry, exe + "2", [...flags, "--verify-prebuilt"], true)));
  if (error) throw new Error(error);
  const wrong = new Map<number, string>();
  for (const order of ["0", "1", "2"]) {
    const linesOf = async (...cmd: string[]) => {
      const { out, errors, code } = await run([...cmd, order], { BUN_STATIC_MISMATCHES: mismatches + order });
      return (out + (code ? `!${code} ${errors.slice(0, 300).replaceAll("\n", " ")}` : "")).split("\n");
    };
    const [expected, actual] = [await linesOf(process.execPath, entry), await linesOf(exe)];
    const verified = isSealed ? await linesOf(exe + "2") : [];
    const excuses = existsSync(mismatches + order) ? readFileSync(mismatches + order, "utf8") : "";
    for (const [n, line] of expected.slice(0, -1).entries()) {
      const isExcused = new RegExp(`_${n}\\b`).test(excuses);
      counts.rounds++;
      if (isExcused) counts.disputed++;
      if ((verified[n] ?? line) !== line) wrong.set(n, `${order}, verifying\n${firstDifference(line, verified[n])}`);
      else if ((actual[n] ?? line) !== line && (!isExcused || actual[n][0] === "!"))
        wrong.set(n, `${order}\n${firstDifference(line, actual[n])}`);
    }
  }
  return wrong;
}

function* smaller(graph: Graph): Generator<Graph> {
  for (const line of graph.lines) {
    const gone = new Set([line.name]);
    const stays = (l: Line) => (l !== line && usedBy(l.text).isDisjointFrom(gone)) || !gone.add(l.name);
    yield { ...graph, lines: graph.lines.filter(stays) };
    const needed = usedBy(line.text);
    const isNeeded = (l: Line) =>
      l === line || (needed.has(l.name!) && (usedBy(l.text).forEach(v => needed.add(v)), true));
    yield { ...graph, lines: graph.lines.toReversed().filter(isNeeded).reverse() };
  }
}

/** Returns the findings, of which the first few are made small. */
export async function fuzzDeclarations(seed: number, flags: string[]) {
  const graphs = Array.from({ length: 400 }, (_, n) => graphOf(seed * 400 + n));
  const found = Array.from(await compare(graphs, flags, seed % 2 > 0), ([n, detail]) => ({ graph: graphs[n], detail }));
  counts.cases += graphs.length;
  found.sort((a, b) => a.graph.lines.length - b.graph.lines.length);
  for (let [steps, open] = [0, found.slice(0, 8)]; open.length && steps < 6; steps++) {
    const tries = open.flatMap(f => Array.from(smaller(f.graph), graph => ({ f, graph })));
    open = [];
    for (const [n, detail] of await compare(
      tries.map(t => t.graph),
      flags,
      seed % 2 > 0,
    )) {
      const { f, graph } = tries[n];
      if (graph.lines.length >= f.graph.lines.length) continue;
      Object.assign(f, { graph, detail });
      if (!open.includes(f)) open.push(f);
    }
  }
  return found.map(({ graph: { seed, lines, orders }, detail }) => {
    const text = lines.map(l => `${l.module}: ${l.text.replace("export ", "").replaceAll("_$", "")}`).join("\n");
    return { seed, text: `${flags.join(" ")} loads ${orders[+detail[0]]} in run ${detail}\n${text}\n` };
  });
}
