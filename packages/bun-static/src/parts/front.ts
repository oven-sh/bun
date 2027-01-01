// Takes a large program to lowered parts and a compiled prelude, on all cores. link.ts does the rest.

import { findAddressings } from "../addresses";
import { LIMITS_FROM_DISK, NAMES_VM } from "../library";
import { runsScripts } from "../loader";
import { HAS_CONTEXTS } from "../modules/awaits";
import { statementsOf } from "../parse";
import { PART_LINKS, SHORTCUTS } from "../runtime";
import { originalNames } from "../scope";
import { cutsOf } from "../skim";
import { withoutGaps, type SystemLibrary } from "../system";
import { ProgramText } from "../text";
import { progress } from "../tools";
import { annotations, checkApplied, checkBranded, fileAt, readAnnotations, useAnnotations } from "./annotations";
import { CENSUS } from "./census";
import { chunks, chunksOf, partEnds, shared, useChunks } from "./chunks";
import { newCoverage, readCoverage, type Coverage } from "./coverage";
import { DOUBTS } from "./doubts";
import { UNUSED } from "./groups";
import { distribute, Helper, PreludeCompiler } from "./helpers";
import { idsOf, inOrder } from "./ir";
import { likelyValues, LOWERED_KEYS } from "./lower";
import { outliner, TREATMENTS, type Outline } from "./outline";
import { explainGuesses, useGuesses } from "./packing";
import { patchesIn } from "./patches";
import { solve } from "./phases";
import type { Needs } from "./prelude";
import { roomFor, type Summary } from "./profile";
import { signaturesOf, startObservations } from "./proposals";
import type { Scanned } from "./scan";
import { unseal, unsealed, wordsOfBuiltin } from "./sealed";
import { mayUseStock, StockPrelude } from "./stock";
import type { ResolvedStores } from "./stores";
import { tableOf } from "./table";
import type { Batch, Lowered, Withdrawal } from "./worker";

export interface PartOptions {
  /** Each entry is a finished bundle, which imports only built-in modules and assets. It is compiled in parts, as it is. */
  noBundle?: boolean;
  /** Make an executable that counts in this file how often each block runs. */
  record?: string;
  /** Such a file. It says what gets fast paths, and what is laid out together. */
  profile?: string;
  /** With a profile, make an executable that notes in this file which of its machine code runs. */
  recordCoverage?: string;
  /** Such a file. What has not run is laid out apart. */
  coverage?: string;
  /** Write what the build reads of that recording as a small profile, which also serves other versions of the program. */
  saveProfile?: string;
  /** Also compile and save those patterns of the profile that are not known to be the program's own text. */
  keepsPatterns?: boolean;
  /** Leave the source out, as Bun's --no-compile-function-source does. The engine then loads no code from the disk either. */
  noFunctionSource?: boolean;
  noFunctionNames?: boolean;
  /** The program keeps the rules of `lint/`. Implies a build in parts. */
  sealed?: boolean;
  /** In a sealed program, infer records and embed them. Owned fields do without. */
  withRecords?: boolean;
  withEncapsulation?: boolean;
  /** Give a large program the fast paths of a small one. */
  withFloor?: boolean;
  /** Keeps pages for long buffers and texts that grow slowly and are replaced often. See static_tier/berths.h. */
  withBerths?: boolean;
  /** No fast paths where the long runs of a profile have seldom been. See thrift.ts. */
  withThrift?: boolean;
  /** Shorter pauses of the collector, for some memory and time. See static_tier/tour.h. */
  withTours?: boolean;
  /** See static_tier/unmapping.h. */
  withUnmapping?: boolean;
  /** See static_tier/bales.h. */
  withBales?: boolean;
  /** Compress the compiled patterns that are seldom used. The next search with each takes a few microseconds longer. See static_tier/stowed_patterns.h. */
  withStowing?: boolean;
  /** Make the shapes that the profile has seen. They tell which of the program's names its objects have had, also from input. See static_tier/foreseen_shapes.h. */
  withShapes?: boolean;
  /** A coverage also lays out the objects of the build. Their order tells which of them its input has led to. See survey.ts. */
  withSurvey?: boolean;
  /** Objects that are left alone take less memory, at the price of some time. See static_tier/attic.h. */
  withAttic?: boolean;
  /** The attic is only used while nobody is there, and then takes all that it can. See static_tier/hibernation.h. */
  withHibernation?: boolean;
  /** See squeezing.h. */
  withSqueezing?: boolean;
  /** A rest also compresses strings of several megabytes, which makes their next few reads slower. See cold.h. */
  withTomes?: boolean;
  /** A compressed string that is read only stays expanded until the next collection, which makes its next few reads slower. See thawed.h. */
  withRefreezing?: boolean;
  /** See reaping.h. */
  withReaping?: boolean;
  /** The memory of a surge goes back within seconds, at the price of some time. See ebbs.h. */
  withEbbs?: boolean;
  /** The copies of a huge text do not pile up, at the price of a few full collections. See dikes.h. */
  withDikes?: boolean;
  /** See static_tier/pages.h. */
  mapByPage?: boolean;
  /** Whether the loop makes the asynchronous calls on local files itself, and so waits for their disk. */
  inlinesFiles?: boolean;
  /** The text of the signatures. */
  rules?: string;
  /** Make an executable that enforces no annotations, but notes in this file which would hold. See proposals.ts. */
  observe?: string;
  /** Evaluates declarations at run time after all, and compares them with their values during the build. */
  verify?: boolean;
  check?: boolean;
  explain?: boolean;
  without?: string[];
  keep?: string;
  /** For build.ts: has all of the system library, and writes what precompiled.ts reads. */
  precompiles?: boolean;
  /** By bootstrap.ts. */
  prepared?: { cuts?: number[]; forked?: string[]; system: SystemLibrary };
}

/** Without a profile, a larger program only has fast paths in short loops and in what heat.ts takes to run most. */
const MAX_SMALL_SOURCE = 16.2e6;
const [MIN_PARTS, PART_SIZE, LONG_BATCH] = [4, 2 ** 17, 2 ** 15];
/** What the runtime and the linker need of the prelude. */
export const FIXED_LINKS = [
  ...PART_LINKS,
  ...[...SHORTCUTS.keys(), "globalThis", "ARGUMENTS", "NO_CODE"].map(code => `p${code}`),
];
export const fixed = (kind: string) => FIXED_LINKS.flatMap(name => (name[0] === kind ? name.slice(1) : []));

export type CompiledPart = Lowered & { helper: Helper; key: number; cost: number; isDraft: boolean };
const rangesOf = (ends: number[]) => ends.map((to, n) => [ends[n - 1] ?? 0, to]);
/** The long ones go first. The others keep their order, in which their results are needed. */
const costOf = ([from, to]: number[]) => Math.floor((to - from) / (8 * PART_SIZE));

const SUMMARIZED_AT_ONCE = 256;
const groupsOf = (ids: Int32Array, size: number) =>
  Array.from({ length: Math.ceil(ids.length / size) }, (_, n) => ids.subarray(size * n, size * (n + 1)));

export class Front {
  helpers: Helper[];
  /** Reads the profile and compiles the patterns. */
  assistant: Helper;
  planner: Helper;
  explanation?: (string | number)[][];
  prelude!: PreludeCompiler | StockPrelude;
  profile?: Summary;
  coverage?: Coverage;
  /** That of the system library, if the program has none. */
  training?: Summary;
  outline!: Outline;
  hasTimeLimits = false;
  mayHaveTimeLimits = false;
  /** The functions that have the top-level code. */
  starts: number[] = [];
  stores!: Promise<ResolvedStores>;
  /** From the first of two rounds. The second has those functions again. */
  withdrawals!: Promise<Withdrawal[]>;
  /** What this thread can do while it waits for the lowering. */
  meanwhile?: () => void;
  #predictor?: Helper;
  #needs!: Needs;
  #values = new Set<string>();
  #unsealed = new Set<string>();
  /** See sources.ts. */
  guessedPatterns = new Set<string>();

  constructor(
    public source: string,
    public script: string,
    public options: PartOptions,
    private takeEngine: (program: string) => void,
    public system?: SystemLibrary,
  ) {
    // Each further thread takes as much memory as the last, and saves less time.
    const [end, share] = [system?.source.length ?? 0, system?.precompiled?.writes === false ? 1 / 4 : 1 / 2];
    const size = source.length - end + (end - (system?.padding ?? 0)) * share;
    const count = Math.min(navigator.hardwareConcurrency, Math.ceil(Math.sqrt((size + 1) / 6e4)));
    this.helpers = Array.from({ length: count }, () => new Helper(source));
    if (count === navigator.hardwareConcurrency) for (const helper of this.helpers.slice(1)) helper.tell("giveWay");
    if (system?.precompiled) for (const helper of this.helpers) helper.tell("usePrecompiled", system.precompiled);
    this.assistant = new Helper(source);
    this.planner = count > 4 ? new Helper("") : this.helpers[0];
    this.#startPrelude([]);
  }
  get isSmall() {
    return !!this.options.withFloor || this.source.length - (this.system?.padding ?? 0) < MAX_SMALL_SOURCE;
  }
  solving?: ReturnType<typeof solve>;
  /** Whether a profile only adds fast paths to those that the program would have without it. */
  get hasFloor() {
    const { profile, record, without } = this.options;
    return !!profile && !record && this.isSmall && !without?.includes("heat") && !without?.includes("floor");
  }
  /** Otherwise the functions that have never run are emitted without facts, while the solver is at work. */
  get provesAll() {
    const { profile, record, check, without } = this.options;
    return !profile || this.hasFloor || !!(record || check || DOUBTS === 1 || CENSUS || without?.includes("overlap"));
  }
  get guessesHeat() {
    const { profile, record, without } = this.options;
    return (!profile || this.hasFloor) && !record && !without?.includes("heat");
  }
  /** Otherwise the solver's facts have guards. See guards.ts. */
  get trusts() {
    return !this.options.without?.includes("trust");
  }
  /** See predict/index.ts. */
  get predicts() {
    const { profile, record, without } = this.options;
    return (!profile || this.hasFloor) && !record && !without?.includes("predictions");
  }
  [Symbol.dispose]() {
    for (const helper of [...this.helpers, this.assistant, this.planner, this.#predictor, this.prelude]) helper?.stop();
  }

  /** Returns nothing if the cuts are wrong. */
  async #scan(cuts: number[], impostors: string[] = []): Promise<Outline | undefined> {
    const { source, helpers, system } = this;
    useChunks(chunksOf(source, cuts));
    for (const helper of helpers) helper.ask("useChunks", chunks).catch(() => {});
    const size = Math.min(PART_SIZE, 2 ** Math.floor(Math.log2((source.length - (system?.padding ?? 0)) / MIN_PARTS)));
    const [systemEnd, starts] = [system?.source.length ?? 0, system?.starts];
    const ends = partEnds(size, systemEnd, at => annotations && fileAt(at).owned);
    const ranges = rangesOf(starts ? [...starts.slice(1), ...ends.filter(end => end > systemEnd)] : ends);
    const results = distribute(
      helpers,
      "scan",
      ranges.map(([from, to]) => [from, to, impostors]),
      n => costOf(ranges[n]),
    );
    const [{ add, finish }, defined, missing] = [outliner(system), new Set<string>(), new Set<string>()];
    for (const [n, result] of results.entries()) {
      const part: Scanned | null = JSON.parse((await result).value || "null");
      if (!part) return void (await Promise.allSettled(results));
      if (part.callsEval && this.options.noBundle) throw new Error("--no-bundle does not take a direct eval");
      for (const code of part.values) this.#values.add(code);
      for (const code of part.unsealed) this.#unsealed.add(code);
      // Most of the system library never runs.
      if (ranges[n][0] >= (system?.source.length ?? 0))
        for (const name of part.patterns) this.guessedPatterns.add(name);
      for (const name of part.helpers) defined.add(name);
      for (const name of part.assumed) if (!defined.has(name)) missing.add(name);
      add(part, ranges[n][1], n === results.length - 1);
    }
    return missing.size ? this.#scan(cuts, [...impostors, ...missing]) : finish();
  }
  /** "cuts" are those of the program without the system library. The parts come in one round or two, in an order that does not depend on the threads. */
  async rounds(cuts?: number[], rules = this.options.rules ?? ""): Promise<AsyncGenerator<CompiledPart>[]> {
    const { source, options, helpers } = this;
    const reading = options.profile
      ? this.assistant.ask("readProfile", options.profile, options.withShapes, options.withThrift)
      : undefined;
    reading?.catch(() => {});
    const isTrained =
      this.system && (!reading || this.hasFloor) && !options.record && !options.without?.includes("training");
    const training = isTrained ? this.assistant.ask("readTraining") : undefined;
    training?.catch(() => {});

    const system = this.system?.source ?? "";
    const isAnnotated = options.sealed && system && !options.without?.includes("annotations");
    if (options.observe && !isAnnotated) throw new Error("--observe needs --sealed");
    useAnnotations(
      isAnnotated ? readAnnotations(source, system.length, rules, !!options.observe, options.without) : undefined,
    );
    if (annotations) await Promise.all([...helpers, this.planner].map(h => h.ask("useAnnotations", annotations)));
    const seeks = options.observe && !rules;
    const withSystem = (own: number[]) => (system ? cutsOf(system) : []).concat(own.map(at => at + system.length));
    const parsed = () =>
      statementsOf(source.slice(system.length)).flatMap(s =>
        s.start && s.type.endsWith("Declaration") ? [s.start] : [],
      );
    const scanning = this.#scan(withSystem(cuts ?? cutsOf(source.slice(system.length))));
    // Later the helpers would wait for these searches.
    const [hasSloppy, showsPrivate] = [source.includes('"use sloppy"'), source.includes("deepMatch")];
    const patches = options.sealed ? patchesIn(source.slice(system.length)) : new Set<string>();
    const seesDeaths = ["WeakRef", "FinalizationRegistry"].some(name => source.includes(name, system.length));
    const mayUpload = [/\bfetch\b/, /\bbody\b/, /[sS]tream\b|\.body\b|async (function ?)?\*|asyncIterator/].every(
      word => word.test(source.slice(system.length)),
    );
    const hasContexts = HAS_CONTEXTS.test(source.slice(system.length));
    const addressings = findAddressings(new ProgramText(source.slice(system.length))).map(at => at + system.length);
    this.hasTimeLimits = NAMES_VM.test(source.slice(system.length));
    this.mayHaveTimeLimits = this.hasTimeLimits || source.includes(LIMITS_FROM_DISK, system.length);
    this.outline = (await scanning) ?? (await this.#scan(withSystem([0, ...parsed()])))!;
    const { variables, treatments, ends, graph, modules, members, ...rest } = this.outline;
    progress(`found ${variables.size} top-level variables in ${ends.length} parts`);

    const likely = likelyValues(system, hasSloppy, options.sealed);
    this.#needs = {
      values: [...new Set([...fixed("p"), ...likely, ...this.#values])].sort(),
      modules: [...modules].sort(),
      members,
      room: options.record ? roomFor(source.length / 18) : undefined,
    };
    if (options.coverage) this.coverage = readCoverage(options.coverage);
    else if (options.recordCoverage) this.coverage = newCoverage();
    const profile = (this.profile = await reading);
    const packs =
      options.sealed &&
      system &&
      !options.record &&
      !options.observe &&
      !DOUBTS &&
      !options.without?.includes("packing");
    const guesses = (packs && profile?.guesses) || [];
    useGuesses(guesses, options.without);
    if (profile?.leanings && !options.without?.includes("leanings")) {
      const marked: number[] = [];
      profile.marks.forEach((group, n) => group !== UNUSED && marked.push(n));
      this.#needs.profile = { leanings: profile.leanings, marked, isCovered: !!this.coverage };
    }
    if (!seeks) this.prelude.tell(this.#needs);
    if (options.saveProfile && !profile?.recording) throw new Error("--save-profile needs a recording as --profile");

    const entries: string[] = [];
    variables.forEach((facts, name) => entries.push(`${name}\t${JSON.stringify(facts)}\n`));
    const treated = shared(Array.from(treatments, ([position, how]) => 4 * position + TREATMENTS.indexOf(how))).sort();
    const table = tableOf(entries.join(""));
    const setup = {
      outline: { ...rest, replaced: rest.replaced.union(patches), variables: new Map(), treatments: new Map() },
      script: this.script,
      names: originalNames,
      symbolsOfLibrary: this.system?.symbols,
      records: !!options.record,
      coverage: this.coverage,
      sealed: !!options.sealed,
      runsScripts: runsScripts(source.slice(this.system?.source.length)),
      infersRecords: !!options.withRecords && !options.without?.includes("records"),
      unsealed: unseal([...this.#unsealed]),
      isSmall: this.isSmall,
      hasFloor: this.hasFloor,
      guessesHeat: this.guessesHeat,
      savesProfile: !!options.saveProfile,
      provesAll: this.provesAll,
      checks: !!this.options.check,
      hidesNames: !!options.noFunctionNames,
      quotes: !options.noFunctionSource || !!options.record,
      without: this.options.without ?? [],
      guesses,
      explains: !!options.explain,
      showsPrivate,
      seesDeaths,
      mayUpload,
      hasContexts,
      addressings,
      collects: /\b(gc(\?\.)?\(|fullGC\b|gcAndSweep\b)/.test(source.slice(system.length)),
      hasTimeLimits: this.hasTimeLimits,
      mayHaveTimeLimits: this.mayHaveTimeLimits,
    };
    this.training = await training;
    await Promise.all(helpers.map(helper => helper.ask("prepare", setup, table, treated, profile, this.training)));
    const ranges = rangesOf(ends);
    if (seeks) {
      const found = await Promise.all(distribute(helpers, "candidates", ranges as [number, number][], () => 0));
      return this.rounds(cuts, signaturesOf(found.flatMap(part => part.value)));
    }
    // It loads the compiler meanwhile.
    const predictor = (this.#predictor = this.predicts ? new Helper("") : undefined);
    // All may end up waiting for the longest part, so its helper only gives way after that.
    const longest = ranges.reduce((best, range, n) => (costOf(range) > costOf(ranges[best]) ? n : best), 0);
    const ahead = helpers[0].ask("lower", ranges[longest][0], ranges[longest][1]);
    if (helpers.length === navigator.hardwareConcurrency) helpers[0].tell("giveWay");
    const others = ranges.toSpliced(longest, 1) as [number, number][];
    const lowering = distribute(helpers, "lower", others, n => costOf(others[n]))
      .map(async part => (await part).value)
      .toSpliced(longest, 0, ahead);
    const exported = lowering.map(async part => (await part).exported);
    const solving = solve(exported, this);
    for (const promise of [solving, ...exported]) promise.catch(() => {});
    this.meanwhile?.();
    const lowered = await Promise.all(lowering);
    progress("lowered the parts");
    if (options.observe)
      startObservations(
        options.observe,
        lowered.flatMap(part => part.sightings),
        source,
      );
    else checkApplied(new Set(lowered.flatMap(part => part.applied)));
    checkBranded(lowered.flatMap(part => part.branded));
    const [codes, shelves] = [lowered.map(part => part.exported.code), lowered.map(part => part.shelf)];
    const { planner } = this;
    const all = [...new Set([planner, ...helpers])];
    await Promise.all(all.map(helper => helper.ask("useCode", codes, shelves)));
    const gathering = helpers.at(-1)!.ask("gatherMembers");
    gathering.catch(() => {});
    const surveys = lowered.flatMap(part => part.survey ?? []);
    const stores = lowered.flatMap(part => part.stores ?? []);
    for (const part of lowered) part.stores = part.survey = undefined;
    (this.stores = helpers.at(-1)!.ask("resolveStores", stores)).catch(() => {});
    const [early, late, last] = (["early", "late", "last"] as const).map(key => lowered.flatMap(part => part[key]));
    const drafts = [...late, ...last]
      .sort((a, b) => a.key - b.key)
      .map(batch => ({ ...batch, cost: batch.cost / 8, isDraft: true }));
    if (predictor) await this.#predict(predictor, codes);
    if (this.guessesHeat) {
      const heat = await helpers[0].ask("guessHeat", surveys.splice(0), setup.isSmall);
      for (const helper of helpers) helper.tell("useHeat", heat);
      progress(`guessed the heat of ${heat.total} operations`);
    }
    const gathered = await gathering;
    for (const helper of helpers) helper.tell("useMembers", gathered);
    const first = this.provesAll ? [] : [this.#emit([...drafts, ...early])];
    planner.tell(
      "useHints",
      unsealed,
      lowered.map(part => part.exported.hints),
      this.trusts,
    );
    this.solving = solving;
    const withFacts = solving.then(proven => {
      progress("solved the program");
      for (const helper of all) helper.tell("useFacts", proven);
      const planning = planner.ask("plan", this.options.keep);
      const explaining = this.options.explain && this.options.sealed && planner.ask("explainPlans");
      const withdrawing = Promise.all(helpers.map(helper => helper.ask("withdraw"))).then(all =>
        all.flat().sort((a, b) => a.key - b.key),
      );
      const loans = proven ? lowered.flatMap(part => part.loans) : [];
      const checking = loans.length && planner.ask("checkLoans", loans);
      const withPlans = Promise.all([planning, explaining, withdrawing, checking]).then(([plans, lines, withdrawn]) => {
        if (lines) this.explanation = [...explainGuesses(), ...lowered.flatMap(part => part.records), ...lines];
        progress("has the plans");
        if (!helpers.includes(planner)) planner.stop();
        for (const helper of helpers) helper.tell("usePlans", plans);
        return this.#emit([...last, ...withdrawn.map(batch => ({ ...batch, key: ~batch.key }))]);
      });
      return (withPlans.catch(() => {}), { parts: this.#emit(late), withPlans, withdrawing });
    });
    (this.withdrawals = withFacts.then(({ withdrawing }) => withdrawing)).catch(() => {});
    this.starts = lowered.flatMap(part => part.start ?? []);
    return [
      ...first,
      (async function* () {
        const { parts, withPlans } = await withFacts;
        yield* parts;
        yield* await withPlans;
      })(),
    ];
  }
  /** The predictor is a thread of its own, so that all its memory is freed before the code is emitted. */
  async #predict(predictor: Helper, codes: Int32Array[]) {
    const { helpers } = this;
    const groups = inOrder(codes).flatMap(part => groupsOf(idsOf(part), SUMMARIZED_AT_ONCE));
    const summarized = await Promise.all(
      distribute(
        helpers,
        "summarize",
        groups.map(ids => [ids]),
        () => 0,
      ),
    );
    progress("summarized the functions");
    const modules = this.outline.graph.map(([id]) => id);
    const results = await predictor.ask(
      "predict",
      summarized.map(({ value }) => value),
      modules,
    );
    predictor.stop();
    for (const helper of helpers) helper.tell("usePredictions", results);
    progress("has the predictions");
    const shown = process.env.BUN_STATIC_PREDICTIONS;
    if (shown)
      for (const ids of groups)
        for (const line of await helpers[0].ask("explainPredictions", ids, shown)) console.log(line);
  }
  /** The helpers start at once. */
  #emit(batches: (Batch & { isDraft?: boolean })[]) {
    const items = batches.map(({ key, ids, isDraft }): [number, string, boolean] => [
      key,
      JSON.stringify(ids),
      !!isDraft,
    ]);
    const results = distribute(this.helpers, "emit", items, n => Math.floor(batches[n].cost / LONG_BATCH));
    return (async function* (): AsyncGenerator<CompiledPart> {
      for (const { key, cost, isDraft = false } of batches) {
        const { helper, value } = await results.shift()!;
        yield Object.assign(JSON.parse(value), { helper, key, cost, isDraft });
        await new Promise(setImmediate);
      }
    })();
  }

  #startPrelude(more: string[]) {
    const [{ script, system }, { check, without }] = [this, this.options];
    const source = withoutGaps(this.source, system);
    const words = [...fixed("s"), ...fixed("p").flatMap(wordsOfBuiltin), ...LOWERED_KEYS, ...more];
    const library = system && {
      modules: system.modules,
      members: system.members,
      gaps: system.gaps,
      end: system.source.length - system.padding,
    };
    this.prelude?.stop();
    const order = { script, check, without, words, system: library };
    this.prelude =
      system && mayUseStock(this.options)
        ? new StockPrelude(this.assistant, source, order)
        : new PreludeCompiler(source, order);
    this.prelude.result("engine").then(program => program && this.takeEngine(program), String);
  }
  async missingInPrelude(values: string[], isKey: (word: string) => boolean) {
    const missing = [...new Set(values).difference(new Set(this.#needs.values))];
    return missing.length ? missing : (await this.prelude.result("data")).denied.filter(isKey);
  }
  /** If the parts need anything that was not expected, the prelude is compiled again. */
  async dataOfPrelude(values: string[], isKey: (word: string) => boolean, keys: () => string[], room?: number) {
    const needs = this.#needs;
    const missing = room && room > needs.room! ? ["room for the profile"] : await this.missingInPrelude(values, isKey);
    if (missing.length) {
      progress(`the prelude starts again for ${missing.join(", ")}`);
      this.#startPrelude(keys());
      this.prelude.tell((this.#needs = { ...needs, values: [...new Set([...needs.values, ...values])].sort(), room }));
    }
    return this.prelude.result("data");
  }
}
