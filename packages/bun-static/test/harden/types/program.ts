// What the generators of this directory share. A case is a text that defines "run§", and adds what it sees to "out".

export type Random = ReturnType<typeof randomOf>;
export function randomOf(seed: number) {
  let state = Bun.hash.xxHash32(`${seed}`) | 0;
  function next() {
    let x = (state = (state + 0x6d2b79f5) | 0);
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  }
  const below = (limit: number) => Math.floor(next() * limit);
  return { next, below, pick: <T>(list: T[]) => list[below(list.length)], chance: (share: number) => next() < share };
}
export const formsOf = (text: string) => text.trim().split(/\s*[¦\n]\s*/);
/** Leaves one of each «a|b». */
export const choose = ({ pick }: Random, form: string) => form.replace(/«(.*?)»/g, (_, all) => pick(all.split("|")));
export const sectionsOf = (text: string): Record<string, string[]> =>
  Object.fromEntries(
    text
      .replace(/^#.*/gm, "")
      .split(/^\[(?=\w[\w ]+\]$)/m)
      .slice(1)
      .map(section => [section.split("]")[0], formsOf(section.slice(section.indexOf("\n")))]),
  );

/** Code that the solver cannot follow, since it has been thrown. */
export const FAR = `const far = (() => { try { throw {
  hide: x => x,
  isOwn: x => typeof x === "object" ? !!x && !Object.hasOwn(x, "constructor") && !(Symbol.toStringTag in x && !(x instanceof Map || x instanceof Set || x instanceof Promise || x instanceof Iterator && !Object.hasOwn(x, Symbol.toStringTag))) : false,
  walk(x, depth = 3) {
    if (!depth-- || Object(x) !== x) return;
    const all = [], add = f => { try { all.push(f()); } catch {} };
    if (typeof x === "function") add(() => x(1n, 1n)), add(() => new x(1n));
    else if (x !== Object.prototype && x !== globalThis) add(() => Object.getPrototypeOf(x).p), add(() => x.next(1n)), add(() => x.forEach((v, k) => all.push(v, k))), add(() => x.then(v => this.walk(v, depth), v => this.walk(v, depth)) && 0);
    for (const key of ["p", "q", "r", "0", "1", "value", "default", "prototype"]) add(() => x[key]);
    for (const part of all) this.walk(part, depth);
  },
  spoil(x) {
    if (!this.isOwn(x)) return;
    for (const f of [() => x.set(1, 1n), () => x.add(1n), () => delete x.p, () => x.q = 1n, () => x[0] = 1n, () => x.r = x.s = x.t = x.u = 1n]) try { f(); } catch {}
  },
  spy: x => new Proxy(x, Object.fromEntries(Object.getOwnPropertyNames(Reflect).map(name => [name, (o, a, b, c) => (typeof a?.[0], typeof b?.[0], Reflect[name](o, a, b, c))]))),
}; } catch (all) { return all; } })();`;

export async function bundle(files: Record<string, string>) {
  const text = await (await Bun.build({ entrypoints: ["/main.js"], files })).outputs[0].text();
  const at = text.search(/^\/\/ /m);
  return { helpers: text.slice(0, at), rest: text.slice(at) };
}
let helpers: string | undefined;
/** As the bundler spells them, which is how the solver knows them. */
export async function bundlerHelpers() {
  const files = {
    "/main.js": 'import a from "/a.cjs"; console.log(a, require("/b.js"));',
    "/a.cjs": "module.exports = process;",
    "/b.js": 'export let b; export * from "/a.cjs";',
  };
  return (helpers ??= (await bundle(files)).helpers);
}

const PATH = "join normalize basename dirname extname isAbsolute parse resolve relative".split(" ");
/** One function for all cases would let their objects escape. Nor may it seem to convert one, which would hide a conversion that the solver misses. */
const SEE = `function see§(x) { out += (typeof x === "string" ? x.length < 9 && x : typeof x === "number" ? x || 1 / x : x === null ? "0!" : x === true ? "1!" : typeof x) + " "; }`;
/** Its arguments are the first case, 0 for the training, and where to end. It prints a line for each case. Case -1 is the canary. */
export async function programOf(cases: string[], rounds: number[], isSloppy: boolean) {
  const names = (as: string) => PATH.map(name => `${name}${as} path_${name}`);
  const imports = isSloppy
    ? `const { ${names(":")} } = require("node:path");`
    : `import { ${names(" as")} } from "node:path";`;
  return `${cases.some(text => text.includes("PATH.")) ? imports : isSloppy ? "module.exports = 0;" : "export {};"}
${await bundlerHelpers()}
let out = "", fuel = 1e5, late = false, zero = 0, none = "";
function tick() { if (--fuel < 0) throw 0; }
function canary(x) { return x; }
${FAR}
${cases.some(text => text.includes("sweep(")) ? (await import("./atoms")).SWEEP : ""}
${cases.map((text, n) => `${text.includes("see§") ? SEE + "\n" : ""}${text}`.replaceAll("§", `${n}`).replaceAll("PATH.", "path_")).join("\n\n")}

process.on("unhandledRejection", () => {}).on("uncaughtException", () => (out += "uncaught "));
(async ([from, isTest, to]) => {
  if (from < 0) return far.hide(canary)(far);
  (zero = from >> 30), (none = "s".slice(1 + zero));
  for (const [run, rounds] of far.hide([${cases.map((_, n) => `[run${n}, ${rounds[n]}]`)}]).slice(from, to)) {
    for (let n = 0; n < (isTest ? 4 : rounds); n++) {
      /s/.exec("s" + none), (fuel = 30), (late = !!isTest && n % 3 > 0), (out = isTest && n ? out + "| " : "");
      try {
        const result = run(n)?.catch(error => (out += "rejects " + (error instanceof Error)));
        if (result || isTest) for (let k = 0; k < 40; k++) await 0;
      } catch (error) {
        out += "throws " + (error instanceof Error);
      }
    }
    // What is still running would write to the next line.
    for (let seen, n = 0; isTest && n < 50 && seen !== (seen = out.length - fuel); n++) for (let k = 0; k < 40; k++) await 0;
    console.log((isTest ? out.replace(/[\\0-\\x1f]/g, "?") : ""));
  }
})(process.argv.slice(2).map(Number));
`;
}
