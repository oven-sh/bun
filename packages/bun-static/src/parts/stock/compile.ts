// bun compile.ts <directory> <number> [profiled]: compiles that stock. See format.ts, and for the last word profiled.ts.

import { builtinModules } from "node:module";
import { join } from "node:path";
import { WARNS } from "../../engine";
import type { Class, Instance } from "../../infer";
import { isMostlyStatic, propertiesIn } from "../../library";
import { Ownership } from "../../ownership";
import { mentionsOf, SMALL_SPELLINGS, Snapshot, type Key, type Unspelled } from "../../snapshot";
import { systemLibrary } from "../../system";
import { ProgramText } from "../../text";
import { BOOL, make } from "../../types";
import { fixed } from "../front";
import { likelyValues } from "../lower";
import { rangesOf } from "../matchers";
import { codeOfPrelude, dataOfPrelude, planOfPrelude, PreludeInference, supplyMembers } from "../prelude";
import { FOUND_VALUES } from "../scan";
import { exportsOf, namespacesIn, PROTOTYPES, TABLES } from "../tables";
import { Words } from "../words";
import {
  compress,
  LAYERS,
  READS_ANNOTATIONS,
  writeStockFile,
  type Premises,
  type Profiled,
  type Stock,
} from "./format";
import { StockEmitter } from "./graph";

/** What a stock is compiled for. Such a word only adds built-ins, which stay out of a program that does not reach them. */
const SPELLED = `"node:assert" "node:buffer" "node:crypto" "node:events" "node:path/posix" "node:util" "node:util/types"
  Atomics deepMatch inspect.colors parseArgs species ${READS_ANNOTATIONS}`;
/** The system library mentions these, and the code is faster for knowing it. */
const MENTIONED = `bigViews closing context defining embedded emitterOptions errorPlace frameNames gifts hooksTraces
  iteratorPrototypes listsHidden moduleGraphs ownPatterns patternProtocol restoresPrototype stack stackKey transfer
  showsHidden uncaught unhandled warning`.split(/\s+/);
/** The build reads these, but what it makes of this answer is right for either, or the linker corrects it. */
const FITS_ALL: Record<string, boolean> = { weak: true, lastMatch: false, tickHooks: false };

const premises: Premises = { absent: [], unmentioned: new Set(), optimizations: new Set() };

/** Notes what it does not have. */
class StockText extends ProgramText {
  isOwn = false;
  override get hasSystem() {
    return !this.isOwn;
  }
  override get own(): ProgramText {
    return Object.assign(new StockText(this.source), { isOwn: true });
  }
  override has(pattern: RegExp | string) {
    return super.has(pattern) || (premises.absent.push([this.isOwn, pattern]), false);
  }
  override all(pattern: RegExp) {
    return (premises.absent.push([this.isOwn, pattern]), super.all(pattern));
  }
}
class AllWords extends Set<string> {
  override has = (word: unknown) => typeof word === "string";
}
class NoNames extends Array<string> {
  override includes = (name: string) => (premises.optimizations.add(name), false);
}

/** Compiles every built-in, and notes what a program has to reach and to spell for that. */
export class StockInference extends PreludeInference {
  /** By the object that leads to them. */
  compiles = new Map<unknown, [f: unknown, name?: string][]>();
  /** The code of each of those where it is not compiled. */
  otherwise = new Map<unknown, Class>();
  spells = new Map<Instance, Set<string>>();
  #due = new Set<unknown>();

  protected override compile(f: unknown, name?: Key, holder?: unknown) {
    if (typeof f !== "function" || !this.codeOf(f).code) return;
    this.compiles.getOrInsert(holder ?? f, []).push(typeof name === "string" ? [f, name] : [f]);
    this.#due.add(f);
  }
  protected override spell(name?: Key) {
    if (typeof name === "string") this.spells.getOrInsert(this.current, new Set()).add(name);
  }
  protected override solve() {
    for (super.solve(); this.#due.size > this.otherwise.size; super.solve())
      for (const f of this.#due.difference(this.otherwise))
        (this.otherwise.set(f, this.codes.get(f)!), super.compile(f));
  }
  /** The linker sets these members of the object. */
  vary(o: object, keys: string[]) {
    for (const key of keys) this.write(Object.assign(this.field(this.classOf(o), key), { assigned: true }), make(BOOL));
  }
}

const [directory, number, isProfiled] = process.argv.slice(2);
const source = [SPELLED, ...LAYERS.flatMap(([example], n) => ((+number >> n) & 1 ? example : []))].join("\n");
// The engine has none.
Reflect.deleteProperty(globalThis, "ShadowRealm");
const library = systemLibrary();

const mentions = mentionsOf(new ProgramText(` ${source}`, 1));
// These two go with a layer.
const others = Object.keys(mentions).filter(what => what !== "wasm" && what !== "messages");
for (const what of others) mentions[what] = MENTIONED.includes(what);
const switches = others.filter(what => !mentions[what] && !(what in SMALL_SPELLINGS));
const watched = new Proxy(mentions, {
  get(_, what: string) {
    if (Object.hasOwn(FITS_ALL, what)) return FITS_ALL[what];
    return (switches.includes(what) && premises.unmentioned.add(what), mentions[what]);
  },
});

const modules = builtinModules
  .filter(name => name !== "bun:main")
  .flatMap(name => (/^(bun|undici|ws)$|:/.test(name) ? name : [name, `node:${name}`]));
/** What every program has of the library. */
const least = new ProgramText(systemLibrary("").source, 1);
const exported = new Map<string, string>();
const load = async (name: string) => name === "bun" || exported.set(name, JSON.stringify(await exportsOf(name)));
for (const name of [...namespacesIn(least, { ...library, end: 0 }), ...modules.filter(isMostlyStatic)])
  await load(name);

const unspelled: Unspelled[] = [];
const snapshot = new Snapshot("", {
  mixed: true,
  open: true,
  runsNothing: true,
  parts: {
    words: new AllWords(),
    text: new StockText(source),
    hasSystem: true,
    isShort: false,
    mentions: watched,
    unspelled,
  },
});
const { prelude, realm } = snapshot;
// A built-in keeps the first path that leads to it, and the engine needs what that starts from. So the usual ones come first.
for (const name of least.all(/__module\("([^"]+)"\)/g)) if (!library.modules.includes(name)) realm.__module(name);
// Many classes extend these.
for (const name of ["Event", "EventTarget"]) realm[name];
const supplied = supplyMembers(snapshot, [...library.members, ...library.forThreads]);
const globals = Object.getOwnPropertyNames(globalThis).filter(name => snapshot.hasGlobal(name));
const usualWords = new Words(least.source, []);
for (const name of [...globals.filter(name => usualWords.has(name)), ...globals]) realm[name];
/** The library may use the prelude's functions for such a module as its own, and they must not pass for the engine's. */
const isShared = (id: string) =>
  library.modules.includes(id) && Object.keys(prelude("HOST")).some(key => key.startsWith(id));
const standIns = new Map<string, unknown>();
for (const name of modules) {
  await load(name);
  // The engine only loads such a module, and warns, if a path starts from it. Here others would lead to its members first.
  if (WARNS.test(name) || WARNS.test(`node:${name}`)) continue;
  if (!isShared(name) && !isShared(`node:${name}`)) standIns.set(name, realm.__module(name));
}
for (const id of library.modules) if (id.startsWith("thirdparty:")) await load(id.replace("thirdparty:", ""));
for (const [o, key, { get, set }] of unspelled)
  if (get)
    for (const [how, f] of Object.entries({ get, set })) snapshot.paths.set(f, [...snapshot.paths.get(o)!, [how, key]]);
/** As they are without spelled/atomics.js. */
const withoutAtomics = new Map<unknown, unknown>();
for (const { value: f } of Object.values(Object.getOwnPropertyDescriptors(realm.Atomics))) {
  if (!snapshot.closures.has(f)) continue;
  const original = Object.defineProperties(() => {}, { name: { value: f.name }, length: { value: f.length } });
  withoutAtomics.set(f, realm.__mirror(original, `Atomics.${f.name}`));
  realm.__alias(withoutAtomics.get(f), f);
}

const codes = [
  ...fixed("p"),
  ...likelyValues(library.source, true, true),
  ...FOUND_VALUES,
  ...PROTOTYPES,
  ...TABLES,
  "BUILTINS",
  "queueNothing",
];
const values = new Map(codes.map(code => [code, prelude(code)]));
const inference = new StockInference(snapshot, [
  ...values.values(),
  ...prelude("HELPERS"),
  ...standIns.values(),
  ...withoutAtomics.values(),
  ...[...unspelled.map(([, , d]) => d), ...supplied.map(({ original }) => original)].flatMap(d => [
    d?.value,
    d?.get,
    d?.set,
  ]),
]);
inference.vary(
  watched,
  switches.filter(what => !premises.unmentioned.has(what)),
);
const plan = planOfPrelude(inference, new NoNames());
const Pattern = prelude("Pattern");
const patterns = [...inference.objects.keys()].flatMap((o: any) => (o instanceof Pattern ? `/${o.source}/` : []));
if (patterns.length) throw new Error(`these would change RegExp.$1 when the prelude runs: ${patterns.join(" ")}`);

const emitter = new StockEmitter(new Ownership(plan), {
  unspelled,
  supplied,
  withoutAtomics,
  roots: [values, standIns],
});
const { data, writeOut } = dataOfPrelude(emitter, new Map());
const code = await codeOfPrelude(emitter, writeOut());
const { roots, ...graph } = emitter.finishGraph(data, code, watched);
const stock: Stock = {
  ...graph,
  premises,
  values: roots[0],
  modules: roots[1],
  exports: exported,
  ranges: new Map(propertiesIn(new ProgramText(library.source)).map(name => [name, rangesOf(name)])),
};
const save = (name: string, value: unknown) => writeStockFile(join(directory, name + number), value);
await Promise.all([save("data", stock), save("code", code)]);
if (isProfiled) {
  emitter.isProfiled = true;
  const written = writeOut();
  const compressing = compress(await written.text.bytes());
  await save("profiled", { code: await codeOfPrelude(emitter, written), text: await compressing } satisfies Profiled);
}
process.exit();
