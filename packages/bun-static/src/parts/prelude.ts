// Compiles the prelude of a program in parts, in a process of its own. Only this goes through inference.
// That takes as long as all the parts together, so it starts from what the text of the program suggests that they will need.

import { serialize } from "bun:jsc";
import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join } from "node:path";
import { ENTRIES, nameOf } from "../emit";
import { caveats, engineSource } from "../engine";
import { ownerOf } from "../frames";
import type { Arrangement } from "../linearize";
import { FRAME_KEYS } from "../lower";
import { OpenEmitter, SHORT_SOURCE } from "../open/emit";
import { INFO, numberBuiltins } from "../open/image";
import { OpenInference } from "../open/infer";
import { Ownership } from "../ownership";
import { Plan } from "../plan";
import { locate, summaryOf } from "../report";
import { RUNTIME, SHORTCUTS } from "../runtime";
import { SHARES_HASHES, Snapshot } from "../snapshot";
import type { SystemLibrary } from "../system";
import { ProgramText } from "../text";
import { assembleUnlinked, progress, textOfError } from "../tools";
import { counting, Leanings } from "./leanings";
import { marking, markOf, marksOfMatchers } from "./matchers";
import { isOfPrelude } from "./outline";
import { FIRST_BRANCH } from "./profile";
import { Words } from "./words";

export interface Order {
  script: string;
  check?: boolean;
  without?: string[];
  system?: Pick<SystemLibrary, "modules" | "members"> & { end: number };
  /** What the program may use as a key, although its text does not show that. */
  words: string[];
}
/** What is only known after the scan. */
export interface Needs {
  /** The expressions of the prelude that parts have as constants. */
  values: string[];
  /** As in an `Outline`. */
  modules: string[];
  members: [string, string][];
  /** If it records, the bytes of a lane of the profile. */
  room?: number;
  /** With the marks that runs have made. */
  profile?: { leanings: number[]; marked: number[] };
}
export type Stages = Awaited<ReturnType<typeof compilePrelude>>;

const directory = process.argv[2];
function deliver<Value>(name: string, value: Value) {
  writeFileSync(join(directory, name), serialize(value, { binaryType: "nodebuffer" }));
  return (writeSync(1, `\0${name}\n`), value);
}

const NAMESPACES = [/__module\("([^"]+)"\)\.__namespace/g, /import\("(?<!\wimport..)([\w:/-]+)"/g];
/** The linker has use for these too. */
const PROTOTYPES = [
  ...["Object", "Function", "Array", "String"].map(name => `${name}.prototype`),
  ...[0, 1, 2, 3].map(n => `FUNCTION_PROTOTYPES[${n}]`),
  ...[2, 3].map(n => `FUNCTION_PROTOTYPES[${n}].prototype`),
];

class PreludeInference extends OpenInference {
  constructor(snapshot: Snapshot, exposed: unknown[]) {
    super(snapshot, true);
    for (const value of exposed) this.expose(value);
    for (const key of FRAME_KEYS) this.write(this.field(this.dynamic.function, key), this.any);
  }
}
class PreludeEmitter extends OpenEmitter {
  protected override hasParts = true;
  protected override smallProcedure = 150;
  /** The address of the lane, if it records. */
  lane = 0;
  /** By name, the hash that a profile knows a procedure by. It outlasts most changes of the prelude. */
  marks = new Map<string, number>();
  hashOf = (name: string) => this.marks.get(name) ?? Bun.hash.crc32(name);
  profile?: { leanings: Leanings; marked: Set<number> };
  protected override arrangement(patterns: Map<Int32Array, string>): Arrangement {
    this.marks = marksOfMatchers(patterns);
    for (const [key, all] of Map.groupBy(this.plan.instances, ({ fn }) => `${fn.name} ${fn.node.end - fn.node.start}`))
      all.forEach((f, n) => this.marks.set(nameOf(f), Bun.hash.crc32(`${key} ${n}`)));
    const prologue = this.lane ? marking(this.hashOf, offset => this.lane + offset) : undefined;
    const rewrite: Arrangement["rewrite"] = (name, lines) => {
      const hash = this.hashOf(name);
      if (this.lane) return counting(lines, hash, this.lane + 4 * FIRST_BRANCH);
      const hasRun = this.profile?.marked.has(markOf(hash));
      return hasRun ? this.profile!.leanings.weigh(name, lines, hash) : lines;
    };
    // Without a profile to set them apart, the copies in what never runs would take memory too.
    const idle =
      this.lane || this.profile || this.plan.options.without.includes("heat") ? undefined : this.idleProcedures();
    return { ...super.arrangement(patterns), idle, prologue, rewrite };
  }
  get thrownAddress() {
    return Number(this.global("thrown", "V").base.x);
  }
}

function supplyMembers({ prelude, realm, suppliedGlobals, sharedCode }: Snapshot, paths: string[]) {
  const places = paths.map(path => {
    const steps = path.split(".");
    const name = steps.pop()!;
    const key = name === "@@asyncIterator" ? Symbol.asyncIterator : name;
    const named = steps.reduce((o, step) => (step.includes(":") ? realm.__module(step) : o[step]), realm);
    const isInherited = path === `process.${name}` && Object.hasOwn(Object.getPrototypeOf(process), name);
    const holder = isInherited ? Object.getPrototypeOf(named) : named;
    return { path, key, holder, global: holder === realm && realm[key] };
  });
  for (const { path, key, holder, global } of places) {
    const { value, enumerable } = Object.getOwnPropertyDescriptor(holder, key) ?? {};
    const accessors = prelude("suppliedLater")(path, key, holder, global || value);
    if (holder === realm) suppliedGlobals.set(path, accessors);
    else Object.defineProperty(holder, key, { ...accessors, enumerable, configurable: true });
    sharedCode.set(accessors.get, prelude("getSupplied")).set(accessors.set, prelude("setSupplied"));
  }
}
async function supply(snapshot: Snapshot, { system }: Order, { members, ...needs }: Needs, namespaces: string[]) {
  const [{ prelude, realm }, modules] = [snapshot, new Set(needs.modules)];
  const stated = new Set(system && snapshot.text.own.all(/=__module\("([^"]+)"/g));
  for (const id of system?.modules ?? [])
    for (const name of [id.replace("thirdparty:", ""), id.replace(/node:|thirdparty:/, "")]) {
      prelude("SYSTEM_MODULES")[name] = id;
      modules.delete(name);
    }
  for (const name of modules) prelude("MODULES")[name] = realm.__module(name);
  // Some have several names, as node:path.
  const objects = [...stated.intersection(modules)].map(name => realm.__module(name));
  for (const name of [...stated, ...[...modules].filter(name => objects.includes(realm.__module(name)))])
    prelude("IS_IMPORTED")[name.replace("node:", "")] = true;
  supplyMembers(snapshot, system?.members ?? []);
  for (const name of namespaces) {
    const keys = Object.getOwnPropertyNames(await import(name));
    prelude("EXPORTS")[name.replace("node:", "")] = keys.join(" ");
    for (const key of (modules.has(name) || isOfPrelude(name)) && !name.endsWith("process") ? keys : [])
      if (typeof Object.getOwnPropertyDescriptor(require(name), key)?.value === "function") members.push([name, key]);
  }
  for (const [name, member] of members) (prelude("IMPORTS")[member] ??= realm.Array.of()).push(realm.__module(name));
}

async function compilePrelude(source: string, order: Order) {
  const [text, words] = [new ProgramText(source, order.system?.end), new Words(source, order.words)];
  const imported = new Set(order.system && NAMESPACES.flatMap(pattern => text.all(pattern)));
  // Here "bun:main" is this file, which would wait for itself.
  const namespaces = [...imported]
    .filter(
      name =>
        (isBuiltin(name) || order.system!.modules.includes(`thirdparty:${name}`)) &&
        name !== "bun" &&
        name !== "bun:main",
    )
    .sort();
  // That makes the lazy members of a module.
  for (const name of namespaces) await import(name);
  const snapshot = new Snapshot("", {
    mixed: true,
    open: true,
    runsNothing: true,
    script: order.script,
    sharesHashes: text.own.has(SHARES_HASHES),
    parts: { words, text, hasSystem: !!order.system, isShort: source.length < SHORT_SOURCE },
  });
  const { prelude } = snapshot;
  progress("ran the prelude");
  const needs: Needs = await Bun.stdin.json();
  await supply(snapshot, order, needs, namespaces);
  const values = needs.values.map(code => prelude(code));
  const inference = new PreludeInference(snapshot, [...values, ...prelude("HELPERS")]);
  inference.run();
  progress(`the prelude has ${inference.instances.size} instances after ${snapshot.work} steps`);
  const plan = new Plan(inference, { without: order.without ?? [] });
  for (const [i, what] of plan.errors) throw new Error(`unsupported: ${what}\n  in ${locate(plan, "", i)}`);
  numberBuiltins(inference);
  const engine = deliver("engine", engineSource(plan));

  const emitter = new PreludeEmitter(new Ownership(plan));
  const { image } = emitter;
  emitter.checking = !!order.check;
  emitter.profile = needs.profile && {
    leanings: new Leanings(needs.profile.leanings),
    marked: new Set(needs.profile.marked),
  };
  const { SEGMENT } = RUNTIME;
  if (needs.room) emitter.lane = (image.reserve(needs.room + SEGMENT) + SEGMENT) & -SEGMENT;
  const addresses = new Map(needs.values.map((code, n) => [code, image.address(values[n])]));
  for (const code of PROTOTYPES) addresses.set(code, image.address(prelude(code)));
  const [helpers, thrown] = [Array.from(prelude("HELPERS"), f => image.address(f)), emitter.thrownAddress];
  const { code: writeOut, data: bytes, ...fields } = emitter.dataOfProgram();
  const data = deliver("data", {
    ...{ fields, addresses, helpers, thrown },
    lane: emitter.lane,
    /** Where the address of a function of the runtime goes. */
    shortcuts: new Map([
      ...image.fixups.map(([info]) => [info + INFO.direct, "call_counted"] as const),
      ...SHORTCUTS.entries().flatMap(([code, name]) => {
        const [f, c] = [prelude(code), inference.codes.get(prelude(code))];
        // One that the program does not mention is left to the engine.
        return c?.singleton === f ? [[image.info(c!, 0) + INFO.direct, name] as const] : [];
      }),
    ]),
    image: image.save(),
    denied: [...words.denied],
  });
  progress(`the prelude has ${bytes.length} bytes of data`);

  const { text: lines, names, order: usual, notes: chains } = writeOut();
  const [unlinked, positions] = [assembleUnlinked(lines), new Map(names.map((name, n) => [name, n]))];
  const code = deliver("code", {
    ...{ names, chains },
    entries: ENTRIES,
    order: usual,
    marks: names.map(emitter.hashOf),
    frames: emitter.frames,
    awaits: [...snapshot.awaits].map(([position, fn]) => [position, ownerOf(fn)] as const).sort(([a], [b]) => a - b),
    /** Where the address of a procedure goes. */
    fixups: emitter.fixups().map(([at, name]) => [at, positions.get(name)!]),
    caveats: caveats(plan),
    summary: summaryOf(emitter),
    unlinked: await unlinked,
    original: process.env.BUN_STATIC_VERIFY ? await unlinked : undefined,
    spared: [] as number[],
    ...emitter.profile?.leanings.reorder(await unlinked, names, !plan.options.without.includes("pages")),
  });
  progress(`the prelude has ${names.length} procedures`);
  return { engine, data, code };
}

const read = (name: string) => readFileSync(join(directory, name), "utf8");
await compilePrelude(read("source"), JSON.parse(read("order"))).catch(error => deliver("error", textOfError(error)));
process.exit();
