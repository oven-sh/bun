// Links the parts of a large program to the prelude.

import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FrameTable, linkProcedures, NO_TAIL_CALL, SHORTCUT_FRAMES } from "../frames";
import { Address, hashOf, HOLE } from "../image";
import { ACCESSOR, IMMORTAL, INFO, KIND, LAZY, PERMANENT, READ_ONLY, ShapedImage, TAG, UNLISTED } from "../open/image";
import type { Origins } from "../origins";
import { hashOfPattern, QUIET, withSharedSets } from "../patterns";
import { placeAt } from "../places";
import { FUNCTIONS, PART_LINKS, RUNTIME } from "../runtime";
import { HIDDEN } from "../scope";
import type { Key } from "../snapshot";
import { packSource } from "../source";
import type { LiveTable } from "../stale";
import { imageOf, progress, writeSymbols } from "../tools";
import { TYPEOF } from "../types";
import { BOX, HEAP_FIELDS } from "../words";
import { placeDeclaration, positionAt } from "./annotations";
import { B, BL } from "./arm64";
import {
  ALIGNMENT,
  CALLS,
  CODE,
  COLUMNS,
  FRAMES,
  GROUP,
  LIVE,
  NOTES,
  PIECE,
  PROCEDURE,
  SITES,
  type Assembled,
} from "./assemble";
import { DOUBTS } from "./doubts";
import { FIXED_LINKS, type CompiledPart, type Front } from "./front";
import { BUILT, SPARE, UNUSED } from "./groups";
import { Island, spread } from "./island";
import { countersFor, LeadTable } from "./leads";
import { checkLinked, originalsOf } from "./linked";
import { markOf, placeMatchers, type CompiledPattern, type LoweredMatchers, type Matchers } from "./matchers";
import { clearOrders } from "./orders";
import { FIRST_FUNCTION, positionOfId, type Callee } from "./outline";
import { FINDS_DANGLING } from "./owned";
import { allStructs } from "./packing";
import type { Plan } from "./prebuilt";
import type { Stages } from "./prelude";
import {
  CLOCK,
  emptyProfile,
  foreseenBeside,
  mismatchesBeside,
  patternsBeside,
  saveProfile,
  shapesBeside,
  textsBeside,
  wronglyRemoved,
} from "./profile";
import { ColdReads, LARGE_CODE } from "./reads";
import { rosterPlacers } from "./rosters";
import { wordsOfBuiltin } from "./sealed";
import { placeShapes } from "./shapes";
import { FIRST_PIECE } from "./split";
import { wordsOfStores } from "./stores";
import { isTailPlace } from "./tails";
import { findUnsteady, whereaboutsOf, type Declaration } from "./unsteady";
import type { Description, Withdrawal } from "./worker";

/** The name of a longer string is rarely a key. */
const MAX_WORD = 80;
/** A search only touches a little of a longer one. */
const MAX_HOT_PATTERN = 4096;
/** Of the patterns that are only guessed, and of all their texts. Even a short one takes kilobytes of code. */
const [MAX_GUESSES, MAX_GUESSED_LENGTH] = [256, 2 ** 16];
/** Of the batches that one process assembles. */
const MAX_COST = 2 ** 15;
/** Columns overlap, and are so many entries apart. As bytes, that has to be a multiple of COLUMN_ABSENT + 1. */
const COLUMN_STRIDE = (RUNTIME.COLUMN_ABSENT + 1) / 4;
/** Until they take this many bytes, they are four times as far apart. The first ones have the most entries. */
const ROOMY_COLUMNS = 1 << 15;
/** By zone, the kinds of links that share pages. Strings stay apart from what is written to, since cards are scanned conservatively. */
const MIXES = [[], ["sirv"], ["sirv"], ["sirv", "ofcgGF"]];
/** Longer ones would spread the others over more pages. */
const MAX_MIXED_STRING = 128;
const MAX_SHARED_NOTE = 24;
/** The least bytes of data in a program that plans its reads. See static_tier/pages.h. */
const MIN_PLANNED = +(process.env.BUN_STATIC_MIN_PLANNED ?? 8 << 20);
const [SOON, AT_ONCE, BY_PAGE, MAX_READS] = [0, 1, 2, 16];
/** Each round has a list of links for each zone. */
const ZONES = 4;
/** A variable needs its function, and that its description. */
const IMPLIED: Record<string, string> = { F: "f", f: "i" };
const { VENEER } = RUNTIME;
const numberOf = (name: string) => FUNCTIONS.get(`part_${name}`)!.index + 1;
const align = (n: number, to: number) => Math.ceil(n / to) * to;

const RUNTIME_LINKS = PART_LINKS.map(name => name.replaceAll("$$", HIDDEN));

/** The positions of these numbers of 16 bits, in ascending order. Those that are equal keep the given one. */
function sortedBy(keys: Uint16Array, given: Uint32Array) {
  const [starts, sorted] = [new Uint32Array(UNUSED + 2), new Uint32Array(keys.length)];
  for (let n = 0; n < keys.length; n++) starts[keys[n] + 1]++;
  for (let key = 0; key < UNUSED; key++) starts[key + 1] += starts[key];
  for (let n = 0; n < keys.length; n++) sorted[starts[keys[given[n]]]++] = given[n];
  return sorted;
}
const upTo = (length: number) => new Uint32Array(length).map((_, n) => n);

/** "object" and "info" are the numbers of its "f" and "i" links, and "offset" is where its code is. */
type Linked = Description & { object?: number; info?: number; offset?: number };
/** All but the table are by part. */
type Gathered = {
  assembled: Assembled[];
  functions: (Linked | undefined)[][];
  leads: { offset: number }[][];
  table: LeadTable<Linked | number>;
};

export class Linker {
  descriptions = new Map<number, Linked>();
  prelude!: Stages["data"];
  #parts: (CompiledPart & { numbers: Int32Array; assembled?: Promise<Assembled> })[] = [];
  /** Each link has a number, a name, the first group that needs it, and an address. */
  #numbers = new Map<string, number>();
  #names: string[] = [];
  #groups: number[] = [];
  /** How many batches and other links need it. Without any, it takes no room. */
  #users: number[] = [];
  /** In the order of the code that has needed them. */
  #used: number[] = [];
  #addresses = new Int32Array(0);
  /** For each round and zone, by kind, in the order of their groups. */
  #links: Record<string, number[]>[] = [];
  #reads: [from: number, to: number, how: number][] = [];
  #ownColdReads?: ColdReads;
  #zones = [RUNTIME.IMAGE, 0];
  #image!: ShapedImage;
  #sections = "";
  #patterns = new Map<string, CompiledPattern>();
  /** The names of those that are expected to be made at run time, and the ones among them that no literal has. */
  #expected: string[] = [];
  #onlyExpected = new Set<string>();
  /** The codes of the patterns that may get matchers, with where their addresses go. */
  #codes = new Map<Int32Array, number>();
  /** Where the addresses of their matchers also go. */
  #literals = new Map<Int32Array, number>();
  #matchers!: Promise<LoweredMatchers>;
  #frames!: Plan["frames"];
  #recording?: ReturnType<typeof emptyProfile>;
  /** The address of `Parts` of parts.h. */
  #table = 0;
  /** Where the address of a function goes. */
  #codeAddresses: [at: number, id: number][] = [];
  /** See leads.ts. */
  #counters?: Uint8Array;
  #translations: Promise<void>[] = [];
  #counted = Promise.withResolvers<unknown>();

  constructor(private front: Front) {}
  get #profile() {
    return this.front.profile;
  }
  /** What the groups are of. */
  get #grouping() {
    return this.#profile ?? this.front.training;
  }
  get #savesPages() {
    return !this.front.options.without?.includes("pages");
  }
  get #coldReads() {
    return (this.#ownColdReads ??= new ColdReads(this.front.source.length));
  }
  /** A recording knows a pattern by its instructions. */
  get #sharesSets() {
    return this.#savesPages && !this.front.options.record;
  }
  #sets = new Map<string, number>();
  #asStored(code: Int32Array) {
    const addressOf = (run: Int32Array | string) => {
      if (typeof run === "string") return this.#image.address(run);
      const ranges = Buffer.from(run.buffer, run.byteOffset, run.byteLength).toString("latin1", 48);
      return this.#sets.getOrInsertComputed(ranges, () => this.#image.array(run));
    };
    return this.#sharesSets ? withSharedSets(code, addressOf) : code;
  }
  /** For --keep. */
  #section(name: string) {
    return (this.#sections += `${this.#image.reserve(0)} ${name}\n`);
  }
  #marked(hash: number) {
    return this.#profile?.marks[markOf(hash)] ?? UNUSED;
  }
  /** See "record_search". */
  #searched = (hash: number) => Math.min(this.#marked(hash), this.#marked(hash + 1));
  #placeOf = (group: number) => (group === UNUSED ? UNUSED : (this.#grouping?.places[group] ?? 0));
  #isCommon = (group: number) => !!this.#profile && 2 * this.#profile.runs[group] > this.#profile.runs[0];
  /** That also goes by the training. */
  #isLikely = (group: number) => this.#isCommon(group) || this.front.training?.runs[group]! >= this.#coldReads.minRuns;
  /** As in static_tier/zones.h. */
  #zoneOf(group: number) {
    const { runs } = this.#profile!;
    return group >= BUILT ? 3 : this.#isCommon(group) ? 0 : 5 * runs[group] > runs[0] ? 1 : 2;
  }
  #named(kind: string, lists = this.#links) {
    return lists.flatMap(links => links[kind]?.map(n => this.#names[n].slice(1)) ?? []);
  }
  #need(name: string, group: number) {
    const n = this.#numbers.getOrInsert(name, this.#names.length);
    if (n === this.#names.length) (this.#names.push(name), this.#groups.push(UNUSED), this.#users.push(0));
    if (group !== UNUSED && this.#groups[n] === UNUSED) this.#used.push(n);
    this.#groups[n] = Math.min(this.#groups[n], group);
    this.#users[n]++;
    if (name[0] in IMPLIED) this.#need(IMPLIED[name[0]] + name.slice(1), group);
    return n;
  }
  /** If the second round needs it after all, it gets a new number. */
  #release(name: string) {
    if (name[0] !== "p" && !--this.#users[this.#numbers.get(name)!]) this.#numbers.delete(name);
    if (name[0] in IMPLIED) this.#release(IMPLIED[name[0]] + name.slice(1));
  }
  #withdraw(withdrawals: Withdrawal[]) {
    const parts = new Map(this.#parts.map(part => [part.key, part]));
    for (const { key, procedures, links } of withdrawals) {
      const part = parts.get(key)!;
      part.descriptions = procedures.map(n => part.descriptions[n]);
      part.names = procedures.map(n => part.names[n]);
      part.numbers = part.numbers.map((link, n) => (links.has(n) ? link : (this.#release(this.#names[link]), 0)));
    }
    for (const links of this.#links) for (const kind in links) links[kind] = links[kind].filter(n => this.#users[n]);
  }

  /** Has everything compiled, and starts the assembly. Returns false if the drafts have misled it. */
  async collect(cuts?: number[]) {
    const { front } = this;
    const [first, second] = await front.rounds(cuts);
    if ((this.#profile || front.guessesHeat) && !front.options.without?.includes("leads")) {
      this.#counters = countersFor(front.source.length);
      for (const helper of front.helpers) helper.tell("useCounters", this.#counters);
    }
    for (const name of FIXED_LINKS) this.#need(name.replaceAll("$$", HIDDEN), 0);
    for (const id of front.starts) this.#need(`f${id}`, 0);
    for (const { maker } of front.foreseen.texts) this.#need(this.#linkOf(maker), 0);
    this.#expected = this.#profile ? (this.#profile.patterns ?? []) : this.#guessedPatterns();
    await this.#take(first, this.#expected);
    this.#withdraw(await front.withdrawals);
    await this.#awaitPrelude();
    this.#image = new ShapedImage(this.prelude.image);
    this.#image.symbols = this.prelude.addresses;
    const placer = this.#placer();
    await placer.next();
    progress("placed the links");
    if (second) {
      this.#assemble();
      await this.#take(second);
      if ((await front.missingInPrelude(this.#named("p"), this.#keys().has)).length) return false;
      await placer.next();
    }
    placer.finish();
    const refuted = this.#profile && front.trusts && wronglyRemoved(this.#profile, this.descriptions);
    if (refuted)
      throw new Error(
        `${positionAt(positionOfId(refuted.id))}: the recording has run code of this function that the solver takes for dead. ` +
          "If it was made with the same flags, that is a bug of the compiler: build with --without solver",
      );
    const path = front.options.saveProfile;
    const entries = path && Promise.all(front.helpers.map(helper => helper.ask("entries")));
    this.#assemble();
    this.#counted.resolve(Promise.allSettled(this.#translations));
    if (entries) {
      const { unsteady } = this.#profile!;
      const whereabouts = unsteady?.length ? whereaboutsOf(unsteady, this.#declarations(), front.source) : undefined;
      const texts = front.foreseen.texts.map(({ text }) => text);
      saveProfile(path, { ...this.#profile!, whereabouts, texts: texts.length ? texts : undefined }, await entries);
    }
    return true;
  }
  #declarations() {
    const [{ variables, systemEnd }, all] = [this.front.outline, [] as Declaration[]];
    const add = (name: string, position: number, link: string) =>
      position >= systemEnd && all.push({ name, position, address: this.#addresses[this.#numbers.get(link)!] });
    for (const [name, top] of variables)
      if (top.kind === "lazy") add(name, positionOfId(top.id), "G" + top.id);
      else if (top.kind === "variable") add(name, top.at, top.initial ? "F" + top.initial : "G" + name);
    for (const kind of "gG")
      for (const link of this.#named(kind)) {
        const [name, number, rest] = link.split(" ");
        if (rest === "step") add(name, positionOfId(+number), kind + link);
        else if (kind === "G") add(name, +number, kind + link);
      }
    return all;
  }
  #guessedPatterns() {
    const { record, without } = this.front.options;
    // A recording only notes the patterns that it does not have.
    if (record || without?.includes("patterns")) return [];
    let length = 0;
    const names = [...this.front.guessedPatterns].sort((a, b) => a.length - b.length);
    return names.slice(0, MAX_GUESSES).filter(name => (length += name.length) <= MAX_GUESSED_LENGTH);
  }
  /** "recorded" are the patterns that are made at run time. */
  async #take(round: AsyncGenerator<CompiledPart>, recorded: string[] = []) {
    const [{ front }, first] = [this, this.#addresses.length];
    const compiling: Promise<void>[] = [];
    const compile = (names: string[]) => {
      if (!names.length) return;
      const asked = front.assistant.ask("patterns", names);
      compiling.push(asked.then(all => all.forEach((pattern, n) => this.#patterns.set(names[n], pattern))));
      compiling.at(-1)!.catch(() => {});
    };
    compile(recorded);

    for await (const part of round) {
      compile(part.links.filter(name => name[0] === "r" && !this.#numbers.has(name)).map(name => name.slice(1)));
      const numbers = new Int32Array(part.links.map((name, n) => this.#need(name, part.groups[n])));
      if (!part.isDraft) this.#parts.push({ ...part, links: [], groups: [], numbers });
      for (const d of part.descriptions as Linked[]) {
        const draft = this.descriptions.get(d.id);
        ((d.object = draft?.object), (d.info = draft?.info), (d.offset = undefined));
        this.descriptions.set(d.id, d);
      }
    }
    await Promise.all(compiling);
    // Those come behind the literals, which get matchers first.
    const last =
      recorded.length && this.#groups.reduce((a, b) => (b < BUILT && this.#placeOf(b) > this.#placeOf(a) ? b : a), 0);
    for (const name of recorded) if (!this.#numbers.has("r" + name)) this.#onlyExpected.add("r" + name);
    for (const name of recorded) this.#need("r" + name, name.length > MAX_HOT_PATTERN ? UNUSED : last);
    const groups = new Uint16Array(this.#groups.slice(first)).map((group, n) => {
      const name = this.#names[first + n];
      // Whoever has made it, a function is needed by its calls.
      if (group >= BUILT && (name[0] === "f" || name[0] === "i"))
        group = Math.min(group, this.descriptions.get(+name.slice(1))?.group ?? UNUSED);
      // A pattern is needed by its searches.
      const code = name[0] === "r" && this.#profile && group !== UNUSED && this.#patterns.get(name.slice(1))?.code;
      if (code) return Math.min(group, this.#searched(hashOfPattern(code)));
      // A key that is made at run time finds its string.
      const isWord = this.#profile && name[0] === "s" && name.length <= MAX_WORD;
      return isWord ? Math.min(group, this.#marked(hashOf(name.slice(1)))) : group;
    });
    const places = groups.map(this.#placeOf);
    // What is written to takes fewer pages if it stays together.
    const zoneOf = (group: number, kind: string) =>
      group === UNUSED
        ? 3
        : !this.#profile || "BcKgGFS".includes(kind)
          ? 0
          : Math.min(this.#zoneOf(group % BUILT) + +(group >= BUILT), 2);
    const order: number[] = [];
    for (const n of this.#used.splice(0)) if (n >= first) order.push(n - first);
    for (let n = 0; n < places.length; n++) if (this.#groups[first + n] === UNUSED) order.push(n);
    const lists: Record<string, number[]>[] = Array.from({ length: ZONES }, () => ({ all: [] }));
    for (const n of sortedBy(places, new Uint32Array(order))) {
      const name = this.#names[first + n];
      const [kind, zone] = [name[0], zoneOf(groups[n], name[0])];
      const links = lists[zone && kind === "s" && name.length > MAX_MIXED_STRING ? ZONES - 1 : zone];
      ((links[kind] ??= []).push(first + n), links.all.push(first + n));
    }
    this.#links.push(...lists);
    progress(`emitted ${this.descriptions.size} functions with ${this.#names.length} links`);
  }
  /** What the program may use as a key. */
  #keys() {
    const more = new Set(this.#named("p").flatMap(wordsOfBuiltin));
    return {
      has: (word: string) => more.has(word) || this.#numbers.has(`s${word}`),
      all: () => [...more, ...this.#named("s").filter(word => word.length <= MAX_WORD)],
    };
  }
  async #awaitPrelude() {
    const { front } = this;
    const { record, without } = front.options;
    const preferred = new Set<Int32Array>();
    for (const n of without?.includes("patterns") ? [] : this.#links.flatMap(({ r }) => r ?? [])) {
      const { code, source } = this.#patterns.get(this.#names[n].slice(1))!;
      if (!code || (this.#profile && !front.hasFloor && this.#groups[n] === UNUSED)) continue;
      this.#codes.set(code, 0);
      const isBusyInYarr = this.#marked(Bun.hash.crc32(Buffer.from(source, "utf16le"))) !== UNUSED;
      // A guess takes no matcher from a literal.
      if (this.#profile ? isBusyInYarr : !this.#onlyExpected.has(this.#names[n])) preferred.add(code);
    }
    const codes = [...this.#codes.keys()];
    const areBusy = codes.map(code => this.#marked(hashOfPattern(code)) !== UNUSED || preferred.has(code));
    this.#matchers = front.assistant.ask("lowerMatchers", codes, !!record, areBusy, this.#sharesSets, !!this.#profile);
    this.#matchers.catch(() => {});

    const recording = (this.#recording = record
      ? emptyProfile(front.source, [...this.descriptions.values()])
      : undefined);
    const keys = this.#keys();
    this.prelude = await front.dataOfPrelude(this.#named("p"), keys.has, keys.all, recording?.laneSize);
    // It is found by its source as the program spells that.
    for (const name of this.#expected) this.#patterns.get(name)!.source = name.slice(name.indexOf("/") + 1);
    progress(`has the prelude and ${this.#patterns.size} patterns`);
  }

  /** Gives the links of each round their addresses. */
  #placer() {
    const [image, profile, { lane }] = [this.#image, this.#recording, this.prelude];
    const { record, check: checking } = this.front.options;
    let addresses = this.#addresses;
    const at = (name: string) => addresses[this.#numbers.get(name)!];
    const prelude = (code: string) => this.prelude.addresses.get(code)!;
    if (record)
      (writeFileSync(record, profile!.words),
        writeFileSync(patternsBeside(record), ""),
        writeFileSync(textsBeside(record), ""),
        writeFileSync(
          foreseenBeside(record),
          this.front.foreseen.texts.map(t => JSON.stringify(t.text) + "\n").join(""),
        ),
        writeFileSync(shapesBeside(record), ""));
    if (record) (writeFileSync(mismatchesBeside(record), ""), clearOrders(record));

    const bodies = new Map<number, number[]>();
    function bodyOf({ length, variant, constructs, hasPrototype, direction = 0 }: Description) {
      const key = 128 * length + 32 * (direction & 3) + 16 * +hasPrototype + 4 * variant + constructs;
      if (bodies.has(key)) return bodies.get(key)!;
      const keys: [Key, number][] = [
        ["length", UNLISTED | READ_ONLY],
        ["name", UNLISTED | READ_ONLY | LAZY],
      ];
      if (hasPrototype) keys.push(["prototype", UNLISTED | PERMANENT | LAZY]);
      const proto = `FUNCTION_PROTOTYPES[${variant}]`;
      const slots = image.values([
        length,
        undefined,
        new Address(prelude(`${variant >= 2 ? proto : "Object"}.prototype`)),
      ]);
      return bodies.set(key, [image.shape(keys), prelude(proto), slots]).get(key)!;
    }
    const variables: number[] = [];
    const variable = (value: number) => variables[variables.push(image.holds(image.array([value, 0]), "V")) - 1];
    const wordsOf = (x: number | string | string[]) =>
      typeof x === "object"
        ? [Number(BigInt(x[0]) & 0xffffffffn), Number(BigInt(x[0]) >> 32n) + BOX / 2 ** 32]
        : [typeof x === "string" ? place(this.#numbers.get(x)!) : x, 0];
    const { graph } = this.front.outline;
    const cells = new Map<string, number>();
    /** A "BuiltinCell" of dynamic.h, for an object of the prelude and keys. The library has its own. */
    function cellOf(isOfLibrary: number, ...path: string[]): number {
      const words = () =>
        path.length === 1
          ? [prelude(path[0]), 0]
          : [4, 0, cellOf(isOfLibrary, ...path.slice(0, -1)), image.dynamicKey(path.at(-1)!), 0, isOfLibrary];
      return cells.getOrInsertComputed(isOfLibrary + JSON.stringify(path), () =>
        image.holds(image.array(words()), "V"),
      );
    }
    this.#section("modules");
    // There is no module 0, so it has run.
    const progress = image.array(graph.map((_, n) => +!n));
    const modules = image.array(
      graph.map(([id, ...imports]) => {
        const halves = new Uint16Array([0, 0, ...imports.flatMap(n => (n < 0xffff ? n : [0xffff, n, n >> 16])), 0]);
        const module = image.bytes(new Uint8Array(halves.buffer));
        return (id && this.#codeAddresses.push([module, id]), module);
      }),
    );
    const FIXED = UNLISTED | READ_ONLY;
    /** It is in the image, and the profile has neither called it nor asked for its name. */
    const isIdle = (d: Linked) => !!this.#profile && d.group === UNUSED && d.named === UNUSED;
    /** By the number of an "f" or "i" link. A saved profile may name what is no function any more. */
    const described: (Linked | undefined)[] = [];
    const functionKinds = new Map<number[], number>();
    const newKind = (body: number[], constructs: number, direction = 0) => {
      const kind = image.array([...body, 0, constructs, direction >>> 0]);
      return (this.#codeAddresses.push([kind + KIND.entry, numberOf("enter")]), kind);
    };
    const kindOf = (d: Description) =>
      functionKinds.getOrInsertComputed(bodyOf(d), body => newKind(body, d.constructs, d.direction));
    // A profile, a doubt and a guard know a function by its id.
    const [hasIds, hasSource] = [record || DOUBTS || !this.front.trusts, !this.front.options.noFunctionSource];
    function infoOf(d: Linked) {
      if (addresses[d.info!]) return addresses[d.info!];
      const words = [0, d.captures, d.to, kindOf(d), 0];
      if (hasIds || hasSource) image.numbers(hasIds ? [d.id, d.from] : [d.from]);
      addresses[d.info!] = image.array(words);
      if (d.constructs) image.numbers([d.struct]);
      return addresses[d.info!];
    }
    /** Of closures whose code is the runtime's, by their captures and whether they construct. Each has a 0 in front of it. */
    const nativeInfos = (name: string, all: number[][], shape: number, slots: number) => {
      const body = [shape, prelude("Function.prototype"), slots];
      const words = all.map(([captures, constructs]) => [0, captures, 0, newKind(body, constructs), 0, 0]);
      const infos = (image.reserve(4), words.map(image.array, image));
      for (const info of infos) this.#codeAddresses.push([info + INFO.direct, numberOf(name)]);
      return infos[0];
    };
    const listOf = (values: unknown[]) => {
      const list = image.array([
        ...[IMMORTAL | TAG.array, values.length, image.values(values), values.length << 2],
        ...[image.shape([]), prelude("Array.prototype"), 0, 0],
      ]);
      return image.holdsNumbers(list, 4);
    };
    const [header, , , ...restOfCode] = new Uint32Array(
      image.slice(prelude("NO_CODE"), prelude("NO_CODE") + 32).buffer,
    );
    const structs = allStructs();
    const [declarations, { observe }] = [structs.map(() => 0), this.front.options];
    let [endOfColumns, sizeOfColumns] = [0, 0];
    // Each kind needs only those before it, and the last ones are written to.
    const kinds: Record<string, (rest: string, n: number) => number> = {
      p: prelude,
      s: text => image.address(text),
      h: key => image.dynamicKey(key),
      k: keys => image.shape(keys.split(" ").map(key => [key, 0])),
      o: keys =>
        image.shape(
          JSON.parse(keys).map((key: string | string[]) => (typeof key === "string" ? [key, 0] : [key[0], ACCESSOR])),
          0,
          !this.front.options.without?.includes("structs"),
        ),

      D: number => (declarations[+number] = placeDeclaration(image, structs[+number], prelude)),
      w: () => image.reserve(36),
      // Of bound functions: two descriptions for each number of arguments, and slots for each length. See BOUND_INFOS in parts.h.
      b: () => {
        const shape = image.shape([
          ["length", FIXED],
          ["name", FIXED | LAZY],
          [HIDDEN + "boundTarget", LAZY],
        ]);
        const slots = image.values(Array.from({ length: 8 }, (_, n) => [n, undefined, undefined]).flat());
        const all = Array.from({ length: 10 }, (_, n) => [2 + (n >> 1), n & 1]);
        return nativeInfos(this.front.hasTimeLimits ? "stoppable_bound" : "bound", all, shape, slots);
      },
      q: text => {
        const [name, captures, constructs] = text.split(" ");
        const shape = image.shape(["length", "name"].map(key => [key, FIXED]));
        return nativeInfos(name, [[+captures, +constructs]], shape, image.values([+(name === "resolver"), ""]));
      },
      // With its description beside it, which each call reads.
      f(_, n) {
        const d = described[n];
        if (!d) return image.reserve(24);
        if (d.constructs !== 1 && !isIdle(d)) infoOf(d);
        const f = image.holdsNumbers(image.array([IMMORTAL | TAG.function, ...bodyOf(d), 0, 0]), 4);
        return (checking && image.objects.push([{ kind: "function" }, f]), f);
      },
      i(_, n) {
        const d = described[n];
        return !d ? image.reserve(20) : d.constructs !== 1 && addresses[d.object!] ? addresses[n] : infoOf(d);
      },
      // For `linkedPattern` of parts.js.
      r: name => {
        const { source, flags, code, names } = this.#patterns.get(name)!;
        const isUsed = this.#codes.has(code!);
        const stored = code && (isUsed && this.#sharesSets ? withSharedSets(code, () => 0) : this.#asStored(code));
        const view = stored && image.array([header, stored.length, isUsed ? 0 : image.numbers(stored), ...restOfCode]);
        if (view) image.holdsNumbers(view, 4);
        if (view && isUsed) this.#codes.set(code, view + 8);
        const groups = names && listOf(Array.from(names, (name, n) => (n in names ? name : HOLE)));
        const isQuiet = name.startsWith(QUIET) && this.prelude.showsMatches;
        const list = listOf([
          source,
          flags,
          view && new Address(view),
          groups && new Address(groups),
          0,
          code?.[0] ?? 0,
          ...(isQuiet ? [true] : []),
        ]);
        // See static_tier/idioms.h.
        const matcher = new Uint32Array(image.slice(list + 8, list + 12).buffer)[0] + 32;
        image.words(matcher, 0, 2 ** 30 + 2 ** 16 + (code && !isQuiet ? code[0] : 0));
        if (isUsed) this.#literals.set(code!, matcher);
        return list;
      },
      m: number => progress + 4 * +number,
      v: values => {
        const words = JSON.parse(values).flatMap(wordsOf);
        const at = image.array(words);
        for (let n = 0; n < words.length; n += 2) image.holds(at + 4 * n, "V");
        return at;
      },
      B: cell => cellOf(+cell[0], ...JSON.parse(cell.slice(1))),
      c: site => image.array([-1, 0, 0, 0, image.dynamicKey(site.slice(site.indexOf(" ") + 1)), 0]),
      // They overlap. An entry of another column differs in the bits of its shape above the position, and so is a miss.
      K: () => {
        const stride = this.#savesPages && sizeOfColumns >= ROOMY_COLUMNS ? COLUMN_STRIDE : 4 * COLUMN_STRIDE;
        sizeOfColumns += 4 * stride;
        image.array(Array(image.reserve(0) === endOfColumns ? stride : RUNTIME.COLUMN).fill(-1));
        return (endOfColumns = image.reserve(0)) - 4 * RUNTIME.COLUMN;
      },
      ...rosterPlacers(image, link => place(this.#numbers.get(link)!)),
      g: () => variable(0),
      G: () => variable(4),
      F: id => variable(place(this.#numbers.get(`f${id}`)!)),
      N: () => lane + 4 * CLOCK,
      n: id => lane + 4 * profile!.offsets.get(+id)!,
    };
    const place = (n: number): number => (addresses[n] ||= kinds[this.#names[n][0]](this.#names[n].slice(1), n));
    const next = async () => {
      const lists = this.#links.slice(-ZONES);
      (addresses = new Int32Array(this.#names.length)).set(this.#addresses);
      this.#addresses = addresses;
      while (described.length < addresses.length) described.push(undefined);
      for (const links of lists)
        for (const [kind, key] of [
          ["f", "object"],
          ["i", "info"],
        ] as const)
          for (const n of links[kind] ?? [])
            if ((described[n] = this.descriptions.get(+this.#names[n].slice(1)))) described[n][key] = n;
      for (const links of lists) {
        const own = image.reserve(0);
        const start = links === this.#links[0] ? RUNTIME.IMAGE : own;
        // A key that is made at run time is compared with these.
        const byUse = Object.groupBy(links.s ?? [], n =>
          this.#names[n].length > MAX_WORD ? 2 : +!/^([\w$-]{1,32}|..)$/.test(this.#names[n]),
        );
        // Setting up a class writes to it, and so does the first read of a name or a prototype.
        const isRead = (d?: Linked) => +(!!d && d.named !== UNUSED);
        const byKind = Object.groupBy(links.f ?? [], n => (described[n]?.constructs === 1 ? 2 : isRead(described[n])));
        [links.s, links.f] = [byUse, byKind].map(lists => Object.values(lists).flat() as number[]);
        const mixes = this.#profile && this.#savesPages ? MIXES[lists.indexOf(links)] : [];
        for (const first in kinds) {
          const kind = mixes.find(mix => mix.includes(first)) ?? first;
          if (kind[0] !== first) continue;
          this.#section(kind + this.#links.indexOf(links));
          const all = kind === first ? (links[kind] ?? []) : links.all.filter(n => kind.includes(this.#names[n][0]));
          for (const n of all) {
            const zone = this.#profile && first !== "s" ? this.#zoneOf(this.#groups[n]) : 0;
            if (zone !== this.#zones.at(-1)) this.#zones.push(image.reserve(0), zone);
            place(n);
          }
          // The facts and the plans pass through this thread.
          await new Promise(setImmediate);
        }
        if (lists.indexOf(links) < 2) this.#reads.push([start, image.reserve(0), SOON]);
        if (this.#profile && links === lists[0]) this.#coldReads.atOnce(own, image.reserve(0));
        if (this.#profile && links === lists.at(-1)) this.#coldReads.byPage(own, image.reserve(0));
      }
      this.#section("descriptions");
      for (const { f } of lists)
        for (const n of f) if (described[n]) image.words(addresses[n] + 20, infoOf(described[n]));
    };
    const finish = () => {
      this.#section("texts");
      const texts = this.front.foreseen.texts.map(({ text }) => image.address(text));
      this.#section("shapes");
      const start = image.reserve(0);
      const claims = this.#links.flatMap(({ S }) => S ?? []);
      const shapes = placeShapes(
        image,
        claims.map(n => this.#names[n]),
        at,
      );
      for (const n of claims) addresses[n] = shapes.addresses.get(this.#names[n])!;
      for (const { T = [] } of this.#links) for (const n of T) addresses[n] = shapes.table;
      const starts = this.front.starts.filter(id => positionOfId(id) < this.front.foreseen.from);
      this.#table = image.array([
        ...[...Array(3).fill(0), this.prelude.thrown],
        image.array([...starts.map(id => at(`f${id}`)), 0]),
        image.array([...(checking ? variables : []), 0]),
        ...[lane, profile?.words.byteLength ?? 0, record ? image.bytes(Buffer.from(`${resolve(record)}\0`)) : 0],
        ...[
          structs.length > 1 ? image.array(declarations) : 0,
          observe ? image.bytes(Buffer.from(`${resolve(observe)}\0`)) : 0,
        ],
        ...[this.#placeForeseen(texts), modules, progress],
        ...[prelude("ARGUMENTS"), ...TYPEOF.map(name => image.address(name)), ...this.prelude.helpers],
        ...RUNTIME_LINKS.map(at),
      ]);
      this.#reads.push([start, image.reserve(0), SOON]);
    };
    return { next, finish };
  }

  /** What most runs have needed comes last, next to the like of the parts. "common" is where that begins. */
  #arrange(prelude: Stages["code"], matchers: Matchers, noted: (address: number, note: number) => void) {
    const [names, order] = [[...prelude.names], [...prelude.order]];
    const groups = prelude.marks.map(hash => this.#grouping?.marks[markOf(hash)] ?? UNUSED);
    if (this.#grouping) groups.fill(0, 0, prelude.entries.length);
    for (const n of prelude.spared) (order.push(names.length), names.push(names[n]), groups.push(groups[n] | BUILT));
    const first = names.length;
    matchers.marks.forEach((mark, n) => {
      (order.push(first + matchers.order[n]), names.push(matchers.names[n]));
      groups.push(mark ? this.#searched(mark) : UNUSED);
    });
    order.sort((a, b) => this.#placeOf(groups[b]) - this.#placeOf(groups[a]));
    const { code, live, sites, starts } = linkProcedures([prelude.unlinked, matchers.unlinked], order, noted);
    if (prelude.original) {
      const placed = new Set(order);
      const originals = originalsOf(prelude.original, names, starts, RUNTIME.CODE).filter((_, n) => placed.has(n));
      const met = checkLinked(code, originals);
      progress(`verified ${JSON.stringify(met)} in the prelude`);
      checkLinked(code, originalsOf(matchers.unlinked, matchers.names, starts.slice(first), RUNTIME.CODE));
    }
    for (const [at, n] of prelude.fixups) this.#image.words(at, starts[n]);
    for (const [at, n, sign = 0] of matchers.fixups) this.#image.words(at, starts[first + n] + sign * 2 ** 31);
    const common = starts[order.find(n => this.#isCommon(groups[n]))!];
    const likely = starts[order.find(n => this.#isLikely(groups[n]))!];
    const used = starts[order.find(n => groups[n] < BUILT)!];
    return { code, live, sites, starts, common, likely, used, symbols: order.map(n => [starts[n], names[n]] as const) };
  }
  /** Those that have all of their addresses by now. Shapes get theirs last. */
  #assemble() {
    const [parts, addresses, { keep }] = [this.#parts, this.#addresses, this.front.options];
    const ready = parts.filter(part => !part.assembled && (this.#table || part.numbers.every(link => addresses[link])));
    const byHelper = Map.groupBy(ready, part => part.helper);
    // Each helper runs a back end, and some finish early.
    const threads = Math.ceil(navigator.hardwareConcurrency / Math.ceil(byHelper.size / 2));
    for (const [helper, own] of byHelper)
      while (own.length) {
        let cost = 0;
        const batch = own.splice(0, own.findIndex(part => (cost += part.cost) > MAX_COST) + 1 || own.length);
        const orders = batch.map(({ key, numbers }) => ({
          key,
          addresses: numbers.map(link => addresses[link]),
          keep: keep && join(keep, `part${key}.ir`),
        }));
        const keys = batch.map(part => part.key);
        const translated = helper.ask("translate", orders, threads);
        const asked = translated
          .then(() => this.#counters && this.#counted.promise)
          .then(() => helper.ask("assemble", keys));
        this.#translations.push(translated);
        batch.forEach((part, n) => (part.assembled = asked.then(all => all[n])).catch(() => {}));
      }
  }
  /** Returns the image. The table of frames may be left to its plan. */
  async link(origins: Origins, defersFrames: boolean) {
    const { source, system, options } = this.front;
    const recorded_patterns = this.#recordedPatterns();
    const [image, traces] = [this.#image, new FrameTable(source, origins, system)];
    traces.addShortcuts();
    this.#section("matchers");
    const matchers = image.reserve(0);
    const placed = await placeMatchers(
      image,
      [...this.#codes.keys()],
      this.prelude.lane,
      await this.#matchers,
      this.#literals,
      mark => this.#placeOf(this.#searched(mark)),
      code => this.#asStored(code),
    );
    this.#reads.push([...placed.used, SOON]);
    this.#codes.values().forEach((at, n) => image.words(at, placed.addresses[n]));
    await new Promise(setImmediate);
    this.#section("atoms");
    const isPlanned = this.#profile && this.#savesPages && image.reserve(0) - RUNTIME.IMAGE >= MIN_PLANNED;
    const reads = isPlanned ? image.reserve(12 * MAX_READS) : 0;
    const { data, ...fields } = image.finish(hash => !!isPlanned && this.#marked(hash) === UNUSED);
    this.#reads.push([fields.atoms, fields.rare_atoms, SOON]);
    if (options.keep) writeFileSync(join(options.keep, "data.map"), this.#section("end"));
    // This takes long, so the helpers get their last requests first.
    await this.#counted.promise;
    await new Promise(setImmediate);
    const kept = packSource(options.noFunctionSource ? "" : origins.asWritten(source, system?.source.length));
    const [compiled, prelude] = await Promise.all([placed.code, this.front.prelude.result("code")]);
    progress("has the matchers and the code of the prelude");
    for (const [position, owner] of prelude.awaits) traces.addFrame(position, owner, placeAt(position));
    const inferred = this.#arrange(prelude, compiled, (address, note) => {
      for (const n of prelude.chains[note]) traces.addFrame(address, ...prelude.frames[n]);
    });
    const gathered = await this.#gather();
    this.front[Symbol.dispose]();
    progress(`emitted ${data.length} bytes of data`);
    const { code, notes, symbols, rare, ...zones } = this.#join(
      inferred.code,
      inferred.live,
      inferred.sites,
      gathered,
      traces,
    );
    const coldReads = this.#coldReads;
    this.#readCodeSparingly(inferred, zones);
    this.#readDataSparingly(matchers, fields.atoms);
    coldReads.atOnce(fields.atoms, fields.pieces);
    if (!this.#profile && code.length >= LARGE_CODE) coldReads.dropSmallReads();
    if (rare) this.#reads.push([inferred.common, rare, AT_ONCE]);
    if (reads) image.words(reads, ...this.#reads.flat());
    if (options.keep) writeFileSync(join(options.keep, "removed.txt"), this.#removed());
    if (options.keep) await writeSymbols(options.keep, [...inferred.symbols, ...symbols()], code.length);
    return imageOf(
      {
        ...this.prelude.fields,
        ...fields,
        ...Object.fromEntries(prelude.entries.map((name, n) => [name, inferred.starts[n]])),
        parts: this.#table,
        has_system: +!!system,
        moves: +!this.front.options.without?.includes("moving"),
        compresses: +!this.front.options.without?.includes("compression"),
        compresses_at_work: +!this.front.options.without?.includes("cold"),
        aids_patterns: +!this.front.options.without?.includes("automata"),
        ...HEAP_FIELDS,
        finds_dangling: +FINDS_DANGLING,
        trims: +!this.front.options.without?.includes("trimming"),
        sleeps: +!!this.front.options.withDormancy,
        lanes: +!this.front.options.without?.includes("lanes"),
        tours: +!!this.front.options.withTours,
        inlines_files: +!!options.inlinesFiles,
        recorded_patterns,
        reads,
        maps_by_page: +(this.#savesPages && !!options.mapByPage && !reads),
      },
      {
        data,
        code,
        notes,
        kinds: image.kinds(data.length),
        sites: inferred.sites,
        live: inferred.live.finish(),
        quotes: Buffer.alloc(0),
        source: kept,
        frames: defersFrames ? Buffer.alloc(8) : await this.#frames(),
      },
      system && this.#grouping && this.#savesPages && !isPlanned ? coldReads.words : [],
    );
  }
  /** The prelude ends with what most runs need, and the parts begin with that. */
  #readCodeSparingly(
    { used, likely }: { used: number; likely: number },
    { unlikely, own, unused, end }: { unlikely: number; own: number[]; unused: number; end: number },
  ) {
    const reads = this.#coldReads;
    reads.atOnce(likely, unlikely);
    reads.inPieces(RUNTIME.CODE, this.#profile ? used : likely);
    reads.inPieces(this.#profile ? unused : own[1], end);
    if (this.#profile) return;
    reads.inPieces(unlikely, own[0]);
    reads.startAtOnce(own[0], own[1]);
  }
  #readDataSparingly(matchers: number, atoms: number) {
    const [reads, { fields, image, startOfSeldom }] = [this.#coldReads, this.prelude];
    const own = RUNTIME.IMAGE + image.bytes.length;
    // Two tables have a row for each tag, and few tags have a class.
    const endOfTables = fields.descriptions + 64 * fields.tags;
    reads.atOnce(RUNTIME.IMAGE, fields.outlines);
    reads.byPage(fields.outlines, endOfTables);
    reads.atOnce(endOfTables, startOfSeldom);
    reads.byPage(startOfSeldom, own);
    if (!this.#profile) reads.startAtOnce(own, matchers);
    reads.byPage(matchers, atoms);
  }
  /** For --keep. */
  #removed() {
    const lines = new Set<string>();
    for (const { descriptions, names } of this.#parts)
      descriptions.forEach(({ from, removed }, n) => {
        if (removed) lines.add(`${names[n]}@${from}${removed[0] ? " blocks " + removed.join(" ") : ""}\n`);
      });
    return [...lines].join("");
  }
  /** What a sealed build evaluates: all that the profile has seen run. */
  async plan(): Promise<Plan> {
    const { graph, variables } = this.front.outline;
    const codeOf = (id: number) => RUNTIME.CODE + this.descriptions.get(id)?.offset!;
    const groupOf = (id: number) => (this.#profile ? (this.descriptions.get(id)?.group ?? UNUSED) : 0);
    const used = (ids: number[]) =>
      [...new Set(ids)]
        .filter(id => id && groupOf(id) !== UNUSED && this.descriptions.get(id)?.removed?.[0] !== 0)
        .sort((a, b) => (groupOf(a) % BUILT) - (groupOf(b) % BUILT));
    const numbers = new Map(graph.map(([id], n) => [id, n]));
    const [loaders, lazy, required] = [[] as number[], [] as number[], new Set<number>()];
    for (const [name, top] of this.#profile || this.#recording ? variables : [])
      if (top.kind === "lazy" && top.takes !== "state") lazy.push(top.id);
      else if (top.kind === "function" && name.startsWith("__system_load_")) loaders.push(top.callee.id);
    for (const [, name] of this.front.source.matchAll(/__toCommonJS\((exports_[\w$]+)\)/g)) {
      const top = variables.get(name);
      if (top?.kind === "lazy") required.add(top.id);
    }
    const toCommonJS = variables.get("__toCommonJS");
    const converter = toCommonJS?.kind === "function" ? codeOf(toCommonJS.callee.id) : 0;
    const at = (link: string) => this.#addresses[this.#numbers.get(link)!];
    const variableAt = (name: string, top = variables.get(name)) =>
      top ? at(top.kind === "function" ? "f" + top.callee.id : "G" + (top.kind === "lazy" ? top.id : name)) : 0;
    const { unsteady, whereabouts = [] } = this.#profile ?? {};
    const differing = unsteady?.length
      ? findUnsteady(unsteady, whereabouts, this.#declarations(), this.front.source)
      : [];
    const declared: number[] = [];
    for (const [name, top] of variables) {
      const after = top.kind === "lazy" ? top.after : top.kind === "variable" && !top.isAssigned && [0, 0];
      const address = after && variableAt(name, top);
      if (address) declared.push(address, ...after);
    }
    return {
      frames: this.#frames,
      modules: graph.length,
      declared,
      zones: this.#profile && this.#savesPages ? this.#zones : [],
      unsteady: differing.flatMap(d => d.address || []),
      stores: wordsOfStores(await this.front.stores, at, variableAt),
      steps: [
        ...used([...numbers.keys()]).map(id => [numbers.get(id)!, 0]),
        ...(this.#recording
          ? lazy.filter(id => at("G" + id)).map(id => [codeOf(id), at("G" + id)])
          : used([...loaders, ...lazy]).map(id => [codeOf(id), required.has(id) ? converter : 0])),
      ] as Plan["steps"],
      names: () => {
        const names = new Map<number, string>();
        for (const kind of "gG") for (const name of this.#named(kind)) names.set(at(kind + name), name.split(" ")[0]);
        for (const [name, top] of variables)
          if (top.kind === "lazy") names.set(codeOf(top.id), name).set(at("G" + top.id), name);
          else if (top.kind === "function") names.set(codeOf(top.callee.id), name).set(at("f" + top.callee.id), name);
          else if (top.kind === "module") names.set(top.number, name);
          else if (top.kind === "variable" && top.initial) names.set(at("F" + top.initial), name);
        return names;
      },
    };
  }
  /** For "re_recorded" of patterns.h: a count, the hashes or lengths of the sources in ascending order, and the patterns. */
  #linkOf(maker: string) {
    return `f${(this.front.outline.variables.get(maker) as { callee: Callee }).callee.id}`;
  }
  /** "Foreseen" of foreseen.h, or 0. */
  #placeForeseen(addresses: number[]) {
    const [image, { texts }] = [this.#image, this.front.foreseen];
    if (!texts.length) return 0;
    const rows = texts.map(({ text, opening, maker }, n) => {
      let checksum = 0;
      for (let at = 0; at < text.length; at++) checksum = (31 * checksum + text.charCodeAt(at)) >>> 0;
      return [text.length, checksum, opening, addresses[n], this.#addresses[this.#numbers.get(this.#linkOf(maker))!]];
    });
    const ends = image.numbers([...texts.flatMap(({ at, sloppyEnds }) => sloppyEnds.map(end => at + end)), 0]);
    return image.numbers([ends, rows.length, ...rows.sort((a, b) => a[0] - b[0] || a[1] - b[1]).flat()]);
  }
  #recordedPatterns() {
    const keyOf = ({ source }: CompiledPattern) => (source.length > 8192 ? source.length : hashOf(source));
    const hashes = new Map(this.#expected.map(name => [name, keyOf(this.#patterns.get(name)!)]));
    const names = [...hashes.keys()].sort((a, b) => hashes.get(a)! - hashes.get(b)!);
    return this.#image.array([
      names.length,
      ...names.map(name => hashes.get(name)!),
      ...names.map(name => this.#addresses[this.#numbers.get("r" + name)!]),
    ]);
  }
  /** The code that comes first, a jump to each function of the runtime, then the parts. */
  /** Does what it can with each part while the helpers are busy with the next. */
  async #gather() {
    const all: Gathered = { assembled: [], functions: [], leads: [], table: new LeadTable() };
    for (const part of this.#parts) part.assembled!.catch(() => {});
    for (const { ids } of this.#parts) all.functions.push(ids.map(id => this.descriptions.get(id)));
    for (const [n, known] of all.functions.entries()) {
      const { leads } = (all.assembled[n] = await this.#parts[n].assembled!);
      all.leads[n] = leads.map(lead =>
        all.table.add(lead, lead.callee < FIRST_FUNCTION ? lead.callee : (known[lead.callee - FIRST_FUNCTION] ?? 0)),
      );
    }
    return all;
  }
  #join(
    first: Buffer,
    live: LiveTable,
    sites: number[],
    { assembled, functions, leads, table }: Gathered,
    traces: FrameTable,
  ) {
    const [image, parts, checking] = [this.#image, this.#parts, !!this.front.options.check];
    // All that follows is by the number of a piece.
    const count = assembled.reduce((sum, { pieces }) => sum + pieces.length / COLUMNS - 1, 0);
    const [partOf, rows, starts, noteStarts] = [0, 1, 2, 3].map(() => new Uint32Array(count));
    const [places, turns, placesOfNotes] = [0, 1, 2].map(() => new Uint16Array(count));
    const described: Linked[] = [];
    assembled.forEach(({ pieces }, part) => {
      for (let row = 0; row + COLUMNS < pieces.length; row += COLUMNS) {
        const d = parts[part].descriptions[pieces[row + PROCEDURE]];
        const n = described.push(d) - 1;
        [partOf[n], rows[n], places[n]] = [part, row, this.#placeOf(pieces[row + GROUP])];
        if (d.id % 4 === 3 && this.descriptions.get(d.id) !== d) places[n] = UNUSED;
        turns[n] = d.turn;
        placesOfNotes[n] = this.#placeOf(Math.max(pieces[row + PIECE] && pieces[row + GROUP], d.named));
      }
    });
    const column = (n: number, which: number) => assembled[partOf[n]].pieces[rows[n] + which];
    // The profile counts the calls that are now inlined too. So a function is only needed by the runs that have another way to it.
    const [firsts, reached, work] = [new Map<Linked, number>(), new Map<Linked, number>(), [] as Linked[]];
    for (let n = count; n--;)
      if (this.#savesPages && described[n].group < BUILT && places[n] < BUILT) firsts.set(described[n], n);
    const reach = (d: Linked | undefined, group: number) => {
      if (d && firsts.has(d) && (group = Math.max(group, d.group)) < (reached.get(d) ?? BUILT))
        (reached.set(d, group), work.push(d));
    };
    for (const d of firsts.keys())
      if (d.info !== undefined && this.#groups[d.info] !== UNUSED) reach(d, this.#groups[d.info] % BUILT);
    for (const [, id] of this.#codeAddresses) reach(this.descriptions.get(id), 0);
    for (const d of work)
      for (let n = firsts.get(d)!; described[n] === d; n++) {
        const [{ calls }, group] = [assembled[partOf[n]], Math.max(column(n, GROUP), reached.get(d)!)];
        for (let at = column(n, CALLS) + 1, end = column(n, COLUMNS + CALLS); group < BUILT && at < end; at += 2)
          if (calls[at] >= FIRST_FUNCTION && calls[at] < FIRST_PIECE)
            reach(functions[partOf[n]][calls[at] - FIRST_FUNCTION], group);
      }
    for (const [d, first] of firsts)
      for (let n = first; described[n] === d; n++) {
        const group = Math.max(reached.get(d) ?? BUILT - 1, column(n, GROUP));
        assembled[partOf[n]].pieces[rows[n] + GROUP] = group;
        places[n] = group === BUILT - 1 ? group : this.#placeOf(group);
      }
    // What no run has needed is in the order of the source, where a branch tends to be near what only it calls.
    // Where only the system library has run, the rest keeps the turns of heat.ts.
    const endOfProfiled = this.front.training && !this.#profile ? this.front.system!.source.length : Infinity;
    for (let n = 0; this.#grouping && n < count; n++)
      if (column(n, GROUP) === SPARE) [places[n], turns[n]] = [BUILT, places[n - column(n, PIECE)]];
      else if (places[n] >= BUILT && described[n].from < endOfProfiled)
        ((places[n] = UNUSED), (turns[n] = (described[n].from / this.front.source.length) * UNUSED));
    let order = upTo(count);
    // Neighbors in the source tend to run together, but those of a long statement may have been compiled far apart.
    for (const shift of this.#profile || !this.#savesPages ? [] : [0, 16])
      order = sortedBy(
        new Uint16Array(count).map((_, n) => described[n].from >>> shift),
        order,
      );
    order = sortedBy(places, sortedBy(turns, order));
    /** By the number of a function of the runtime. */
    const offsets = Int32Array.from({ length: FUNCTIONS.size + 1 }, (_, n) => first.length + VENEER * (n - 1));
    if (FUNCTIONS.size >= FIRST_FUNCTION) throw new Error("The runtime has more functions than FIRST_FUNCTION allows");
    const start = first.length + VENEER * FUNCTIONS.size;
    let size = start;
    for (const n of order)
      size = (starts[n] = align(size, column(n, ALIGNMENT))) + column(n, COLUMNS + CODE) - column(n, CODE);
    size = spread(starts, size);
    const island = new Island(starts, start, size, table.size, () =>
      assembled.reduce(
        (sum, { calls }) => calls.reduce((n, word) => n + +(word >= FIRST_PIECE), sum),
        table.all.length,
      ),
    );
    const firstLead = size + island.size;
    described.forEach((d, n) => {
      d.offset ??= starts[n];
      d.owner.callee = d.object ? this.#addresses[d.object] : 0;
    });
    const code = Buffer.alloc(align(firstLead + table.size, RUNTIME.SEGMENT));
    first.copy(code);
    const insert = (at: number, bits: number) => code.writeInt32LE(code.readInt32LE(at) | bits, at);
    for (const { index } of FUNCTIONS.values()) {
      const [at, slot] = [offsets[index + 1], RUNTIME["&state.functions"] + 8 * index];
      // jmp [slot], or movz x16 and ldr x16 and br x16.
      if (process.arch === "x64") (insert(at, 0x2524ff), insert(at + 3, slot));
      else
        [0xd2a00010 | ((slot >>> 16) << 5), 0xf9400210 | ((slot & 0xffff) << 7), 0xd61f0200].forEach((word, n) =>
          insert(at + 4 * n, word),
        );
    }
    // An executable at a fixed address is in reach of a call on x64.
    const addresses = [...FUNCTIONS.values()].map(f => f.addresses[+checking]);
    const isInReach = process.arch === "x64" && addresses.every(address => address < RUNTIME.IMAGE);
    if (isInReach) addresses.forEach((address, n) => (offsets[n + 1] = address - RUNTIME.CODE));
    const runtime = (name: string) => RUNTIME.CODE + offsets[numberOf(name)];
    for (const [at, id] of this.#codeAddresses)
      image.words(at, RUNTIME.CODE + (offsets[id] ?? this.descriptions.get(id)!.offset));
    for (const [at, name] of this.prelude.shortcuts) image.words(at, runtime(name));

    const byNote = sortedBy(placesOfNotes, order);
    let noted = 8 * count;
    // Most of those without a name only have the saved registers.
    const shared = new Map<string, number>();
    for (const n of byNote) {
      const [own, from, to] = [assembled[partOf[n]].notes, column(n, NOTES), column(n, COLUMNS + NOTES)];
      let text = "";
      if (!this.#recording && !own[from] && to - from <= MAX_SHARED_NOTE)
        for (let at = from; at < to; at++) text += String.fromCharCode(own[at]);
      if ((noteStarts[n] = text ? shared.getOrInsert(text, noted) : noted) === noted) noted += to - from;
    }
    const notes = Buffer.alloc(noted);
    const entries = functions.map(known => Uint32Array.from(known, d => d?.offset ?? 0));
    const [view, isX64] = [new DataView(code.buffer), process.arch === "x64"];
    /** Only code that tests for it first has a call of what a saved profile has taken for a function. */
    const missing = (n: number) => {
      if (this.#grouping?.saved) return start;
      throw new Error(`${described[n].owner.name} calls a function that was not compiled`);
    };

    const connect = (end: number, target: number, op: number) =>
      view.setInt32(end - 4, isX64 ? target - end : op | island.route(code, end - 4, target), true);
    for (const [end, callee] of table.write(code, firstLead))
      connect(end, (typeof callee === "number" ? callee && offsets[callee] : callee.offset) || start, B);
    const leadOffsets = leads.map(own => own.map(lead => lead.offset));
    // Part by part is faster, but the jumps of an island should be in the order of their callers.
    for (const n of island.size ? order : upTo(count)) {
      const [part, row, at] = [partOf[n], rows[n], starts[n]];
      const [own, next] = [assembled[part], row + COLUMNS];
      const { pieces, calls, leadOfCall } = own;
      code.set(own.code.subarray(pieces[row + CODE], pieces[next + CODE]), at);
      for (let from = pieces[row + NOTES], to = noteStarts[n]; from < pieces[next + NOTES];)
        notes[to++] = own.notes[from++];
      for (let site = pieces[row + SITES]; site < pieces[next + SITES]; site += 2)
        sites.push(at + own.sites[site], own.sites[site + 1]);
      for (let call = pieces[row + CALLS]; call < pieces[next + CALLS]; call += 2) {
        const [end, callee, lead] = [at + calls[call], calls[call + 1], leadOfCall[call >> 1]];
        const target =
          callee < FIRST_FUNCTION
            ? offsets[callee]
            : callee < FIRST_PIECE
              ? entries[part][callee - FIRST_FUNCTION] || missing(n)
              : starts[n - pieces[row + PIECE] + callee - FIRST_PIECE] + view.getInt32(end - 4, true);
        connect(end, lead ? leadOffsets[part][lead - 1] : target, callee < FIRST_PIECE ? BL : B);
      }
    }
    const index = new Uint32Array(notes.buffer, notes.byteOffset, 2 * count);
    order.forEach((n, position) => {
      const at = starts[n];
      [index[position], index[count + position]] = [RUNTIME.CODE + at, noteStarts[n]];
      live.add(RUNTIME.CODE + at, assembled[partOf[n]].live.subarray(column(n, LIVE), column(n, COLUMNS + LIVE)));
      const link = column(n, PIECE) ? undefined : described[n].info;
      const info = link === undefined ? 0 : this.#addresses[link];
      if (info)
        (image.words(info + INFO.captures, described[n].captures),
          image.words(info + INFO.direct, RUNTIME.CODE + at),
          image.words(info + INFO.name, noteStarts[n]));
    });
    if (process.env.BUN_STATIC_VERIFY) {
      const originals = parts.flatMap(({ descriptions, ids }, part) =>
        assembled[part].originals.map(([{ name, calls }, saves, whole], n) => ({
          ...{ ...whole, name, calls, saves, entry: (descriptions[n] as Linked).offset! },
          targetOf: (callee: number) =>
            offsets[callee] ?? this.descriptions.get(ids[callee - FIRST_FUNCTION])?.offset ?? start,
        })),
      );
      const unwinding = { bytes: notes, count, base: RUNTIME.CODE };
      progress(`verified ${JSON.stringify(checkLinked(code, originals, unwinding))}`);
    }
    function addFrames(n: number) {
      const [{ pieces, frames }, known] = [assembled[partOf[n]], functions[partOf[n]]];
      // The last addresses with a tail call, and with another frame that is left out. What remains of both is no tail call.
      let [tail, cut] = [0, 0];
      const { reader } = described[n];
      let innermost = reader;
      traces.addReader(RUNTIME.CODE + starts[n], reader);
      for (let frame = pieces[rows[n] + FRAMES], end = pieces[rows[n] + COLUMNS + FRAMES]; frame < end; frame += 3) {
        const [address, number] = [RUNTIME.CODE + starts[n] + frames[frame], frames[frame + 1]];
        const f = number >= FIRST_FUNCTION ? known[number - FIRST_FUNCTION] : undefined;
        // The program's code may be inlined in the library's, or the reverse.
        if (f) innermost = f.reader;
        if (innermost !== reader && (frame + 3 === end || frames[frame + 3] !== frames[frame])) {
          traces.addReader(address - 1, innermost);
          traces.addReader(address, (innermost = reader));
        }
        const owner = f?.owner;
        const isAdded = owner
          ? traces.addFrame(address, owner, frames[frame + 2])
          : number < FIRST_FUNCTION && traces.addFrame(address, ...SHORTCUT_FRAMES[number - 1]);
        if (isTailPlace(frames[frame + 2])) tail = address;
        else if (isAdded) continue;
        else cut = address;
        if (tail === cut) traces.addFrame(address, ...SHORTCUT_FRAMES[NO_TAIL_CALL - 1]);
      }
    }
    this.#frames = async () => {
      for (let at = 0; at < count; await new Promise(setImmediate)) order.subarray(at, (at += 512)).forEach(addFrames);
      return traces.finish();
    };
    image.words(this.#table, RUNTIME.CODE + start, count, isInReach ? addresses[0] : 0);
    const nameOf = (n: number) => parts[partOf[n]].names[column(n, PROCEDURE)].replace(/\W/g, "_");
    const symbols = (): [number, string][] => [
      [RUNTIME.CODE + first.length, "veneers"],
      ...Array.from(order, (n): [number, string] => [RUNTIME.CODE + starts[n], `${nameOf(n)}@${described[n].from}`]),
      ...(table.size ? [[RUNTIME.CODE + firstLead, "leads"] as [number, string]] : []),
    ];
    const unused = starts[order.find(n => places[n] >= BUILT)!] ?? size;
    this.#reads.push([RUNTIME.CODE + unused, RUNTIME.CODE + code.length, BY_PAGE]);
    const rare = RUNTIME.CODE + starts[order.find(n => !this.#isCommon(column(n, GROUP)))!];
    const addressAt = (position: number) => RUNTIME.CODE + (starts[order[position]] ?? size);
    const isOwn = (n: number) => described[n].from >= endOfProfiled && places[n] >= BUILT && column(n, GROUP) !== SPARE;
    return {
      ...{ code, notes, symbols, rare },
      unlikely: addressAt(order.findIndex(n => !this.#isLikely(column(n, GROUP)))),
      own: [order.findIndex(isOwn), order.findLastIndex(isOwn) + 1].map(addressAt),
      unused: RUNTIME.CODE + unused,
      end: RUNTIME.CODE + size,
    };
  }
}
