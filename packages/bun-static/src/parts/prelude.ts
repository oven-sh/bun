// Compiles the prelude of a program in parts, in a process of its own. Only this goes through inference.
// That takes as long as all the parts together, so it starts from what the text of the program suggests that they will need.

import { serialize } from "bun:jsc";
import { readFileSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { ENTRIES, nameOf } from "../emit";
import { caveats, engineSource } from "../engine";
import { ownerOf } from "../frames";
import type { Instance } from "../infer";
import type { Arrangement } from "../linearize";
import { FRAME_KEYS } from "../lower";
import { OpenEmitter, SHORT_SOURCE } from "../open/emit";
import { INFO, numberBuiltins } from "../open/image";
import { OpenInference } from "../open/infer";
import { Ownership } from "../ownership";
import { Plan } from "../plan";
import { locate, summaryOf } from "../report";
import { RUNTIME, SHORTCUTS } from "../runtime";
import { describeGlobal, Snapshot, type Key } from "../snapshot";
import type { SystemLibrary } from "../system";
import { ProgramText } from "../text";
import { assembleUnlinked, progress, textOfError } from "../tools";
import { Areas, withInlined } from "./areas";
import { UNUSED } from "./groups";
import { counting, Leanings } from "./leanings";
import { marksOfInstances } from "./marks";
import { marking, markOf, marksOfMatchers, rangesOf } from "./matchers";
import { FIRST_BRANCH, readTraining } from "./profile";
import { entriesOfTables, exportsOf, namespacesIn, PROTOTYPES, type Exports } from "./tables";
import { Words } from "./words";

export interface Order {
  script: string;
  check?: boolean;
  without?: string[];
  /** The prelude gets the source without the gaps, and "end" is a position there. */
  system?: Pick<SystemLibrary, "modules" | "members"> & Partial<Pick<SystemLibrary, "gaps">> & { end: number };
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
  /** With the marks that runs have made. With a coverage, it is the linker that splits the procedures. */
  profile?: { leanings: number[]; marked: number[]; isCovered: boolean };
}
export type Stages = Awaited<ReturnType<typeof compilePrelude>>;

const directory = process.argv[2];
function deliver<Value>(name: string, value: Value) {
  writeFileSync(join(directory, name), serialize(value, { binaryType: "nodebuffer" }));
  return (writeSync(1, `\0${name}\n`), value);
}

export class PreludeInference extends OpenInference {
  constructor(snapshot: Snapshot, exposed: unknown[]) {
    super(snapshot, true);
    for (const value of exposed) this.expose(value);
    for (const key of FRAME_KEYS) this.write(this.field(this.dynamic.function, key), this.any);
  }
}
export class PreludeEmitter extends OpenEmitter {
  protected override hasParts = true;
  protected override smallProcedure = 150;
  /** The address of the lane, if it records. */
  lane = 0;
  /** By name, the hash that a profile knows a procedure by. It outlasts most changes of the prelude. */
  marks = new Map<string, number>();
  hashOf = (name: string) => this.marks.get(name) ?? Bun.hash.crc32(name);
  profile?: { leanings: Leanings; marked: Set<number>; isCovered: boolean };
  #used?: Set<Instance>;
  /** Without a profile, the training tells which functions are likely to run. */
  useAreas(onReserved?: (at: number) => void) {
    const { instances, options } = this.plan;
    if (options.without.includes("areas")) return;
    this.image.areas = new Areas(this.image, onReserved);
    const trained = this.profile ? undefined : readTraining()?.marks;
    const hasRun = (mark: number) => this.profile?.marked.has(mark) ?? (trained?.[mark] ?? UNUSED) !== UNUSED;
    const marked = [...marksOfInstances(instances)].flatMap(([f, hash]) => (hasRun(markOf(hash)) ? f : []));
    this.#used = withInlined(new Set(marked), instances);
  }
  protected override function(f: Instance) {
    this.image.areaOfSites = this.#used?.has(f) ? "used sites" : "other sites";
    return super.function(f);
  }
  protected override arrangement(patterns: Map<Int32Array, string>): Arrangement {
    this.marks = marksOfMatchers(patterns);
    for (const [f, mark] of marksOfInstances(this.plan.instances)) this.marks.set(nameOf(f), mark);
    const prologue = this.lane ? marking(this.hashOf, offset => this.lane + offset) : undefined;
    const rewrite: Arrangement["rewrite"] = (name, lines) => {
      const hash = this.hashOf(name);
      if (this.lane) return counting(lines, hash, this.lane + 4 * FIRST_BRANCH);
      const hasRun = this.profile?.marked.has(markOf(hash));
      return hasRun ? this.profile!.leanings.weigh(name, lines, hash) : lines;
    };
    // Without a profile to set them apart, the copies in what never runs would take memory too.
    // train.ts records for such builds, and what is inlined gets no mark.
    const isProfiled = this.profile || (this.lane && !process.env.BUN_STATIC_TRAINING);
    const idle = isProfiled || this.plan.options.without.includes("heat") ? undefined : this.idleProcedures();
    return { ...super.arrangement(patterns), idle, prologue, rewrite };
  }
  get thrownAddress() {
    return Number(this.global("thrown", "V").base.x);
  }
}

export type Supplied = ReturnType<typeof supplyMembers>[number];
export function supplyMembers({ prelude, realm, suppliedGlobals, sharedCode }: Snapshot, paths: string[]) {
  const places = paths.map(path => {
    const steps = path.split(".");
    const name = steps.pop()!;
    const key = name === "@@asyncIterator" ? Symbol.asyncIterator : name;
    const named = steps.reduce((o, step) => (step.includes(":") ? realm.__module(step) : o[step]), realm);
    const isInherited =
      path === "performance.toJSON" ||
      (path === `process.${name}` && Object.hasOwn(Object.getPrototypeOf(process), name));
    const holder = isInherited ? Object.getPrototypeOf(named) : named;
    return { path, key, holder, global: holder === realm && realm[key] };
  });
  return places.map(({ path, key, holder, global }) => {
    const found = Object.getOwnPropertyDescriptor(holder, key);
    const { value, enumerable } = found ?? {};
    const accessors = prelude("suppliedLater")(path, key, holder, global || value);
    if (holder === realm) suppliedGlobals.set(path, accessors);
    else Object.defineProperty(holder, key, { ...accessors, enumerable, configurable: true });
    sharedCode.set(accessors.get, prelude("getSupplied")).set(accessors.set, prelude("setSupplied"));
    return {
      path,
      key: key as Key,
      holder,
      accessors,
      original: holder === realm ? describeGlobal(path, { value: global }) : found,
    };
  });
}
function supply(snapshot: Snapshot, order: Order, needs: Needs, namespaces: Map<string, Exports>) {
  const { prelude, realm, text } = snapshot;
  const entries = entriesOfTables(text, order, needs, {
    mentions: realm.__mentions,
    standInOf: realm.__module,
    exportsOf: module => namespaces.get(module)!,
    rangesOf,
    listOf: values => realm.Array.from(values),
  });
  for (const [table, key, value] of entries) prelude(table)[key] = value;
  supplyMembers(snapshot, order.system?.members ?? []);
}

async function compilePrelude(source: string, order: Order) {
  const [text, words] = [new ProgramText(source, order.system?.end), new Words(source, order.words)];
  const namespaces = new Map<string, Exports>();
  for (const module of namespacesIn(text, order.system)) namespaces.set(module, await exportsOf(module));
  const snapshot = new Snapshot("", {
    mixed: true,
    open: true,
    runsNothing: true,
    parts: { words, text, hasSystem: !!order.system, isShort: source.length < SHORT_SOURCE },
  });
  const { prelude } = snapshot;
  progress("ran the prelude");
  const needs: Needs = await Bun.stdin.json();
  supply(snapshot, order, needs, namespaces);
  const values = new Map(needs.values.map(code => [code, prelude(code)]));
  const inference = new PreludeInference(snapshot, [...values.values(), ...prelude("HELPERS")]);
  const plan = planOfPrelude(inference, order.without ?? []);
  numberBuiltins(inference);
  const engine = deliver("engine", engineSource(plan));

  const emitter = new PreludeEmitter(new Ownership(plan));
  const { image } = emitter;
  emitter.checking = !!order.check;
  emitter.profile = needs.profile && {
    leanings: new Leanings(needs.profile.leanings),
    marked: new Set(needs.profile.marked),
    isCovered: needs.profile.isCovered,
  };
  const { SEGMENT } = RUNTIME;
  if (needs.room) emitter.lane = (image.reserve(needs.room + SEGMENT) + SEGMENT) & -SEGMENT;
  emitter.useAreas();
  const { data, writeOut } = dataOfPrelude(emitter, values);
  deliver(
    "data",
    Object.assign(data, { denied: [...words.denied], showsMatches: snapshot.realm.__mentions.lastMatch }),
  );
  const code = { ...(await codeOfPrelude(emitter, writeOut)), caveats: caveats(snapshot) };
  return { engine, data, code: deliver("code", code) };
}
export function planOfPrelude(inference: PreludeInference, without: string[]) {
  inference.run();
  progress(`the prelude has ${inference.instances.size} instances after ${inference.snapshot.work} steps`);
  const plan = new Plan(inference, { without });
  for (const [i, what] of plan.errors) throw new Error(`unsupported: ${what}\n  in ${locate(plan, "", i)}`);
  return plan;
}
export function dataOfPrelude(emitter: PreludeEmitter, values: Map<string, unknown>) {
  const { image, inference } = emitter;
  const { prelude } = inference.snapshot;
  const addresses = new Map(values.entries().map(([code, value]) => [code, image.address(value)]));
  for (const code of PROTOTYPES) addresses.set(code, image.address(prelude(code)));
  const [helpers, thrown] = [Array.from(prelude("HELPERS"), f => image.address(f)), emitter.thrownAddress];
  const { code: writeOut, data: bytes, ...fields } = emitter.dataOfProgram();
  const data = {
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
    denied: [] as string[],
    /** Whether the program can read `RegExp.$1`. */
    showsMatches: false,
  };
  progress(`the prelude has ${bytes.length} bytes of data`);
  return { data, writeOut };
}
export async function codeOfPrelude(emitter: PreludeEmitter, writeOut: ReturnType<typeof dataOfPrelude>["writeOut"]) {
  const [{ plan }, { snapshot }] = [emitter, emitter.inference];
  const { text: lines, names, order: usual, notes: chains } = writeOut();
  const [unlinked, positions] = [assembleUnlinked(lines), new Map(names.map((name, n) => [name, n]))];
  const code = {
    ...{ names, chains },
    entries: ENTRIES,
    order: usual,
    marks: names.map(emitter.hashOf),
    frames: emitter.frames,
    awaits: [...snapshot.awaits].map(([position, fn]) => [position, ownerOf(fn)] as const).sort(([a], [b]) => a - b),
    /** Where the address of a procedure goes. */
    fixups: emitter.fixups().map(([at, name]) => [at, positions.get(name)!]),
    summary: summaryOf(emitter),
    unlinked: await unlinked,
    original: process.env.BUN_STATIC_VERIFY ? await unlinked : undefined,
    spared: [] as number[],
    ...(!emitter.profile?.isCovered &&
      emitter.profile?.leanings.reorder(await unlinked, names, !plan.options.without.includes("pages"))),
  };
  progress(`the prelude has ${names.length} procedures`);
  return code;
}

export async function main() {
  const read = (name: string) => readFileSync(join(directory, name), "utf8");
  await compilePrelude(read("source"), JSON.parse(read("order"))).catch(error => deliver("error", textOfError(error)));
  process.exit();
}
