import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { bunEnv, isASAN, isCI, isDebug, isWindows, tempDir } from "harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BundlerTestInput, BundlerTestRunOptions, itBundled as itBundledBase } from "./expectBundled";

// `bun build --compile --bytecode --format=esm` embeds a pre-resolved module graph that JSC's loader consumes instead
// of resolving every import by name at startup. These cases pin ES module linking semantics (cycles, live bindings,
// star exports, namespaces, TLA, CJS interop) for compiled executables: each executable runs with the graph in use,
// with the graph cross-checked against the specification's ResolveExport, and with the graph disabled, and all three
// must print the same thing and nothing on stderr. Without --splitting the bundle is one module record, so only the
// entry's own record (its exports, TLA and import.meta flags, dynamic-import roots) comes from the graph; the
// +splitting variants make every listed entry and every import() target a chunk of its own whose bindings are wired
// across records. GeneratedGraph+splitting also checks the loader log to prove the graph, not by-name resolution,
// linked the chunks.
const itBundled = (id: string, opts: BundlerTestInput) => itBundledBase(id, { backend: "cli", ...opts });

type LoaderMode = "graph" | "graph+validate" | "by-name";
const loaderModes: { mode: LoaderMode; env: Record<string, string> }[] = [
  { mode: "graph", env: {} },
  { mode: "graph+validate", env: { BUN_JSC_validatePrelinkedModuleInfo: "1" } },
  { mode: "by-name", env: { BUN_JSC_usePrelinkedModuleInfo: "0" } },
];

// Windows looks up a new executable's reputation inside its first CreateProcess (seconds under Smart App Control), and
// Bun.spawn makes that call on the JS thread, where it stalls every other case in flight. Started through cmd.exe, the
// wait is cmd.exe's. expectBundled puts bunArgs in front of the executable's path.
const launcher = isWindows ? ["cmd.exe", "/d", "/c"] : [];

function eachMode(run: (mode: LoaderMode) => BundlerTestRunOptions): BundlerTestRunOptions[] {
  return loaderModes.map(({ mode, env }) => {
    const options = run(mode);
    return { ...options, bunArgs: launcher, env: { ...options.env, ...env } };
  });
}

// An executable's module table: its rows (`CompiledModuleGraphFile`, 52 bytes each), and the flags word.
function moduleTable(outfile: string) {
  const file = readFileSync(outfile);
  const trailer = file.lastIndexOf("\n---- Bun! ----\n", undefined as any, "latin1");
  expect(trailer).toBeGreaterThan(0);
  // `Offsets { byte_count: usize, modules_ptr: StringPointer, entry_point_id: u32, compile_exec_argv_ptr: StringPointer, flags: u32 }`
  const offsets = trailer - 32;
  const base = offsets - Number(file.readBigUInt64LE(offsets));
  const modules = { offset: file.readUInt32LE(offsets + 8), length: file.readUInt32LE(offsets + 12) };
  const flags = file.readUInt32LE(offsets + 28);
  return { modules, flags, u8: (at: number) => file[base + at], u32: (at: number) => file.readUInt32LE(base + at) };
}

// An executable's pre-resolved module graph: where it starts, and its header words. null without a graph.
function prelinkedGraph(outfile: string) {
  const { modules, flags, u32 } = moduleTable(outfile);
  if (!(flags & (1 << 11))) return null; // Flags::HAS_PRELINKED_MODULE_GRAPH
  // Records chained after the module table, in `Flags` bit order, up to the graph's `StringPointer`.
  let at = modules.offset + modules.length;
  if (flags & (1 << 5)) at += (modules.length / 52) * 4; // source hashes
  if (flags & (1 << 6)) at += 4 + u32(at) * 12; // builtin bytecode
  if (flags & (1 << 7)) at += 8; // bytecode string table
  if (flags & (1 << 8)) at += 4; // startup module count
  if (flags & (1 << 9)) at += 8; // module_info string table
  const graph = u32(at);
  const header = (word: number) => u32(graph + word * 4);
  // "PLMG"; anything else means the layout above is stale.
  expect(header(0)).toBe(0x474d4c50);
  // Flags::HAS_LINKED_BYTECODE_PAYLOAD: every chunk's bytecode is one payload, as an order file makes it.
  return { u32, graph, header, linkedPayload: (flags & (1 << 13)) !== 0 };
}

// What an executable's pre-resolved module graph holds for its requests: how many each module has, and the request
// index each import entry packs into its upper 16 bits (`PrelinkedModuleGraph::KindBits`). null without a graph.
function prelinkedRequests(outfile: string) {
  const found = prelinkedGraph(outfile);
  if (!found) return null;
  const { u32, graph, header } = found;
  const [moduleCount, importCount, modulesOffset, importsOffset] = [header(3), header(5), header(8), header(10)];
  return {
    requestCounts: Array.from({ length: moduleCount }, (_, i) => u32(graph + modulesOffset + i * 40 + 12)),
    importRequests: Array.from({ length: importCount }, (_, i) => u32(graph + importsOffset + i * 24 + 8) >>> 16),
  };
}

// What the graph's record of each module says of the module's code (`PrelinkedModuleGraph::Module::Flags`): that it
// uses `import.meta`, and that it awaits at the top level. Sorted: which chunk is which module is not pinned here.
function prelinkedModuleFeatures(outfile: string) {
  const found = prelinkedGraph(outfile);
  if (!found) return null;
  const { u32, graph, header, linkedPayload } = found;
  const [moduleCount, modulesOffset] = [header(3), header(8)];
  const modules = Array.from({ length: moduleCount }, (_, i) => u32(graph + modulesOffset + i * 40 + 4) & 0b101)
    .sort((a, b) => a - b)
    .map(flags => ({ importMeta: (flags & 0b001) !== 0, topLevelAwait: (flags & 0b100) !== 0 }));
  return { linkedPayload, modules };
}

// The record of each module that has one of its own, which is every chunk with bytecode when there is no graph: the
// module_info body of its row (`analyze_transpiled_module::Body`). Its first byte has the flags of
// `prelinkedModuleFeatures`, and the word at byte 4 is the number of requests.
function moduleInfoBodies(outfile: string) {
  const { modules, u8, u32 } = moduleTable(outfile);
  const bodies: { requests: number; importMeta: boolean; topLevelAwait: boolean }[] = [];
  for (let row = modules.offset; row < modules.offset + modules.length; row += 52) {
    const [body, length] = [u32(row + 32), u32(row + 36)];
    if (length === 0) continue;
    const flags = u8(body);
    bodies.push({ requests: u32(body + 4), importMeta: (flags & 0b001) !== 0, topLevelAwait: (flags & 0b100) !== 0 });
  }
  return bodies;
}

// `requests` distinct external specifiers, "p0000" up: side-effect imports, then one named import. Byte writes into
// one Buffer keep this fast on debug builds, and itBundled writes a Buffer as is (a string goes through dedent()).
function requestLimitEntry(requests: number) {
  const hex = Buffer.from("0123456789abcdef");
  const line = 'import "p0000";\n';
  const digits = line.indexOf("0000");
  const last = requests - 1;
  const source = Buffer.alloc(last * line.length, line);
  for (let i = 0; i < last; i++) {
    const at = i * line.length + digits;
    source[at] = hex[i >> 12];
    source[at + 1] = hex[(i >> 8) & 15];
    source[at + 2] = hex[(i >> 4) & 15];
    source[at + 3] = hex[i & 15];
  }
  const tail = `import { last } from "p${last.toString(16).padStart(4, "0")}";\nconsole.log(last);\n`;
  return Buffer.concat([source, Buffer.from(tail)]);
}

type PerVariant<T> = T | ((splitting: boolean) => T);
const variant = <T>(v: PerVariant<T>, splitting: boolean): T => (typeof v === "function" ? (v as any)(splitting) : v);

interface GraphCase {
  files: PerVariant<Record<string, string>>;
  stdout: PerVariant<string>;
  /**
   * With splitting, every file listed here is also an entry point, so it gets a chunk (module record) of its own that
   * re-exports its bindings from the shared chunk. Of an import cycle only the module the main entry imports first is
   * listed (or loaded with import()): the shared chunk evaluates its modules in the order of the first root that
   * reaches them, as esbuild does, so a second root inside the cycle would run the cycle in a different order.
   */
  entries?: string[];
  /** Extra run options for the +splitting variant, per loader mode. */
  splitRun?: (mode: LoaderMode) => Partial<BundlerTestRunOptions>;
}

// Registers `compile/prelinked/<id>` (one chunk) and `compile/prelinked/<id>+splitting` (entries and dynamic imports
// become separate chunks that import each other's bindings).
function graphCase(id: string, c: GraphCase) {
  for (const splitting of [false, true]) {
    const entries = splitting && c.entries ? c.entries : undefined;
    itBundled(`compile/prelinked/${id}${splitting ? "+splitting" : ""}`, {
      compile: true,
      bytecode: true,
      format: "esm",
      splitting,
      files: variant(c.files, splitting),
      ...(entries ? { entryPointsRaw: entries.map(e => "./" + e.replace(/^\//, "")), outfile: "dist/out" } : {}),
      run: eachMode(mode => ({
        stdout: variant(c.stdout, splitting),
        stderr: "",
        ...(entries ? { file: "dist/out" } : {}),
        ...(splitting ? c.splitRun?.(mode) : {}),
      })),
    });
  }
}

// graphCase(), and the same program as `compile/prelinked/<id>+source[+splitting]`: an executable without --bytecode
// embeds no module graph, so its records are made from each chunk's source when it is loaded.
function bindingCase(id: string, c: GraphCase) {
  graphCase(id, c);
  for (const splitting of [false, true]) {
    const entries = splitting && c.entries ? c.entries : undefined;
    itBundled(`compile/prelinked/${id}+source${splitting ? "+splitting" : ""}`, {
      compile: true,
      format: "esm",
      splitting,
      files: variant(c.files, splitting),
      ...(entries ? { entryPointsRaw: entries.map(e => "./" + e.replace(/^\//, "")), outfile: "dist/out" } : {}),
      run: {
        stdout: variant(c.stdout, splitting),
        stderr: "",
        bunArgs: launcher,
        ...(entries ? { file: "dist/out" } : {}),
      },
    });
  }
}

describe.concurrent("bundler", () => {
  // Every case links an executable: `bun build --compile` copies the bun binary and writes it again with the bundle
  // patched in. The 20 links describe.concurrent would start at once ran CI out of memory in bundler_compile.test.ts,
  // so a case takes a slot first, in beforeEach, where its own timeout is not running yet. An ASAN or debug binary is
  // about a gigabyte and its link is bound by disk writeback, so those run one at a time.
  let freeSlots = isASAN || isDebug ? 1 : 3;
  const waiting: (() => void)[] = [];
  beforeEach(async () => {
    if (freeSlots > 0) freeSlots--;
    else await new Promise<void>(resolve => waiting.push(resolve));
  }, Infinity);
  afterEach(() => {
    const next = waiting.shift();
    if (next) next();
    else freeSlots++;
  });

  // (1) cycles: b evaluates before a (entry -> a -> b), calls a hoisted function of a while a is unevaluated, and
  // later reads a's live `counter` binding.
  bindingCase("CycleTwoModules", {
    files: {
      "/entry.ts": /* js */ `
        import { fromA, counter, bump } from "./a";
        import { fromB, readCounterFromB, bumpViaB } from "./b";
        console.log(fromA, "|", fromB, "|", counter, readCounterFromB());
        bump();
        bumpViaB();
        console.log(counter, readCounterFromB());
      `,
      "/a.ts": /* js */ `
        import { describeB } from "./b";
        export let counter = 0;
        export function bump() { counter++; }
        export function nameA() { return "A"; }
        export const fromA = "a sees " + describeB();
      `,
      "/b.ts": /* js */ `
        import { nameA, counter, bump } from "./a";
        export function describeB() { return "B(" + nameA() + ")"; }
        export const fromB = "b sees " + nameA();
        export function readCounterFromB() { return counter; }
        export function bumpViaB() { bump(); }
      `,
    },
    entries: ["/entry.ts", "/a.ts", "/b.ts"],
    stdout: "a sees B(A) | b sees A | 0 0\n2 2",
  });

  bindingCase("CycleThreeModules", {
    files: {
      "/entry.ts": /* js */ `
        import { a, order } from "./a";
        import { b } from "./b";
        import { c, setC } from "./c";
        console.log(order.join(">"), a, b, c);
        setC("C2");
        console.log(c, b);
        const na = await import("./a");
        console.log(na.a, na.order === order, na.lazyA());
      `,
      "/a.ts": /* js */ `
        import { b, order } from "./b";
        order.push("a");
        export const a = "a+" + b;
        export { order };
        export function lazyA() { return "A"; }
      `,
      "/b.ts": /* js */ `
        import { c, order } from "./c";
        order.push("b");
        export let b = "b+" + c;
        export { order };
      `,
      "/c.ts": /* js */ `
        import { lazyA } from "./a";
        export const order: string[] = ((globalThis as any).order ??= []);
        order.push("c");
        export let c = "c(" + lazyA() + ")";
        export function setC(v: string) { c = v; }
        export function readA() { return lazyA(); }
      `,
    },
    entries: ["/entry.ts", "/a.ts"],
    stdout: "c>b>a a+b+c(A) b+c(A) c(A)\nC2 b+c(A)\na+b+c(A) true A",
  });

  // (2) star exports. `x` is exported by both a and b, so it is ambiguous through star.js: the namespace omits it
  // and a static named import of it does not link.
  // In the splitting variant star.js is also loaded by path at run time, so JSC builds that namespace itself.
  bindingCase("StarExportConflict", {
    files: splitting => ({
      "/entry.ts": /* js */ `
        import * as ns from "./star.js";
        import { onlyA, onlyB, own } from "./star.js";
        const k = String.fromCharCode(120);
        console.log(JSON.stringify(Object.keys(ns)), k in ns, (ns as any)[k], onlyA, onlyB, own);
        ${
          splitting
            ? `const s = (x: string) => x;
        const dyn = await import(s("./star.js"));
        console.log(JSON.stringify(Object.keys(dyn)), k in dyn, dyn[k], dyn.onlyA, dyn[Symbol.toStringTag]);`
            : `console.log("-");`
        }
      `,
      "/a.js": /* js */ `export const x = "ax"; export const onlyA = "A";`,
      "/b.js": /* js */ `export const x = "bx"; export const onlyB = "B";`,
      "/star.js": /* js */ `export * from "./a.js"; export * from "./b.js"; export const own = "own";`,
    }),
    entries: ["/entry.ts", "/star.js"],
    stdout: splitting =>
      `["onlyA","onlyB","own"] false undefined A B own\n` +
      (splitting ? `["onlyA","onlyB","own"] false undefined A Module` : `-`),
  });

  itBundled("compile/prelinked/StarExportConflictNamedImport", {
    compile: true,
    bytecode: true,
    format: "esm",
    files: {
      "/entry.ts": /* js */ `
        import { x } from "./star.js";
        console.log(x);
      `,
      "/a.js": /* js */ `export const x = "ax";`,
      "/b.js": /* js */ `export const x = "bx";`,
      "/star.js": /* js */ `export * from "./a.js"; export * from "./b.js";`,
    },
    bundleErrors: { "/entry.ts": [`Ambiguous import "x" has multiple matching exports`] },
  });

  // `export *` from two modules without conflicts, `export * as ns`, `export { a as b } from`, and a re-export chain
  // three modules deep. With splitting each file is an entry chunk whose exports are indirect (imported from the shared
  // chunk and re-exported under the original names), and the runtime import() resolves through them.
  bindingCase("ReExports", {
    files: splitting => ({
      "/entry.ts": /* js */ `
        import * as star from "./star";
        import { one, two, both, nsOne, renamed, v3, setDeep } from "./star";
        console.log(JSON.stringify(Object.keys(star)));
        console.log(one, two, both(), nsOne.one, JSON.stringify(Object.keys(nsOne)), renamed, v3);
        setDeep("D2");
        console.log(v3, star.v3, nsOne === star.nsOne);
        ${
          splitting
            ? `const s = (x: string) => x;
        const [dStar, dTop] = await Promise.all([import(s("./star.ts")), import(s("./chain-top.ts"))]);
        console.log(JSON.stringify(Object.keys(dStar)), dStar.v3, dTop.v3, dStar.nsOne.one, dStar.renamed, dStar.nsOne === nsOne);`
            : `console.log("-");`
        }
      `,
      "/one.ts": /* js */ `export const one = 1; export const uno = "uno";`,
      "/two.ts": /* js */ `import { one } from "./one"; export const two = one + 1; export function both() { return one + two; }`,
      "/star.ts": /* js */ `
        export * from "./one";
        export * from "./two";
        export * as nsOne from "./one";
        export { uno as renamed } from "./one";
        export { v3, setDeep } from "./chain-top";
      `,
      "/chain-top.ts": /* js */ `export { v2 as v3, setDeep } from "./chain-mid";`,
      "/chain-mid.ts": /* js */ `export * from "./chain-low";`,
      "/chain-low.ts": /* js */ `export { deep as v2, setDeep } from "./chain-bottom";`,
      "/chain-bottom.ts": /* js */ `export let deep = "D1"; export function setDeep(v: string) { deep = v; }`,
    }),
    entries: ["/entry.ts", "/star.ts", "/one.ts", "/two.ts", "/chain-top.ts", "/chain-mid.ts"],
    stdout: splitting =>
      `["both","nsOne","one","renamed","setDeep","two","uno","v3"]\n` +
      `1 2 3 1 ["one","uno"] uno D1\n` +
      `D2 D2 true\n` +
      (splitting ? `["both","nsOne","one","renamed","setDeep","two","uno","v3"] D2 D2 1 uno true` : `-`),
  });

  // (3) namespace object: key order, a binding that does not exist, and the namespace of a chunk loaded by path.
  bindingCase("NamespaceImport", {
    files: splitting => ({
      "/entry.ts": /* js */ `
        import * as ns from "./lib";
        const missing = ["nope"][0];
        console.log(JSON.stringify(Object.keys(ns)), JSON.stringify(Object.getOwnPropertyNames(ns)));
        console.log(missing in ns, (ns as any)[missing], typeof ns.default, ns.zeta, ns.alpha(), typeof ns.Mid, new ns.Mid() instanceof ns.Mid);
        ${
          splitting
            ? `const s = (x: string) => x;
        const dyn = await import(s("./lib.ts"));
        console.log(JSON.stringify(Reflect.ownKeys(dyn).map(String)), missing in dyn, dyn[missing], dyn.default, dyn.Mid === ns.Mid);`
            : `console.log("-");`
        }
      `,
      "/lib.ts": /* js */ `
        export const zeta = "z";
        export function alpha() { return "a"; }
        export class Mid {}
        export default "dflt";
        export const équipe = "é";
      `,
    }),
    entries: ["/entry.ts", "/lib.ts"],
    stdout: splitting =>
      `["Mid","alpha","default","zeta","équipe"] ["Mid","alpha","default","zeta","équipe"]\n` +
      `false undefined string z a function true\n` +
      (splitting
        ? `["Mid","alpha","default","zeta","équipe","Symbol(Symbol.toStringTag)"] false undefined dflt true`
        : `-`),
  });

  // (4) default + named mixes; the entry's hoisted `export default function` is called by a cyclic importer before
  // the entry has evaluated.
  bindingCase("DefaultAndNamed", {
    files: {
      "/entry.ts": /* js */ `
        import greet, { named, aliased, also as viaAlso, default as viaDefault } from "./lib";
        import * as lib from "./lib";
        import { early } from "./helper";
        export default function hello() { return "hello"; }
        export const late = ["late"][0];
        console.log(greet("x"), named, aliased, viaAlso === greet, viaDefault === greet, lib.default === greet);
        console.log(early);
        const again = await import("./lib");
        console.log(again.default === greet, hello(), late, Object.keys(lib).join());
      `,
      "/lib.ts": /* js */ `
        export default function greet(who: string) { return "hi " + who; }
        export const named = "named";
        export { named as aliased, greet as also };
      `,
      "/helper.ts": /* js */ `
        import hello, { late } from "./entry";
        function tdz() { try { return String(late); } catch (e) { return (e as Error).constructor.name; } }
        export const early = hello() + " from helper, late=" + tdz();
      `,
    },
    entries: ["/entry.ts", "/lib.ts"],
    stdout:
      "hi x named named true true true\n" +
      "hello from helper, late=undefined\n" +
      "true hello late aliased,also,default,named",
  });

  // (5) dynamic import() of a module that is its own chunk and of one that is already statically imported.
  bindingCase("DynamicImport", {
    files: {
      "/entry.ts": /* js */ `
        import { shared, tick, ticks } from "./shared";
        console.log("entry", shared, ticks);
        const lazy = await import("./lazy");
        console.log(lazy.value, ticks, lazy.readTicks());
        const again = await import("./shared");
        tick();
        console.log(again.shared === shared, again.ticks, ticks, again === (await import("./shared")), lazy === (await import("./lazy")));
        const [l2, s2] = await Promise.all([import("./lazy2"), import("./shared")]);
        console.log(l2.value, s2.ticks);
      `,
      "/shared.ts": /* js */ `
        export const shared = "S";
        export let ticks = 0;
        export function tick() { ticks++; }
        console.log("shared evaluated");
      `,
      "/lazy.ts": /* js */ `
        import { shared, tick, ticks } from "./shared";
        tick();
        export const value = "lazy:" + shared;
        export function readTicks() { return ticks; }
        console.log("lazy evaluated");
      `,
      "/lazy2.ts": /* js */ `
        import { value as v1 } from "./lazy";
        import { tick } from "./shared";
        tick();
        export const value = "lazy2(" + v1 + ")";
      `,
    },
    entries: ["/entry.ts", "/shared.ts"],
    stdout: "shared evaluated\nentry S 0\nlazy evaluated\nlazy:S 1 1\ntrue 2 2 true true\nlazy2(lazy:S) 3",
  });

  // (6) top-level await in a dependency and in the entry; the sibling after the async dependency waits for it.
  bindingCase("TopLevelAwait", {
    files: {
      "/entry.ts": /* js */ `
        import { slow, log } from "./slow";
        import { fast } from "./fast";
        log.push("entry-start");
        const doubled = await new Promise<number>(r => setTimeout(() => r(slow * 2), 1));
        log.push("entry-end");
        console.log(slow, fast, doubled, log.join(">"));
      `,
      "/slow.ts": /* js */ `
        export const log: string[] = ((globalThis as any).log ??= []);
        log.push("slow-start");
        export const slow: number = await new Promise<number>(r => setTimeout(() => r(21), 2));
        log.push("slow-end");
      `,
      "/fast.ts": /* js */ `
        import { log, slow } from "./slow";
        log.push("fast");
        export const fast = "fast" + slow;
      `,
    },
    entries: ["/entry.ts", "/slow.ts", "/fast.ts"],
    stdout: "21 fast21 42 slow-start>slow-end>fast>entry-start>entry-end",
  });

  // (7) CommonJS required/imported from ESM and ESM required from CommonJS inside one executable.
  bindingCase("CjsEsmInterop", {
    files: {
      "/entry.ts": /* js */ `
        import cjs, { kind } from "./math.cjs";
        import * as nsCjs from "./math.cjs";
        import { esmValue } from "./esm-dep";
        const required = require("./math.cjs");
        const requiredEsm = require("./esm-dep");
        console.log(cjs.add(2, 3), kind, cjs.fromEsm, cjs.esmDefault, required === cjs, nsCjs.default === cjs, typeof nsCjs.add);
        console.log(esmValue, requiredEsm.esmValue, requiredEsm.default, Object.keys(requiredEsm).sort().join());
        const dyn = await import("./math.cjs");
        console.log(dyn.default === cjs, dyn.kind);
      `,
      "/math.cjs": /* js */ `
        const esm = require("./esm-dep");
        module.exports = { add(a, b) { return a + b; }, kind: "cjs", fromEsm: esm.esmValue, esmDefault: esm.default };
      `,
      "/esm-dep.ts": /* js */ `
        export const esmValue = "esm";
        export default "esm-default";
      `,
    },
    entries: ["/entry.ts", "/esm-dep.ts"],
    stdout: "5 cjs esm esm-default true true function\nesm esm esm-default default,esmValue\ntrue cjs",
  });

  // (8) import.meta inside the entry and inside a bundled dependency.
  graphCase("ImportMeta", {
    files: {
      "/entry.ts": /* js */ `
        import { depMeta } from "./dep";
        const show = (m: { url: string; path: string }) =>
          [m.url.startsWith("file://"), /[$~]bunfs|~BUN/i.test(m.path), m.url.endsWith(m.path.replaceAll("\\\\", "/").split("/").pop()!)].join();
        console.log(show(import.meta), import.meta.main);
        console.log(show(depMeta), depMeta.url === import.meta.url ? "same-chunk" : "other-chunk");
      `,
      "/dep.ts": /* js */ `
        export const depMeta = { url: import.meta.url, path: import.meta.path };
      `,
    },
    entries: ["/entry.ts", "/dep.ts"],
    // Without splitting dep.ts is inlined into the entry chunk; with it, its code lands in the chunk both entry
    // points share.
    stdout: splitting => "true,true,true true\ntrue,true,true " + (splitting ? "other-chunk" : "same-chunk"),
  });

  // (9) a generated 60-module graph (each module imports three later ones, every fourth star-exports the module four
  // on so those chain, every sixth re-exports one binding with `export { as }`) checked against a checksum computed
  // here. With splitting this is 121 chunks and 63 module records at run time.
  {
    const N = 60;
    const deps = (i: number) => [i + 1, i + 5, i + 17].filter(j => j < N);
    const starOf = (i: number) => (i % 4 === 0 && i + 4 < N ? i + 4 : undefined);
    const value: number[] = [];
    for (let i = N - 1; i >= 0; i--) {
      const [a = 0, b = 0, c = 0] = deps(i).map(j => value[j]);
      value[i] = (i + 1 + a * 3 + b * 5 + c * 7) % 1000003;
    }
    const exportsOf = (i: number): Set<string> => {
      const names = new Set([`v${i}`]);
      const d = deps(i);
      if (starOf(i) !== undefined) for (const n of exportsOf(starOf(i)!)) names.add(n);
      if (i % 6 === 0 && d[1] !== undefined) names.add(`r${i}`);
      return names;
    };
    const files: Record<string, string> = {};
    for (let i = 0; i < N; i++) {
      const d = deps(i);
      const names = ["a", "b", "c"];
      let src = d.map((j, k) => `import { v${j} as ${names[k]} } from "./m${j}";`).join("\n") + "\n";
      for (let k = d.length; k < 3; k++) src += `const ${names[k]} = 0;\n`;
      if (starOf(i) !== undefined) src += `export * from "./m${starOf(i)}";\n`;
      if (i % 6 === 0 && d[1] !== undefined) src += `export { v${d[1]} as r${i} } from "./m${d[1]}";\n`;
      src += `export const v${i} = (${i + 1} + a * 3 + b * 5 + c * 7) % 1000003;\n`;
      files[`/m${i}.ts`] = src;
    }
    files["/entry.ts"] = /* js */ `
      import * as m0 from "./m0";
      import * as m12 from "./m12";
      import { v30 } from "./m30";
      const m24 = await import("./m24");
      let sum = 0;
      for (const ns of [m0, m12, m24]) for (const k of Object.keys(ns).sort()) sum = (sum * 31 + ns[k] + k.length) % 1000003;
      console.log(m0.v0, v30, Object.keys(m0).length, Object.keys(m12).length, Object.keys(m24).length, sum);
    `;
    let sum = 0;
    for (const i of [0, 12, 24])
      for (const k of [...exportsOf(i)].sort()) {
        const idx = Number(k.slice(1));
        const v = k[0] === "v" ? value[idx] : value[deps(idx)[1]];
        sum = (sum * 31 + v + k.length) % 1000003;
      }
    graphCase("GeneratedGraph", {
      files: { "/entry.ts": files["/entry.ts"], ...files },
      entries: ["/entry.ts", ...Array.from({ length: N }, (_, i) => `/m${i}.ts`)],
      stdout: [value[0], value[30], exportsOf(0).size, exportsOf(12).size, exportsOf(24).size, sum].join(" "),
      // JSC logs one line per host-hook call, and nothing else may be on stderr. All 63 records (entry chunk, 60 module
      // chunks, the shared chunk and runtime chunk) evaluate either way, and only the roots (bun:main, the entry, the
      // import() of m24) are fetched. With the graph in use only those roots go through the host's resolve (bun:main
      // and m24 twice each), without it every cross-chunk import statement does too.
      splitRun: mode => ({
        env: { BUN_JSC_dumpModuleLoadingState: "1" },
        stderr: undefined, // the log, checked line by line below
        validate({ stderr }) {
          const hookCalls: Record<string, number> = {};
          for (const line of stderr.trim().split("\n")) {
            const hook = /^Loader \[(\w+)\] /.exec(line)?.[1] ?? `not a loader line: ${line}`;
            hookCalls[hook] = (hookCalls[hook] ?? 0) + 1;
          }
          expect(hookCalls).toEqual({ resolve: mode === "by-name" ? 252 : 5, fetch: 3, evaluate: 63, import: 1 });
        },
      }),
    });
  }

  // (10) class/const bindings read across a cycle before their module has evaluated.
  bindingCase("TDZAcrossCycle", {
    files: {
      "/entry.ts": /* js */ `
        import { early, late } from "./a";
        console.log(early.join(), late().join());
      `,
      "/a.ts": /* js */ `
        import { early, probe } from "./b";
        export class Klass { static tag = "K"; }
        export const konst = 42;
        export let lett = "L";
        export function late() { return probe(); }
        export { early };
      `,
      "/b.ts": /* js */ `
        import { Klass, konst, lett } from "./a";
        const attempt = (f: () => unknown) => { try { return String(f()); } catch (e) { return (e as Error).constructor.name; } };
        export function probe() { return [attempt(() => Klass.tag), attempt(() => konst), attempt(() => lett)]; }
        export const early = probe();
      `,
    },
    entries: ["/entry.ts", "/a.ts"],
    // The class keeps its temporal dead zone; bundled top-level const/let are emitted as var.
    stdout: "ReferenceError,undefined,undefined K,42,L",
  });

  // A `var` read before its initializer has run is undefined, whether JSC allocates it in the module environment
  // (captured.ts: an exported function captures `v`) or on the stack (uncaptured.ts). A record decoded from bytecode
  // initializes the `var` slots of its environment by scope offset, and that range must end where the lexical bindings
  // start: the class is still in its temporal dead zone. It is a class because bundled top-level const/let are emitted
  // as var. Both modules print the same lines, so the order in which +splitting evaluates their chunks does not matter.
  bindingCase("VarReadBeforeStore", {
    files: {
      "/entry.ts": /* js */ `
        import { read } from "./captured";
        import "./uncaptured";
        console.log(read());
      `,
      "/captured.ts": /* js */ `
        console.log(typeof v + String(v));
        try { console.log(typeof K + String(K)); } catch (e) { console.log((e as Error).constructor.name); }
        var v = 1;
        class K {}
        export function read() { return [v, typeof K].join(); }
      `,
      "/uncaptured.ts": /* js */ `
        console.log(typeof v + String(v));
        try { console.log(typeof K + String(K)); } catch (e) { console.log((e as Error).constructor.name); }
        var v = 1;
        class K {}
        export {};
      `,
    },
    entries: ["/entry.ts", "/captured.ts", "/uncaptured.ts"],
    stdout: "undefinedundefined\nReferenceError\nundefinedundefined\nReferenceError\n1,function",
  });

  // Deleting a graph module's registry entry must not break (or free) what its importers already link against: a
  // function linked after the delete still resolves its imports to the original record, and a fresh import() of the
  // same key makes a new record.
  graphCase("RegistryDelete", {
    files: {
      "/entry.ts": /* js */ `
        import { self, counter, bump } from "./b";
        console.log(counter());
        const slashes = (p: string) => p.replaceAll("\\\\", "/");
        const key = Object.keys(import.meta.require.cache).find(k => slashes(k) === slashes(self));
        if (key !== undefined) delete import.meta.require.cache[key];
        Bun.gc(true);
        function linkedAfterDelete() { bump(); return counter(); }
        console.log(key !== undefined, linkedAfterDelete());
        Bun.gc(true);
        if (key !== undefined) {
          // With splitting, b's code lives in a chunk of its own: importing that key again makes a fresh record.
          const again = await import(key);
          console.log(Object.values(again).includes(counter) ? "same" : "fresh", counter());
        } else {
          console.log("single", counter());
        }
      `,
      "/b.ts": /* js */ `
        let n = 0;
        export const self = import.meta.path;
        export function bump() { n++; }
        export function counter() { return n; }
      `,
    },
    entries: ["/entry.ts", "/b.ts"],
    // Without splitting everything is the entry module itself, which require.cache does not list.
    stdout: splitting => (splitting ? "0\ntrue 1\nfresh 1" : "0\nfalse 1\nsingle 1"),
  });
  // RegistryDelete for a module that reads imports: deleting its registry entry and importing the key again gives the
  // loader a second record of the same module next to the first, whose functions are hot by then. Both keep running,
  // each against the bindings it links to: imports the graph resolves to another chunk, a named import of a builtin
  // module and a namespace import of one. `exporterToo` also deletes the chunk those imports come from, so the second
  // record links to a second record of that chunk (with its own state) while the first stays linked to the first.
  for (const exporterToo of [false, true]) {
    bindingCase(exporterToo ? "RegistryDeleteImporterAndExporter" : "RegistryDeleteImporter", {
      files: {
        "/entry.ts": /* js */ `
          import { api } from "./b";
          import { stateSelf } from "./state";
          const slashes = (p: string) => p.replaceAll("\\\\", "/");
          const drop = (path: string) => {
            const key = Object.keys(import.meta.require.cache).find(k => slashes(k) === slashes(path));
            if (key !== undefined) delete import.meta.require.cache[key];
            return key;
          };
          console.log(api.loop(20000), api.read());
          const key = drop(api.self);
          console.log(key !== undefined, ${exporterToo} && drop(stateSelf) !== undefined);
          Bun.gc(true);
          if (key !== undefined) {
            const again = await import(key);
            const api2 = Object.values(again).find((v: any) => v && typeof v === "object" && "counter" in v) as typeof api;
            console.log(api2 === api ? "same" : "fresh", api.read(), api2.read());
            api2.bump();
            api2.bump();
            api.bump();
            console.log(api.read(), api2.read(), api.loop(20000), api2.loop(20000));
            const third = await import(key);
            console.log(third === again);
          }
        `,
        "/b.ts": /* js */ `
          import { n, inc } from "./state";
          import { sep } from "node:path";
          import * as os from "node:os";
          function bump() { inc(); }
          function counter() { return n; }
          function read() { return [n, sep === "/" || sep === "\\\\", typeof os.EOL].join(); }
          function loop(k: number) { let r = 0; for (let i = 0; i < k; i++) r = counter(); return r; }
          export const api = { self: import.meta.path, bump, counter, read, loop };
        `,
        "/state.ts": /* js */ `
          export let n = 0;
          export function inc() { n++; }
          export const stateSelf = import.meta.path;
        `,
      },
      entries: ["/entry.ts", "/b.ts", "/state.ts"],
      // Without splitting everything is the entry module itself, which require.cache does not list.
      stdout: splitting =>
        !splitting
          ? "0 0,true,string\nfalse false"
          : exporterToo
            ? "0 0,true,string\ntrue true\nfresh 0,true,string 0,true,string\n1,true,string 2,true,string 1 2\ntrue"
            : "0 0,true,string\ntrue false\nfresh 0,true,string 0,true,string\n3,true,string 3,true,string 3 3\ntrue",
    });
  }

  // The cases below are about how a record reads another record's bindings: every module listed in `entries` is a chunk
  // (module record) of its own under +splitting, so each import in it crosses a record boundary. Namespace imports of
  // builtin modules stay namespace imports in the output (imports of bundled modules are lowered to named bindings), so
  // mixing them with named imports gives a record import lists with namespace entries before, between and after the
  // named ones.
  bindingCase("ImportBindingsNamespaceOrders", {
    files: {
      "/entry.ts": /* js */ `
        import { readFirst } from "./first";
        import { readMiddle } from "./middle";
        import { readLast, bump } from "./last";
        import { readOnlyNamespaces } from "./only-namespaces";
        const all = () => [readFirst(), readMiddle(), readLast(), readOnlyNamespaces()].join(" | ");
        console.log(all());
        bump();
        bump();
        console.log(all());
      `,
      "/state.ts": /* js */ `
        export let counter = 0;
        export function bump() { counter++; }
        export const label = "label";
        export const zeta = "zeta", alpha = "alpha", Mid = "Mid", _under = "_under", $dollar = "$dollar";
      `,
      "/first.ts": /* js */ `
        import * as path from "node:path";
        import * as os from "node:os";
        import { counter, label, zeta } from "./state";
        export function readFirst() { return [counter, label, zeta, typeof path.join, typeof os.EOL].join(); }
      `,
      "/middle.ts": /* js */ `
        import { alpha } from "./state";
        import * as util from "node:util";
        import { counter } from "./state";
        import * as path from "node:path";
        import { Mid, _under } from "./state";
        export function readMiddle() { return [alpha, counter, Mid, _under, typeof util.inspect, path.posix.join("a", "b")].join(); }
      `,
      "/last.ts": /* js */ `
        import { counter, bump, $dollar, zeta, alpha } from "./state";
        import * as os from "node:os";
        import * as util from "node:util";
        import * as path from "node:path";
        export function readLast() { return [counter, $dollar, zeta, alpha, typeof os.EOL, typeof util.format, path.posix.sep].join(); }
        export { bump };
      `,
      "/only-namespaces.ts": /* js */ `
        import * as path from "node:path";
        import * as util from "node:util";
        export function readOnlyNamespaces() { return [path.posix.basename("/a/b.txt"), util.format("%s", "f")].join(); }
      `,
    },
    entries: ["/entry.ts", "/state.ts", "/first.ts", "/middle.ts", "/last.ts", "/only-namespaces.ts"],
    stdout:
      "0,label,zeta,function,string | alpha,0,Mid,_under,function,a/b | 0,$dollar,zeta,alpha,string,function,/ | b.txt,f\n" +
      "2,label,zeta,function,string | alpha,2,Mid,_under,function,a/b | 2,$dollar,zeta,alpha,string,function,/ | b.txt,f",
  });

  // Named, default and namespace imports of builtin modules (whose records are not source text modules) next to
  // imports of other chunks.
  bindingCase("ImportBindingsBuiltinExporters", {
    files: {
      "/entry.ts": /* js */ `
        import { describe, bump } from "./user";
        console.log(describe());
        bump();
        console.log(describe());
      `,
      "/state.ts": /* js */ `
        export let counter = 10;
        export function bump() { counter++; }
      `,
      "/user.ts": /* js */ `
        import fs, { existsSync } from "node:fs";
        import * as path from "node:path";
        import { counter, bump } from "./state";
        import { join, sep, posix } from "node:path";
        import { EventEmitter } from "node:events";
        import assert, { strictEqual } from "node:assert";
        export function describe() {
          strictEqual(fs.existsSync, existsSync);
          assert(path.join === join);
          return [counter, typeof existsSync, posix.join("a", "b"), sep === path.sep, new EventEmitter().listenerCount("x")].join();
        }
        export { bump };
      `,
    },
    entries: ["/entry.ts", "/state.ts", "/user.ts"],
    stdout: "10,function,a/b,true,0\n11,function,a/b,true,0",
  });

  // One record importing many bindings from several records, with live updates of all of them.
  {
    const exporters = 6;
    const perExporter = 16;
    // (the first file is the entry point)
    const files: Record<string, string> = {
      "/entry.ts": /* js */ `
        import { sum, ends, bumpAll } from "./importer";
        console.log(sum(), ends());
        bumpAll();
        console.log(sum(), ends());
        for (let i = 0; i < 1000; i++) bumpAll();
        console.log(sum(), ends());
      `,
    };
    const names: string[] = [];
    for (let m = 0; m < exporters; m++) {
      const own = Array.from({ length: perExporter }, (_, i) => `v${m}_${i}`);
      names.push(...own);
      files[`/exporter${m}.ts`] =
        own.map((name, i) => `export let ${name} = ${m * 100 + i};`).join("\n") +
        `\nexport function bump${m}() { ${own.map(name => `${name}++;`).join(" ")} }`;
    }
    files["/importer.ts"] =
      Array.from(
        { length: exporters },
        (_, m) => `import { ${names.filter(n => n.startsWith(`v${m}_`)).join(", ")}, bump${m} } from "./exporter${m}";`,
      ).join("\n") +
      `\nexport function sum() { return [${names.join(", ")}].reduce((a, b) => a + b, 0); }` +
      `\nexport function ends() { return [${names[0]}, ${names[names.length - 1]}].join(); }` +
      `\nexport function bumpAll() { ${Array.from({ length: exporters }, (_, m) => `bump${m}();`).join(" ")} }`;
    let base = 0;
    for (let m = 0; m < exporters; m++) for (let i = 0; i < perExporter; i++) base += m * 100 + i;
    const count = exporters * perExporter;
    bindingCase("ImportBindingsMany", {
      files,
      entries: ["/entry.ts", "/importer.ts", ...Array.from({ length: exporters }, (_, m) => `/exporter${m}.ts`)],
      stdout: `${base} 0,515\n${base + count} 1,516\n${base + count * 1001} 1001,1516`,
    });
  }

  // Imports that are never read, first read long after their module was evaluated, or first read on a path that is only
  // taken once the function reading them has run many times.
  bindingCase("ImportBindingsFirstUse", {
    files: {
      "/entry.ts": /* js */ `
        import { sometimes, loop, neverCalled, evaluated } from "./user";
        import { bump, setLabel } from "./state";
        console.log(evaluated, loop(20000, false));
        bump();
        setLabel("late");
        console.log(sometimes(true), loop(20000, true));
        console.log(sometimes(false), typeof neverCalled);
        for (let i = 0; i < 3; i++) bump();
        console.log(sometimes(true), neverCalled().join());
      `,
      "/state.ts": /* js */ `
        export let counter = 0;
        export let label = "early";
        export const constant = 42;
        export const unread = "unread";
        export function bump() { counter++; }
        export function setLabel(value: string) { label = value; }
      `,
      "/user.ts": /* js */ `
        import { counter, label, constant, unread } from "./state";
        import * as path from "node:path";
        export const evaluated = true;
        export function sometimes(flag: boolean) {
          if (flag) return [constant, label, counter, path.posix.sep].join();
          return 0;
        }
        export function loop(n: number, flag: boolean) {
          let result: unknown;
          for (let i = 0; i < n; i++) result = sometimes(flag);
          return result;
        }
        export function neverCalled() { return [unread, counter]; }
      `,
    },
    entries: ["/entry.ts", "/state.ts", "/user.ts"],
    stdout: "true 0\n42,late,1,/ 42,late,1,/\n0 function\n42,late,4,/ unread,4",
  });

  // One exported variable reaching a record under several names and through re-exporting records.
  bindingCase("ImportBindingsAliasesAndReExports", {
    files: {
      "/entry.ts": /* js */ `
        import { read, bump } from "./user";
        console.log(read());
        bump();
        console.log(read());
      `,
      "/state.ts": /* js */ `
        export let counter = 0;
        export function bump() { counter++; }
        export const fixed = "fixed";
      `,
      "/renamed.ts": /* js */ `
        export { counter as total, bump as increase } from "./state";
      `,
      "/starred.ts": /* js */ `
        export * from "./state";
        export const own = "own";
      `,
      "/chained.ts": /* js */ `
        export * from "./starred";
        export { total as grandTotal } from "./renamed";
      `,
      "/user.ts": /* js */ `
        import { counter as one, counter as two, bump } from "./state";
        import { total, increase } from "./renamed";
        import { counter as viaStar, own } from "./starred";
        import { grandTotal, fixed, counter as viaChain } from "./chained";
        export function read() { return [one, two, total, viaStar, grandTotal, viaChain, own, fixed, increase === bump].join(); }
        export { bump };
      `,
    },
    entries: ["/entry.ts", "/state.ts", "/renamed.ts", "/starred.ts", "/chained.ts", "/user.ts"],
    stdout: "0,0,0,0,0,0,own,fixed,true\n1,1,1,1,1,1,own,fixed,true",
  });

  // A record loaded by import() after the records it imports from have long been evaluated, and loaded a second time.
  bindingCase("ImportBindingsDynamicImporter", {
    files: {
      "/entry.ts": /* js */ `
        import { counter, bump } from "./state";
        bump();
        const late = await import("./late");
        console.log(counter, late.read());
        bump();
        const again = await import("./late");
        console.log(again === late, counter, again.read());
      `,
      "/state.ts": /* js */ `
        export let counter = 0;
        export function bump() { counter++; }
      `,
      "/late.ts": /* js */ `
        import { counter, bump } from "./state";
        import * as path from "node:path";
        export const seenAtLoad = counter;
        export function read() { return [seenAtLoad, counter, path.posix.sep, typeof bump].join(); }
      `,
    },
    entries: ["/entry.ts", "/state.ts"],
    stdout: "1 1,1,/,function\ntrue 2 1,2,/,function",
  });

  // The printer builds a chunk's module record, but it never sees the --banner and --footer text.
  // These use the "api" backend because itBundled's "cli" backend wraps the text in quotes.
  itBundled("compile/prelinked/BannerFooter/ImportMeta", {
    backend: "api",
    compile: true,
    bytecode: true,
    format: "esm",
    banner: `console.log("banner", typeof import.meta.url);`,
    footer: `console.log("footer", typeof import.meta.url);`,
    files: { "/entry.ts": `console.log("entry");` },
    run: eachMode(() => ({ stdout: "banner string\nentry\nfooter string", stderr: "" })),
  });
  itBundled("compile/prelinked/BannerFooter/TopLevelAwait", {
    backend: "api",
    compile: true,
    bytecode: true,
    format: "esm",
    banner: `console.log("banner", await Promise.resolve("awaited"));`,
    footer: `for await (const value of [Promise.resolve("awaited")]) console.log("footer", value);`,
    files: { "/entry.ts": `console.log("entry");` },
    run: eachMode(() => ({ stdout: "banner awaited\nentry\nfooter awaited", stderr: "" })),
  });

  // An executable does not parse a chunk that has a record: the record says whether the chunk uses `import.meta` and
  // whether it awaits at the top level, and the code JavaScriptCore compiled from the chunk's final text depends on
  // both. It reads `import.meta` from a variable that is only filled for a record with the flag, and it stops at a
  // top-level await that is only resumed for a record that says it has one. So a record has to say what the final
  // text says, no less (a crash, or a module that stops) and no more (the order the chunks are evaluated in). The
  // final text is more than what the printer printed from the input files: the linker adds awaits for a wrapped
  // module, and `--banner` and `--footer` need not be JavaScript on their own.
  type ModuleFeatures = { importMeta: boolean; topLevelAwait: boolean };
  const statementPrefixFiles = {
    "/entry.ts": `
      console.log("entry");
      const lazy = await import("./lazy.ts");
      const data = await import("./data.json");
      console.log(lazy.value, data.default.key);
    `,
    "/lazy.ts": `
      console.log("lazy");
      export const value = "lazy value";
    `,
    "/data.json": `{ "key": "json value" }`,
  };
  const finalTextCases: {
    name: string;
    banner?: string;
    footer?: string;
    splitting?: boolean;
    /** With an order file, every chunk is compiled into one payload after all chunks have their text. */
    ordered?: boolean;
    files: Record<string, string>;
    stdout: string;
    /** `prelinkedModuleFeatures().modules`, or what every module of the graph has, however many the build makes. */
    features: ModuleFeatures[] | ModuleFeatures;
  }[] = [
    {
      // No file of the chunk awaits at its top level: /tla.ts is imported and import()ed, so it is wrapped in an async
      // function, and the linker prints the `await` of that function where the import was.
      name: "AwaitOfWrappedImport",
      files: {
        "/entry.ts": `
          import { x } from "./tla";
          import("./tla").then(again => console.log("again", again.x === x));
          console.log("entry", x);
        `,
        "/tla.ts": `
          await Promise.resolve();
          console.log("tla");
          export const x = 1;
        `,
      },
      stdout: "tla\nentry 1\nagain true",
      features: [{ importMeta: false, topLevelAwait: true }],
    },
    {
      // The entry point is import()ed, so it is wrapped too, and the `await` of its function ends the chunk.
      name: "AwaitOfWrappedEntryPoint",
      files: {
        "/entry.ts": `
          import { again } from "./dep";
          await Promise.resolve();
          console.log("entry");
          export const marker = "marker";
          again().then(entry => console.log("again", entry.marker));
        `,
        "/dep.ts": `export const again = () => import("./entry");`,
      },
      stdout: "entry\nagain marker",
      features: [{ importMeta: false, topLevelAwait: true }],
    },
    {
      // The only await of /c.ts is not in the output. Its chunk is not an async module, so /a.ts does not wait for it
      // and runs before /b.ts, as in a build without bytecode.
      name: "AwaitThatIsNotPrinted",
      splitting: true,
      files: {
        "/entry.ts": `
          import { y } from "./a";
          import { z } from "./b";
          console.log("entry", y, z);
          globalThis.later = () => [import("./a"), import("./b"), import("./c")];
        `,
        "/a.ts": `
          import { x } from "./c";
          console.log("a", x);
          export const y = 2;
        `,
        "/b.ts": `
          console.log("b");
          export const z = 3;
        `,
        "/c.ts": `
          if (false) await 0;
          console.log("c");
          export const x = 1;
        `,
      },
      stdout: "c\na 1\nb\nentry 2 3",
      features: { importMeta: false, topLevelAwait: false },
    },
    {
      // Neither piece is JavaScript alone.
      name: "BannerFooter/BlockPair",
      banner: `{`,
      footer: `console.log("footer", typeof import.meta.url); }`,
      files: { "/entry.ts": `console.log("entry");` },
      stdout: "entry\nfooter string",
      features: [{ importMeta: true, topLevelAwait: false }],
    },
    {
      name: "BannerFooter/BlockPairWithOrderFile",
      ordered: true,
      banner: `{ console.log("banner", await Promise.resolve("awaited"));`,
      footer: `}`,
      files: { "/entry.ts": `console.log("entry");` },
      stdout: "banner awaited\nentry",
      features: [{ importMeta: false, topLevelAwait: true }],
    },
    {
      // The pair puts the chunk in a function, so the chunk's own await is not at the top level of the module.
      name: "BannerFooter/FunctionPair",
      banner: `(async function () { console.log("banner", typeof import.meta.url);`,
      footer: `console.log("footer", await Promise.resolve("awaited")); })();`,
      files: { "/entry.ts": `console.log("entry", await Promise.resolve("awaited"));` },
      stdout: "banner string\nentry awaited\nfooter awaited",
      features: [{ importMeta: true, topLevelAwait: false }],
    },
    {
      // The banner is a statement only with the first statement of each chunk. The JSON chunk has a record and no
      // bytecode: the executable compiles it when it loads it.
      name: "BannerFooter/StatementPrefix",
      splitting: true,
      banner: `if (typeof import.meta.url === "string")`,
      files: statementPrefixFiles,
      stdout: "entry\nlazy\nlazy value json value",
      features: [
        { importMeta: true, topLevelAwait: false },
        { importMeta: true, topLevelAwait: false },
        { importMeta: true, topLevelAwait: true },
      ],
    },
    {
      // The same with an await, in text that is not ASCII, and with an order file.
      name: "BannerFooter/AwaitingStatementPrefix",
      splitting: true,
      ordered: true,
      banner: `var é = await Promise.resolve("awaited"); if (é === "awaited")`,
      files: statementPrefixFiles,
      stdout: "entry\nlazy\nlazy value json value",
      features: { importMeta: false, topLevelAwait: true },
    },
    {
      // The banner has no word of its own, and ends in the first string the printer printed: what is code in each
      // chunk is in no input file and in no piece.
      name: "BannerFooter/CommentThatEndsInAString",
      splitting: true,
      banner: `/*`,
      files: {
        "/entry.ts": `
          console.log("*/ console.log('entry'); //");
          const data = await import("./data.json");
          console.log("data", JSON.stringify(data.default));
        `,
        "/data.json": `{ "key": "*/ var key = typeof import.meta.url; //" }`,
      },
      stdout: `entry\ndata {"key":"string"}`,
      features: [
        { importMeta: true, topLevelAwait: false },
        { importMeta: false, topLevelAwait: true },
      ],
    },
    {
      // Each piece is JavaScript alone. The chunk of the HTML import has a record and no bytecode, and so has the
      // chunk of the page's script.
      name: "BannerFooter/HtmlImport",
      splitting: true,
      banner: `console.log("banner", typeof import.meta.url, await Promise.resolve("awaited"));`,
      files: {
        "/entry.ts": `
          console.log("entry");
          const page = await import("./page.html");
          console.log("page", typeof page.default.index);
        `,
        "/page.html": `<!doctype html><html><head><script type="module" src="./client.ts"></script></head><body></body></html>`,
        "/client.ts": `console.log("client");`,
      },
      stdout: "banner string awaited\nentry\nbanner string awaited\npage string",
      features: { importMeta: true, topLevelAwait: true },
    },
    {
      // No banner: what the linker recorded is all there is for a chunk that JavaScriptCore does not compile in the
      // build. Here that is the chunk of a page's script, which the server imports, and it awaits.
      name: "AwaitInChunkWithoutBytecode",
      files: {
        "/entry.ts": `
          import page from "./page.html";
          const script = page.files.find(file => file.loader === "js");
          await import(script.path);
          console.log("entry", globalThis.clientIsDone);
        `,
        "/page.html": `<!doctype html><html><head><script type="module" src="./client.ts"></script></head><body></body></html>`,
        "/client.ts": `
          console.log("client");
          await Promise.resolve();
          globalThis.clientIsDone = true;
        `,
      },
      stdout: "client\nentry true",
      features: [
        { importMeta: false, topLevelAwait: true },
        { importMeta: false, topLevelAwait: true },
      ],
    },
    {
      // The chunk of a text file reads `import.meta.require`, and the printer is the only one to know.
      name: "ImportMetaInChunkWithoutBytecode",
      splitting: true,
      files: {
        "/entry.ts": `
          console.log("entry");
          const note = await import("./note.txt");
          console.log(note.default);
        `,
        "/note.txt": `a note`,
      },
      stdout: "entry\na note",
      features: [
        { importMeta: true, topLevelAwait: false },
        { importMeta: false, topLevelAwait: true },
      ],
    },
  ];
  for (const c of finalTextCases) {
    itBundledBase(`compile/prelinked/${c.name}`, ({ root }) => ({
      backend: "api",
      compile: c.ordered ? { bytecodeOrder: join(root, "app.order") } : true,
      bytecode: true,
      format: "esm",
      splitting: c.splitting,
      banner: c.banner,
      footer: c.footer,
      // An order file only says where things go: one that lists a string no build has still makes the link one payload.
      files: c.ordered ? { ...c.files, "/app.order": "v3\nS 0123456789abcdef\n" } : c.files,
      onAfterBundle(api) {
        const { linkedPayload, modules } = prelinkedModuleFeatures(api.outfile)!;
        expect({ linkedPayload, modules }).toEqual({
          linkedPayload: c.ordered === true,
          modules: Array.isArray(c.features) ? c.features : modules.map(() => c.features),
        });
      },
      run: eachMode(() => ({ stdout: c.stdout, stderr: "" })),
    }));
  }

  // BannerFooter/BlockPair around a chunk whose bytecode the build could not make. JavaScriptCore runs out of stack on
  // the long expression when it compiles the function around it, which is after it has compiled the module's own
  // code: the build reports that and goes on (so this is not an itBundled case), and the record still says what
  // JavaScriptCore found in the module's code. With an order file, the chunk is compiled in another place, into the
  // one payload. Serial, as itBundled's cases that call Bun.build in this process are.
  for (const ordered of [false, true]) {
    test.serial(
      `compile/prelinked/BannerFooter/BlockPairWithoutBytecode${ordered ? "WithOrderFile" : ""}`,
      async () => {
        using dir = tempDir("compile-prelinked-without-bytecode", {
          "entry.ts": `
            console.log("entry");
            globalThis.neverCalled = (a: number) => ${Buffer.alloc(200_000, "a+").toString()}a;
          `,
          "app.order": "v3\nS 0123456789abcdef\n",
        });
        const outfile = join(String(dir), isWindows ? "app.exe" : "app");
        const build = await Bun.build({
          entrypoints: [join(String(dir), "entry.ts")],
          compile: ordered ? { outfile, bytecodeOrder: join(String(dir), "app.order") } : { outfile },
          bytecode: true,
          format: "esm",
          banner: `{`,
          footer: `console.log("footer", typeof import.meta.url); }`,
          throw: false,
        });
        // This is how the build says that the chunk has no bytecode, which is what makes this case.
        expect(build.logs.map(log => String(log.message))).toEqual([
          expect.stringContaining("Failed to generate bytecode"),
        ]);
        expect(prelinkedModuleFeatures(outfile)).toEqual({
          linkedPayload: ordered,
          modules: [{ importMeta: true, topLevelAwait: false }],
        });
        for (const { mode, env } of loaderModes) {
          await using proc = Bun.spawn({
            cmd: [...launcher, outfile],
            env: { ...bunEnv, ...env },
            stdout: "pipe",
            stderr: "pipe",
          });
          const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
          expect({ mode, stdout, stderr, exitCode }).toEqual({
            mode,
            stdout: "entry\nfooter string\n",
            stderr: "",
            exitCode: 0,
          });
        }
      },
      // What itBundled gives its compile cases: a debug build takes seconds to link an executable.
      isCI ? undefined : isDebug ? Infinity : 30_000,
    );
  }

  // An entry has 16 bits for its request index, and JSC refuses a graph module with more than 65535 requests. A chunk
  // at the limit gets a graph whose last request has index 65534. One more request and the chunk gets no graph.
  for (const requests of [65535, 65536]) {
    itBundled(`compile/prelinked/RequestLimit${requests}`, {
      compile: true,
      bytecode: true,
      format: "esm",
      packages: "external",
      files: { "/entry.js": requestLimitEntry(requests) },
      onAfterBundle(api) {
        expect(prelinkedRequests(api.outfile)).toEqual(
          requests === 65535 ? { requestCounts: [65535], importRequests: [65534] } : null,
        );
        // Without a graph, the chunk's own record is in its row.
        expect(moduleInfoBodies(api.outfile)).toEqual(
          requests === 65535 ? [] : [{ requests, importMeta: false, topLevelAwait: false }],
        );
      },
    });
  }

  // That record is written after the chunk is compiled too: it says what JavaScriptCore found in the final text, which
  // has no await here.
  itBundled("compile/prelinked/AwaitThatIsNotPrintedWithoutGraph", {
    compile: true,
    bytecode: true,
    format: "esm",
    packages: "external",
    files: { "/entry.js": Buffer.concat([requestLimitEntry(65536), Buffer.from("if (false) await 0;\n")]) },
    onAfterBundle(api) {
      expect({ graph: prelinkedRequests(api.outfile), bodies: moduleInfoBodies(api.outfile) }).toEqual({
        graph: null,
        bodies: [{ requests: 65536, importMeta: false, topLevelAwait: false }],
      });
    },
  });
});
