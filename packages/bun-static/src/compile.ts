import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { OPTIONS } from "../runtime/system/options.build";
import { adopt, EMBEDDED, flatten, syncsExports, withNamespaces, workerName, type Bundle } from "./bundle";
import { GIVEN_FLAGS, PAGE_DEFINES } from "./bunfig";
import { asksForThread, caveatsOfListings } from "./computed";
import { hasMuchDynamicCode, mostlyComputes, Trips } from "./computes";
import { product } from "./dist";
import { Emitter, ENTRIES } from "./emit";
import {
  caveats,
  caveatsOfHeap,
  engineSource,
  exposesHash,
  IGNORED_RULES,
  moveByRule,
  moveToEngine,
  obstacles,
  onlyPassesFiles,
  runningInWorkers,
} from "./engine";
import { copyEngine, sourceOfBridge, type Bridge } from "./engines";
import { CODE_FILE, forkedBy, otherSpellings, seemsToFork } from "./forks";
import { FrameTable, linkProcedures, ownerOf } from "./frames";
import { TARGET } from "./home";
import { Inference } from "./infer";
import { runsText, withCompiledModules } from "./library";
import { FOLDS_NO_METHOD, homeOf, virtualPath } from "./loader";
import { resolveName } from "./modules/graph";
import { mayHave } from "./modules/unreached";
import { mayNeedItOften, needsSystemLibrary, type Made } from "./needs";
import { OpenEmitter } from "./open/emit";
import { captureScopesForEval } from "./open/eval";
import { numberBuiltins } from "./open/image";
import { OpenInference } from "./open/infer";
import { Origins } from "./origins";
import { Ownership } from "./ownership";
import { showPositions } from "./parts/annotations";
import { caveatsOfCoverage, caveatsOfSurvey } from "./parts/coverage";
import { Front, type PartOptions } from "./parts/front";
import { Linker } from "./parts/link";
import { assumesEncapsulation, prebuild } from "./parts/prebuilt";
import type { Summary } from "./parts/profile";
import { placeAt } from "./places";
import { Plan } from "./plan";
import { blursMany, exactReads, passesPattern, reflectiveCalls } from "./reflection";
import { brokenNoHeapContracts, leftToCollector, locate, summaryOf } from "./report";
import { RUNTIME } from "./runtime";
import { originalNames, useNames } from "./scope";
import { addSegments, bindAtOnce } from "./segments";
import { BrokenRule, namesForEngine, rulesOf } from "./signatures";
import { findInCode } from "./skim";
import { applyEdits } from "./sloppy";
import {
  forgetSnapshots,
  NeedsRunTime,
  SHARES_HASHES,
  SMALL_SOURCE,
  Snapshot,
  TooSparse,
  type Changes,
} from "./snapshot";
import { EMPTY, type Instr } from "./ssa";
import { restore } from "./stored";
import { systemLibrary, withSystemLibrary, type SystemLibrary } from "./system";
import {
  assembleUnlinked,
  clock,
  fieldOf,
  HUGE_PAGE,
  imageOf,
  OUT_OF_TIME,
  progress,
  runBun,
  startCleaner,
  ToolFailure,
  TooWide,
  writeSymbols,
  type ImageBytes,
} from "./tools";
import { filesForWebAssembly, USES_WEBASSEMBLY } from "./webassembly/find";
import { QuoteTable } from "./wording";

export interface CompileOptions extends PartOptions {
  outfile: string;
  /** Workers and addons. As with `bun compile`, a worker is embedded under its path from `root`, and an addon under its name. */
  otherEntries?: string[];
  /** By default, the directory that all entries have in common. */
  root?: string;
  assetNaming?: string;
  /** Let the engine import files that are not in the executable. */
  allowCodeFromDisk?: boolean;
  /** Fail instead of using dynamic objects or the engine. */
  strict?: boolean;
  /** Write only the static program, as a script that this Bun runs. Implies `strict`. */
  image?: boolean;
  /** Collect all along, verify the barriers, and check for uses of what has been freed. */
  check?: boolean;
  /** Fail if an object of the program is left to the collector. Strings always are. Implies `strict`. */
  noCollector?: boolean;
  /** Prints who owns the objects of a program in parts. */
  explain?: boolean;
  /** Compile what is unsupported to a trap instead of failing. */
  allowTraps?: boolean;
  /** Let module initialization read `process.env` during the build, as if it were empty. */
  assumeEnv?: boolean;
  /** Files and directories that the program reads relative to `import.meta`. */
  assets?: string[];
  /** Options of Bun to build in, one word each. Only for a program with the system library. */
  execArgv?: string[];
  /** The path of a signature file. */
  signatures?: string;
  without?: string[];
  /** Keep the low-level IR and the symbols in this directory. */
  keep?: string;
  /** Of the bundle, once there is one. */
  origins?: Origins;
  /** See withTypedBodies. */
  typesBodies?: boolean;
  /** See withPreloads. */
  awaitsPreloads?: boolean;
  /** As in `SnapshotOptions`, for closed plans. */
  wasInTime?: boolean;
  /** What the entry is called at run time. */
  script?: string;
  /** As in `FlattenOptions`. */
  replaced?: string[];
  /** A program in parts that has this many characters is only bundled, and thrown as `Bundled`. */
  stopsFrom?: number;
  /** For the fuzzers, which may stop the build here. */
  beforeOpening?(reason: string): void;
  /** Starts the build of the engine's program while the rest is being compiled. */
  takeEngine?(bundle: Bundle, program: string, order?: string): void;
}

const ASKS_IF_ENTRY = /\b(require\.main|mainModule|module\.parent|export (async )?(function|const|let) then)\b/;
const HANDS_ON_PATH = /\((?<!(Require|ToPath|URL|name)\()(new URL\()?import\.meta\.(url|path|filename)\b/;
const STARTS_GIVEN_FILE = /\bWorker\((?![^,)]*(import\.meta|__filename|["']))/;
/** Its declaration in index.ts, and a use. */
const USES_NO_HEAP = /\b(noHeap\d*) = compiler\d*\?\.noHeap\b.*\b\1\b/s;
const MAX_CLOSED_SOURCE = 2e6;
/** Inference takes several seconds on a larger program, and seldom resolves it. */
const MAX_COMPUTING_SOURCE = 100_000;
/** A smaller program is not reliably faster in parts, however much of it is dynamic. */
const MIN_DYNAMIC_SOURCE = 100_000;

const padded = (bytes: Buffer, to: number) => Buffer.concat([bytes], Math.ceil(bytes.length / to) * to);

function planOf(inference: Inference, options: CompileOptions) {
  const { snapshot, instances } = inference;
  progress(`ran ${snapshot.done.length} statements, ${snapshot.rest.length} are left`);
  inference.run();
  progress(`inferred ${instances.size} instances in ${snapshot.work} steps`);
  return new Plan(inference, { without: options.without ?? [] });
}

/** Every object has a layout of its own, or there are errors. */
function planClosed(
  flat: string,
  signatures: string,
  options: CompileOptions,
  learned: {
    sharesHashes?: boolean;
    sharesCopies?: boolean;
    leavesBytes?: boolean;
    makesReaders?: boolean;
    avoidsHoles?: boolean;
    callerOfFound?: string;
  } = {},
): Plan {
  const { sharesHashes = false, sharesCopies = false, leavesBytes = false, callerOfFound = "callLeftOut" } = learned;
  const retry = (more: typeof learned) => planClosed(flat, signatures, options, { ...learned, ...more });
  if (flat.length > MAX_CLOSED_SOURCE && !options.strict && !signatures) throw new Error("a program this large");
  // Only an open program finds out when it is done with an object that an addon has wrapped, or sees what one does to a copy.
  if (opensAddon(flat) && !options.strict && !rulesOf(signatures).includes("closed")) throw new Error("an addon");
  const snapshot = Snapshot.withMadeFunctions(flat, {
    assumeEnv: !!options.assumeEnv,
    signatures,
    mixed: !options.strict,
    inlinesFiles: !!options.inlinesFiles,
    origins: options.origins,
    sharesHashes,
    leavesBytes,
    typesBodies: !!options.typesBodies,
    awaitsPreloads: !!options.awaitsPreloads,
    wasInTime: !!options.wasInTime,
    makesReaders: learned.makesReaders,
    avoidsHoles: !!learned.avoidsHoles,
    script: EMBEDDED + options.script,
  });
  const inference = Object.assign(new Inference(snapshot), { sharesCopies, callerOfFound });
  let plan: Plan;
  try {
    plan = planOf(inference, options);
  } catch (error) {
    if (error instanceof TooSparse && !learned.avoidsHoles) return retry({ avoidsHoles: true });
    if (snapshot.lateFunctions) return retry({ makesReaders: true });
    if (sharesCopies || !inference.hasTooManyCopies) throw error;
    return retry({ sharesCopies: true });
  }
  if (!sharesHashes && exposesHash(plan)) return retry({ sharesHashes: true });
  if (options.strict) return plan;
  plan.errors = obstacles(plan);
  if (plan.errors.length && leavesBytes) return retry({ leavesBytes: false });
  if (plan.errors.length) return snapshot.lateFunctions ? retry({ makesReaders: true }) : plan;
  return !("leavesBytes" in learned) && onlyPassesFiles(plan) ? retry({ leavesBytes: true }) : plan;
}
/** bun:ffi has a function of the same name. */
const opensAddon = (flat: string) =>
  flat.includes("dlopen") &&
  (/\bprocess("\))?\.dlopen\b/.test(flat) || (/\bdlopen\([\w$]+, /.test(flat) && !/\bbun:ffi\b|\bFFI\b/.test(flat)));
const openOptions = (flat: string, options: CompileOptions) => ({
  mixed: true,
  open: true,
  inlinesFiles: !!options.inlinesFiles,
  origins: options.origins,
  sharesHashes: SHARES_HASHES.test(flat),
  awaitsPreloads: !!options.allowCodeFromDisk,
  script: EMBEDDED + options.script,
});
const refusesSystem = ({ without = [] }: CompileOptions) => without.includes("system") || without.includes("modules");
const caveatsOfParts = (options: CompileOptions) => [
  ...(refusesSystem(options) ? ["there is no system library"] : []),
  ...(options.rules && !options.sealed ? [IGNORED_RULES] : []),
];
/** A recording compares what its own build evaluates, and does not count that as running. */
function caveatsOfEncapsulation({ encapsulation }: Summary, isAssumed: boolean) {
  const advice = "Record it again with the flags of this build";
  if (isAssumed)
    return encapsulation === "without"
      ? [
          `the profile was recorded without encapsulation, so its runs have not compared all that this build evaluates. ${advice}`,
        ]
      : [];
  if ((encapsulation ?? "with") !== "with") return [];
  return [
    `the profile ${encapsulation ? "was" : "may have been"} recorded with encapsulation, so the program may start more slowly and use more memory. ${advice}`,
  ];
}
/** The profile may lose track of these variables, and does not know of new ones. */
function caveatsOfProfile(unsteady?: string[]) {
  if (!unsteady)
    return ["the recording has lost its .mismatches file, so a declaration that differed in its runs may be wrong"];
  if (!unsteady.length) return [];
  const names = unsteady.slice(0, 10).join(", ") + (unsteady.length > 10 ? ` and ${unsteady.length - 10} more` : "");
  return [
    `${names} had another value in a run of the profile than during the build, and may be wrong after an edit or with another profile. ` +
      `Compute that in a function that says "use run time", or build with --without snapshot`,
  ];
}
/** The program's own objects are all dynamic, and none of it runs during the build. */
async function compileInParts(bundle: Bundle, program: string, options: CompileOptions, system?: SystemLibrary) {
  const again = () =>
    tryInParts(bundle, program, { ...options, without: [...(options.without ?? []), "overlap"] }, system);
  return (await tryInParts(bundle, program, options, system)) ?? (await again())!;
}
async function tryInParts(bundle: Bundle, program: string, options: CompileOptions, system?: SystemLibrary) {
  const source = system ? withSystemLibrary(program, system, bundle.cuts) : program;
  const takeEngine = (engine: string): void => options.takeEngine!(bundle, engine, front.profile?.engineOrder);
  using front = new Front(source, EMBEDDED + options.script, options, takeEngine, system);
  if (options.keep) await Bun.write(join(options.keep, "program.js"), source);
  front.meanwhile = () => bundle.origins.prepare(source, system?.source.length);
  const linker = new Linker(front);
  let find: ReturnType<Bundle["origins"]["finder"]> | undefined;
  function shown(at: number) {
    const from = (find ??= bundle.origins.finder(source, system?.source.length))(at);
    return from ? `${from.file}:${from.line}:${from.column}` : "the library";
  }
  function withPositions(error: Error): never {
    throw error.message?.includes("\0") ? new BrokenRule(showPositions(error.message, shown)) : error;
  }
  if (!(await linker.collect(bundle.cuts).catch(withPositions)))
    return void progress("starts again, since the prelude lacks something");
  const { sealed, record, without } = front.options;
  const prebuilds = !!sealed && !without?.includes("snapshot");
  const image = await linker.link(bundle.origins, prebuilds).catch(withPositions);
  const [engine, { caveats, summary }] = [await front.prelude.result("engine"), await front.prelude.result("code")];
  for (const line of front.explanation ?? [])
    console.log(line.map(x => (typeof x === "number" ? shown(x) : x)).join(""));
  const toPrebuild = prebuilds ? await linker.plan() : undefined;
  return {
    ...bundle,
    image,
    engine,
    caveats: [
      ...caveatsOfParts(options),
      ...(prebuilds && front.profile ? caveatsOfProfile(front.profile.unsteady) : []),
      ...caveatsOfCoverage(front.coverage),
      ...(options.withSurvey ? caveatsOfSurvey(front.coverage) : []),
      ...(prebuilds && front.profile ? caveatsOfEncapsulation(front.profile, assumesEncapsulation(options)) : []),
      ...caveats,
    ],
    summary: linker.omittedPatterns
      ? `left out ${linker.omittedPatterns} of the profile's patterns, which may have input of its runs. --keep-recorded-patterns compiles them\n${summary}`
      : summary,
    toPrebuild,
    emitter: undefined,
    inParts: linker.descriptions.size,
  };
}
const READS_INPUT = /\b(readFile(Sync)?\d*|Bun\.file|fetch)\(|\bstdin\b/;
/** Some objects are dynamic. */
function planOpen(
  flat: string,
  signatures: string,
  options: CompileOptions,
  runsNothing = false,
  changed?: Changes,
  avoidsHoles = false,
): Plan {
  try {
    const snapshot = Snapshot.withMadeFunctions(flat, {
      assumeEnv: !!options.assumeEnv,
      signatures,
      runsNothing,
      avoidsHoles,
      ...openOptions(flat, options),
    });
    moveByRule(snapshot, namesForEngine(signatures));
    // Code behind an error is not reached until that error is gone.
    for (;;) {
      const plan = planOf(new OpenInference(snapshot, options.without?.includes("layouts"), changed), options);
      if (!moveToEngine(plan)) return plan;
    }
  } catch (error) {
    if (error instanceof TooSparse && !avoidsHoles)
      return planOpen(flat, signatures, options, runsNothing, changed, true);
    // A long chain of build-time objects overflows the stack.
    if (runsNothing || !(error instanceof NeedsRunTime || error instanceof RangeError)) throw error;
    return planOpen(flat, signatures, options, true, (error as NeedsRunTime).changed, avoidsHoles);
  }
}
/**
 * Infers a server again once it is sure to be closed. Its loops over a request's body then get exact types.
 * That is no reason to close it, since in parts they are about as fast, and the rest of a request is faster.
 */
function withTypedBodies(first: Plan, flat: string, signatures: string, options: CompileOptions) {
  if (first.errors.length || !first.inference.snapshot.hasBodies || options.without?.includes("bodies")) return first;
  return planAgainWith("typesBodies", flat, signatures, options);
}
/** Preloads take the engine, which not every closed program can have. They are no reason to open it, or to break a rule. */
function withPreloads(first: Plan, flat: string, signatures: string, options: CompileOptions) {
  const hasRules = options.strict || options.noCollector || signatures || USES_NO_HEAP.test(flat);
  if (!options.allowCodeFromDisk || first.errors.length || hasRules) return first;
  return planAgainWith("awaitsPreloads", flat, signatures, options);
}
/** The option stays set if the program can be closed with it. */
function planAgainWith(
  name: "typesBodies" | "awaitsPreloads",
  flat: string,
  signatures: string,
  options: CompileOptions,
) {
  try {
    const plan = planClosed(flat, signatures, { ...options, [name]: true });
    if (!plan.errors.length) return ((options[name] = true), plan);
  } catch (error) {
    if (endsBuild(error)) throw error;
  }
  // Only the latest snapshot can be compiled.
  return planClosed(flat, signatures, options);
}
/** Infers a closed program again if it may call any method that a computed key has found. */
function withFoundMethods(first: Plan, flat: string, signatures: string, options: CompileOptions) {
  const calls = first.errors.length ? [] : reflectiveCalls(first);
  if (!calls.length) return { plan: first };
  const caveat =
    "if a computed key finds an unusual built-in method for this call, it throws a TypeError, which " +
    '"--without closed" avoids: ' +
    locate(first, first.inference.snapshot.source, calls[0]);
  // Other types could break a rule that holds now.
  if (options.strict || signatures || USES_NO_HEAP.test(flat)) return { plan: first, caveat };
  const attempt = (callerOfFound: string) => {
    try {
      const plan = planClosed(flat, "", options, { callerOfFound });
      if (!plan.errors.length) return plan;
    } catch (error) {
      // Otherwise the methods that it has so far will have to do.
      if (error instanceof ToolFailure) throw error;
    }
  };
  const exact = exactReads(first);
  const whole = !calls.some(i => passesPattern(first, i)) && attempt("forwardFound");
  if (whole && !blursMany(exact, whole)) return { plan: whole };
  // Only the latest snapshot can be compiled.
  return { plan: attempt("callFound") ?? planClosed(flat, "", options), caveat };
}
/** Otherwise the memory of what has been tried in vain would add to that of what comes next. */
async function releaseAttempts() {
  if (!forgetSnapshots()) return;
  // The collector would find what is left on the stack, so this overwrites that.
  Math.max(...Array(1 << 14).fill(0));
  await new Promise(setImmediate);
  // That does not reach the frames of the loop that runs promise jobs, so it collects outside of that loop.
  await new Promise(resolve => setImmediate(() => resolve(Bun.gc(true))));
}
/** From the catalog of build.ts, if there is one. */
const wholeLibrary = ({ without }: CompileOptions) => systemLibrary(undefined, { without });
/** Why a program that could be closed is better off with the system library, provided that this has what it uses. */
function reasonForSystem(source: string, plan: Plan, options: CompileOptions) {
  if (plan.errors.length || USES_NO_HEAP.test(source)) return;
  const trips = new Trips(plan);
  let use = trips.certainUse() ?? trips.certainServer();
  if (!use || trips.leaveRoomToCompute()) use = trips.lightServer(() => wholeLibrary(options));
  if (!use) return;
  return `a host API that would start the engine\n  in ${locate(plan, plan.inference.snapshot.source, use)}`;
}
/** The plan of a program that is better off open, although it may then start the engine. */
function planIfComputing({ source, origins }: Bundle, signatures: string, options: CompileOptions, made: Made) {
  if (source.length > MAX_COMPUTING_SOURCE || options.noFunctionSource || syncsExports(source)) return;
  const flat = captureScopesForEval(withCompiledModules(source, options.allowCodeFromDisk), origins);
  const mayNeedLibraryOften = mayNeedItOften(source, wholeLibrary(options), made);
  delete made.snapshot;
  try {
    const plan = planOpen(flat, signatures, options, options.without?.includes("snapshot"));
    if (mostlyComputes(plan, mayNeedLibraryOften)) return plan;
  } catch (error) {
    if (endsBuild(error)) throw error;
  }
}
function hidePaths({ origins }: Bundle, entry: string, script: string) {
  const real = realpathSync(entry);
  origins.show(file => (resolve(file) === real ? script : virtualPath(resolve(file), real)));
}
/** For --no-bundle. */
export async function compileBundle(entry: string, signatures: string, options: CompileOptions) {
  if (options.strict || namesForEngine(signatures).length)
    throw new Error("a build in parts can be neither strict nor have aot rules");
  if (options.without?.some(name => name === "modules" || name === "system"))
    throw new Error("--no-bundle needs the system library");
  const bundle = await adopt(entry, { ...options, script: options.script! }, options.prepared?.cuts);
  if (options.noFunctionSource) hidePaths(bundle, entry, EMBEDDED + options.script);
  progress(`read ${bundle.source.length} characters`);
  const system = options.prepared?.system ?? systemLibrary(bundle.source, options);
  return { ...(await compileInParts(bundle, bundle.source, options, system)), reason: "it was asked for" };
}
/** A program that bootstrap.ts takes from the bundler to the compiled compiler. */
export class Bundled {
  constructor(
    public bundle: Bundle,
    public flat: string,
    public reason: string,
    public rules: string,
  ) {}
  /** In this process after all. */
  compile(entry: string, given: CompileOptions) {
    return makeExecutable(entry, given, async (_entry, _rules, options) => ({
      ...(await compileInParts(this.bundle, this.flat, options, systemLibrary(this.flat, options))),
      reason: this.reason,
    }));
  }
  async pack() {
    const { bundle, flat, reason } = this;
    const assets = await Promise.all(
      bundle.assets.map(async blob => ({ path: blob.path, isOfPage: blob.isOfPage, bytes: await blob.arrayBuffer() })),
    );
    return {
      ...bundle,
      metafile: undefined,
      origins: bundle.origins.pack(),
      assets,
      flat,
      reason,
      names: originalNames,
    };
  }
}
export async function compilePacked(packed: Awaited<ReturnType<Bundled["pack"]>>, options: CompileOptions) {
  const { flat, reason, names, ...rest } = packed;
  const assets = rest.assets.map(({ bytes, ...facts }) => Object.assign(new Blob([bytes]), facts));
  const bundle = { ...rest, origins: Origins.unpack(rest.origins), assets };
  useNames(names);
  return { ...(await compileInParts(bundle, flat, options, options.prepared!.system)), reason };
}
/** What the program throws is of another realm. */
const isOwnFault = (error: any) =>
  error instanceof TypeError ||
  error instanceof ReferenceError ||
  /^(cannot emit|unknown operation) /.test(error?.message);
/** It is no reason to settle for another plan. One that asks for a JIT depends on the load of the machine. */
const endsBuild = (error: unknown) =>
  error instanceof ToolFailure || (!!process.env.BUN_STATIC_VERIFY && isOwnFault(error));
export async function compileProgram(entry: string, signatures: string, options: CompileOptions) {
  let reason = "it was asked for";
  const [made, script] = [{}, EMBEDDED + options.script];
  const movesCode = namesForEngine(signatures).length > 0;
  const wantsParts =
    options.noFunctionNames ||
    options.record ||
    options.profile ||
    options.sealed ||
    options.without?.includes("inference");
  if (wantsParts && (options.strict || movesCode))
    throw new Error("a build in parts can be neither strict nor have aot rules");
  const wantsClosed = options.strict || signatures || options.without?.includes("parts") || refusesSystem(options);
  let forSystem: string | undefined;
  if (options.strict || !(options.without?.includes("closed") || movesCode || wantsParts))
    try {
      const bundle = await flatten(entry, false, { ...options, script }, made);
      options.origins = bundle.origins;
      let plan = planClosed(bundle.source, signatures, options);
      options.wasInTime = !clock.hasRunOut;
      forSystem = wantsClosed ? undefined : reasonForSystem(bundle.source, plan, options);
      if (forSystem && !needsSystemLibrary(bundle.source, wholeLibrary(options))) {
        forSystem = undefined;
        // That may have made a snapshot, and only the latest one can be compiled.
        plan = planClosed(bundle.source, signatures, options);
      }
      if (!forSystem) {
        let caveat: string | undefined;
        plan = withTypedBodies(plan, bundle.source, signatures, options);
        plan = withPreloads(plan, bundle.source, signatures, options);
        ({ plan, caveat } = withFoundMethods(plan, bundle.source, signatures, options));
        const result = await compileImage(bundle, plan, options);
        if (caveat) result.caveats.push(caveat);
        return { ...bundle, ...result, reason: undefined };
      }
      reason = forSystem;
    } catch (error: any) {
      if (options.strict || error instanceof BrokenRule || endsBuild(error)) throw error;
      if (rulesOf(signatures).includes("closed")) throw new BrokenRule(`closed: ${error?.message ?? error}`);
      reason = String(error?.message ?? error)
        .replace(/^unsupported: /, "")
        .split("\n")
        .slice(0, 2)
        .join("\n");
    }
  options.beforeOpening?.(reason);
  await releaseAttempts();
  const bundle = await flatten(entry, true, { ...options, script }, made);
  options.origins = bundle.origins;
  if (options.noFunctionSource) hidePaths(bundle, entry, script);
  // A function that a rule moves to the engine is better off with the engine's modules.
  const hasModules = !options.without?.includes("modules") && !movesCode;
  // Only inference can check the contract of `noHeap`.
  const wantsOpen = options.without?.includes("closed") || USES_NO_HEAP.test(bundle.source);
  const isSmall = bundle.source.length <= SMALL_SOURCE;
  const allowsParts = wantsParts || !(movesCode || options.without?.includes("parts") || (wantsOpen && isSmall));
  const allowsSystem = allowsParts && !refusesSystem(options);
  // Only the system library adds the static heap to these.
  const weighsHeap = isSmall && bundle.source.includes('"bun:jsc"') && /\bheapSize\b/.test(bundle.source);
  const wantsSystem = allowsSystem && (wantsParts || forSystem || weighsHeap || !isSmall || options.execArgv?.length);
  const asked: Made = {};
  const usesSystem = allowsSystem && !wantsSystem && needsSystemLibrary(bundle.source, wholeLibrary(options), asked);
  const computing = usesSystem ? planIfComputing(bundle, signatures, options, asked) : undefined;
  delete asked.snapshot;
  if (usesSystem && !computing) await releaseAttempts();
  const hasSystem = wantsSystem || (usesSystem && !computing);
  const flat = captureScopesForEval(
    hasSystem
      ? withNamespaces(bundle.source)
      : hasModules
        ? withCompiledModules(bundle.source, options.allowCodeFromDisk)
        : bundle.source,
    bundle.origins,
  );
  progress(`bundled ${flat.length} characters`);
  if (hasSystem && flat.length >= (options.stopsFrom ?? Infinity)) throw new Bundled(bundle, flat, reason, signatures);
  // A small program that does without the system library takes less memory if it is open.
  if (allowsParts && (wantsParts || !isSmall || hasSystem))
    return {
      ...(await compileInParts(bundle, flat, options, hasSystem ? systemLibrary(flat, options) : undefined)),
      reason,
    };
  const isFasterInParts = (plan: Plan) =>
    allowsParts &&
    bundle.source.length > MIN_DYNAMIC_SOURCE &&
    hasMuchDynamicCode(plan) &&
    !mostlyComputes(plan, false);
  // A program that computes needs its constants. If text replaces one, there is a warning.
  const planForInput = (runsNothing?: boolean) => {
    const plan = planOpen(flat, signatures, options, runsNothing);
    const { own } = plan.inference.snapshot.text;
    return runsText(own) && own.has(READS_INPUT) && !USES_NO_HEAP.test(flat) && !mostlyComputes(plan, false)
      ? planOpen(flat + "\n" + FOLDS_NO_METHOD, signatures, options, runsNothing)
      : plan;
  };
  const attempt = async (runsNothing?: boolean, plan = planForInput(runsNothing)) =>
    isFasterInParts(plan) ? undefined : compileImage(bundle, plan, options);
  try {
    const image = await attempt(options.without?.includes("snapshot"), computing).catch(error =>
      error instanceof NeedsRunTime ? attempt(true) : Promise.reject(error),
    );
    if (image) return { ...bundle, ...image, reason };
  } catch (error) {
    if (!(error instanceof TooWide) || movesCode || options.without?.includes("parts")) throw error;
    reason = error.message;
  }
  await releaseAttempts();
  const source = usesSystem ? captureScopesForEval(withNamespaces(bundle.source), bundle.origins) : flat;
  const system = usesSystem ? systemLibrary(source, options) : undefined;
  return { ...(await compileInParts(bundle, source, options, system)), reason };
}

/** Nothing may be awaited until the data is written: promise jobs of the program would change the heap that has been inferred. */
async function compileImage(bundle: Bundle, plan: Plan, options: CompileOptions) {
  const { source, open } = plan.inference.snapshot;
  const check = (errors: [Instr, string][], Failure: new (message: string) => Error = Error) => {
    const shown = options.strict || open ? errors : errors.slice(0, 1);
    if (errors.length)
      throw new Failure([...new Set(shown.map(([i, text]) => `${text}\n  in ${locate(plan, source, i)}`))].join("\n"));
  };
  if (!options.allowTraps || !(options.strict || open))
    check(plan.errors.map(([i, what]) => [i, `unsupported: ${what}`]));
  progress(`planned ${plan.tags.size} classes`);
  if (open) numberBuiltins(plan.inference as OpenInference);
  const likelyEngine = !options.image && engineSource(plan);
  if (likelyEngine) options.takeEngine?.({ ...bundle, source }, likelyEngine);
  const ownership = new Ownership(plan);
  progress("inferred ownership");
  check(brokenNoHeapContracts(ownership), BrokenRule);

  const emitter = new (open ? OpenEmitter : Emitter)(ownership);
  emitter.checking = !!options.check;
  const { text, names, order, data, notes: chains, ...fields } = emitter.program();
  if (EMPTY.length) throw new ToolFailure("the compiler has added to its shared empty list");
  if (options.noCollector) check(leftToCollector(emitter));
  progress(`emitted ${names.length} procedures and ${data.length} bytes of data`);
  if (options.keep) await Bun.write(join(options.keep, "program.ir"), text);
  const assembling = assembleUnlinked(text);
  const frames = new FrameTable(source, options.origins!);
  for (const [position, fn] of [...plan.inference.snapshot.awaits].sort(([a], [b]) => a - b))
    frames.add(position, [[ownerOf(fn), placeAt(position)]]);
  const quotes = new QuoteTable();
  const {
    code: inferred,
    sites,
    live,
    starts,
  } = linkProcedures([await assembling], order, (address, note) => {
    frames.add(
      address,
      chains[note].map(n => emitter.frames[n]),
    );
    quotes.add(
      address,
      chains[note].map(n => emitter.quoted[n]),
    );
  });
  const code = padded(inferred, RUNTIME.SEGMENT);
  if (options.keep)
    await writeSymbols(
      options.keep,
      order.map(n => [starts[n], names[n]]),
      code.length,
    );
  const positions = new Map(names.map((name, n) => [name, n]));
  for (const [at, name] of emitter.fixups()) emitter.image.words(at, starts[positions.get(name)!]);
  const image = imageOf(
    { ...fields, ...Object.fromEntries(ENTRIES.map((name, n) => [name, starts[n]])) },
    {
      data,
      code,
      sites,
      notes: Buffer.alloc(0),
      kinds: emitter.image.kinds(data.length),
      live: live.finish(),
      ...quotes.finish(plan.inference.snapshot.shownSource, open),
      frames: frames.finish(),
    },
  );
  const [engine, summary] = [engineSource(plan), summaryOf(emitter)];
  return { emitter, source, image, engine, summary, caveats: caveats(plan.inference.snapshot), inParts: undefined };
}

function findInFile(fd: number, text: string) {
  const piece = Buffer.alloc(1 << 20);
  for (let from = 0; ; from += piece.length - text.length) {
    const count = readSync(fd, piece, 0, piece.length, from);
    const at = piece.subarray(0, count).indexOf(text);
    if (at >= 0) return from + at;
    if (count < piece.length) return -1;
  }
}
/** Appends the image to an executable of this Bun, and fills in `embedded` of BunStaticTier.cpp. What it returns does the rest of that. */
function embed(file: string, image: ImageBytes, hasPayload: boolean, hasOptions: boolean, mapsByPage = false) {
  chmodSync(file, 0o777 & ~process.umask());
  const name = "bun static tier image:\0\0";
  const fd = openSync(file, "r");
  const [at, { size }] = [findInFile(fd, name), statSync(file)];
  const read = (from: number, count: number, bytes = Buffer.alloc(count)) => (
    readSync(fd, bytes, 0, count, from),
    bytes
  );
  const [elf, fields] = [read(0, 64), read(at + name.length, 56)];
  const headers = read(elf.readUInt32LE(32), 56 * elf.readUInt16LE(56));
  closeSync(fd);
  if (at < 0) throw new Error("the executable has no static tier");
  for (let header = 0; header < headers.length; header += 56) {
    const end = Number(headers.readBigUInt64LE(header + 16) + headers.readBigUInt64LE(header + 40));
    if (end <= RUNTIME.LARGE_TABLES) continue;
    rmSync(file);
    throw new Error(
      `unsupported: the embedded files are ${Math.ceil((end - RUNTIME.LARGE_TABLES) / 2 ** 20)} MB too large`,
    );
  }
  // Of the code.
  const alignment = fieldOf(image, "reads") ? HUGE_PAGE : RUNTIME.SEGMENT;
  const padding = Buffer.alloc(-(size + image[0].length + image[1].length) & (alignment - 1));
  fields.writeBigUInt64LE(BigInt(size + padding.length));
  fields[8] = +hasPayload;
  fields[16] = fieldOf(image, "has_system") + +hasOptions;
  function write(plansReads: number, isComplete = false) {
    const fd = openSync(file, "r+");
    fields[24] = plansReads;
    fields.fill(0, 32);
    if (isComplete) {
      bindAtOnce(fd);
      const code = size + padding.length + image[0].length + image[1].length;
      const loaded = addSegments(fd, at, [size + padding.length, code, code + fieldOf(image, "code_size")], alignment);
      loaded.forEach((value, n) => fields.writeBigUInt64LE(BigInt(value), 40 + 8 * n));
    }
    writeSync(fd, fields, 0, fields.length, at + name.length);
    closeSync(fd);
  }
  // Planned reads take hundreds of mappings, and the evaluation of declarations would copy those for each of its processes.
  write(0);
  for (const bytes of [padding, ...image]) appendFileSync(file, bytes);
  return () => write(fieldOf(image, "reads") ? 1 + +mapsByPage : 0, true);
}

/** Runs `bun compile` for an executable that is going to have an image. With `setsMode`, it replaces NODE_ENV. */
export function compileWithRuntime(args: string[], cwd?: string, isChecked = false, setsMode = false) {
  // Both tiers have to see the same environment, and the static one reads neither file.
  const flags = ["--no-script", "--no-compile-autoload-dotenv", "--no-compile-autoload-bunfig"];
  flags.push("--define=import.meta.env=import.meta.env", ...(setsMode ? [] : ["--env=disable"]));
  const kept = {
    BUN_STATIC_KEEPS_RUNTIME: "1",
    BUN_STATIC_KEEPS_CHECKS: isChecked ? "1" : undefined,
    // See page_bundles.rs.
    BUN_STATIC_PAGE_DEFINES: Object.entries(PAGE_DEFINES).flat().join("\x1f"),
  };
  return runBun(["compile", ...flags, ...args], undefined, cwd, TARGET, kept);
}
/** Whether `bun compile` leaves out the compilers and the command line, which are over half of Bun. That takes a section of the release's link. */
async function isTrimmable() {
  const read = async (at: number, size: number) => {
    const part = Bun.file(TARGET).slice(at, at + size);
    return Buffer.from(await part.arrayBuffer());
  };
  const header = await read(0, 64);
  const names = await read(header.readUIntLE(40, 6) + 64 * header.readUInt16LE(62), 64);
  return (await read(names.readUIntLE(24, 6), names.readUInt32LE(32))).includes(".bun_trim\0");
}
/** Makes "file" an executable for a program that has no engine, and returns whether that has a payload. */
export async function copyRuntime(file: string, isChecked = false) {
  if (!(await isTrimmable())) return (copyFileSync(TARGET, file), false);
  const compiled = !isChecked && product("runtime");
  if (compiled) return (restore(compiled, file), true);
  // The executable has these names in it. No configuration of the program's is meant for this.
  const cwd = `${file}.empty`;
  await Promise.all([Bun.write(join(cwd, "main.js"), ""), Bun.write(join(cwd, "tsconfig.json"), "{}")]);
  await compileWithRuntime(["main.js", "--outfile", "main"], cwd, isChecked);
  renameSync(join(cwd, "main"), file);
  rmSync(cwd, { recursive: true });
  return true;
}

/** The path of each of the other entries, by its name in the executable. */
function embeddedEntries(entry: string, { otherEntries = [], root }: CompileOptions) {
  const outside = (directory: string) => otherEntries.find(path => relative(directory, path).startsWith("../"));
  if (root === undefined) for (root = dirname(resolve(entry)); outside(root);) root = dirname(root);
  if (outside(root)) throw new Error(`"${outside(root)}" is not inside the root`);
  const nameOf = (path: string) =>
    path.endsWith(".node") ? basename(path) : relative(root, path).replace(/\.\w+$/, ".js");
  return new Map(otherEntries.map(path => [nameOf(path), realpathSync(path)]));
}

function runsAsWorker(entry: string, { origins, cuts }: Bundle) {
  const text = cuts ? origins.text : readFileSync(entry, "utf8");
  const { sources, sourcesContent } = origins.map;
  return asksForThread(text)
    ? /\bBun\.main\b|\bmeta\.(url|path|filename)\b|\bargv\[1\]/.test(text)
    : !cuts &&
        HANDS_ON_PATH.test(text) &&
        sources.some((path, n) => {
          const other = (!path.includes("node_modules/") && sourcesContent?.[n]) || "";
          return STARTS_GIVEN_FILE.test(other) && asksForThread(other);
        });
}
/** The bundler's module for one: its path, and its name in the executable. */
const ADDON = /^\/\/ (.+\.node)\n.*\n.*require\("\/\$bunfs\/root\/(.+\.node)"\)/gm;
/** The constant names of workers that are not paths of files, such as "./job" for job.ts, and what they lead to. */
function shortNamesOfWorkers(entry: string, { source, workers }: Bundle) {
  const calls = workers.length ? [...source.matchAll(/\bnew [\w.]*Worker\d*\("([^"/][^"]*)"[,)]/g)] : [];
  return calls.map(([, name]) => ({
    key: name[0] === "." ? join(EMBEDDED, name) : name,
    file: [resolve("main"), realpathSync(entry)]
      .flatMap(from => [resolveName("./" + name, from), resolveName(name, from)])
      .find(file => workers.includes(file!)),
  }));
}

/** Makes "file" an executable of AOT with the engine's program, the workers and the assets. With nothing to copy, that has started when the call returns. */
async function buildEngine(
  file: string,
  entry: string,
  bundle: Bundle,
  bridge: Bridge,
  given: CompileOptions & { order?: string; forked?: string[]; isRepeated: boolean },
) {
  const [{ execArgv = [], script = "" }, others] = [given, embeddedEntries(entry, given)];
  let program = sourceOfBridge(bridge);
  const startsItself = runsAsWorker(entry, bundle);
  if (startsItself) program = runningInWorkers(program, realpathSync(entry));
  // frames.h knows the frames of the bridge by this name.
  const home = resolve(realpathSync(given.keep ?? dirname(file)), `${basename(file)}-static-engine`);
  if (given.isRepeated) rmSync(home, { recursive: true, force: true });
  const copying: Promise<unknown>[] = [];
  // AOT embeds the time of each asset. A copy has that of its original, and a directory the latest of its files.
  const times = new Map<string, number>();
  const write = (name: string, contents: string | Buffer | Blob, time = 0) => {
    const path = resolve(home, name);
    mkdirSync(dirname(path), { recursive: true });
    for (let at = path; at.startsWith(home); at = dirname(at)) times.set(at, Math.max(time, times.get(at) ?? 0));
    return (
      typeof contents === "string" || Buffer.isBuffer(contents)
        ? writeFileSync(path, contents)
        : copying.push(Bun.write(path, contents)),
      path
    );
  };
  const files = new Map<string, Blob>();
  for (const asset of bundle.assets) if (!asset.isOfPage) files.set(join(asset.path), asset);
  const [workers, names, unwrapped] = [new Map<string, string>(), [] as string[][], [] as string[]];
  function pathsOf(path: string) {
    // Only a program that has paths of the build can ask by one.
    const near = [realpathSync(entry), path, dirname(path)].map(dirname).filter(place => place !== "/");
    const knowsPath = near.some(place => bundle.source.includes(`"${place}`));
    return [virtualPath(path, realpathSync(entry)), ...(knowsPath ? [path] : [])];
  }
  const shortNames = shortNamesOfWorkers(entry, bundle);
  for (const path of bundle.workers.toSorted()) {
    // Most are imported by a file that has their name.
    const code = readFileSync(path, "utf8");
    const isEntry = ASKS_IF_ENTRY.test(code);
    const wrapper = workerName(path, realpathSync(entry));
    isEntry ? unwrapped.push(path) : workers.set(wrapper, path);
    const name = EMBEDDED + wrapper;
    const keys = [name, ...pathsOf(path), ...shortNames.flatMap(({ key, file }) => (file === path ? key : []))];
    for (const [name, asset] of files)
      if (extname(name) === extname(path) && (await asset.text()) === code) keys.push(EMBEDDED + name);
    for (const key of keys) names.push([key, isEntry ? relative(home, path) : name]);
  }
  for (const [name, path] of others) name.endsWith(".node") ? files.set(name, Bun.file(path)) : workers.set(name, path);
  let assets = `const __readsDisk = ${!!given.allowCodeFromDisk}, __addons = new Map(), __workers = new Map(${JSON.stringify(names)});\n`;
  let namesFiles = false;
  const { addons = [], libraries = [] } = bundle;
  const spell = (path: string) => JSON.stringify("./" + relative(dirname(resolve(home, script)), path));
  const mentions = libraries.map(path => `try { require.resolve(${spell(path)}) } catch {} `).join("");
  const addAddon = (name: string, path: string) => (
    (namesFiles = true),
    (assets += `__addons.set(${JSON.stringify(name)}, () => { ${mentions}return require(${spell(path)}) });\n`)
  );
  for (const path of addons) {
    addAddon(virtualPath(path, realpathSync(entry)), path);
    if (bundle.source.includes('"' + homeOf(path)!.slice(0, -1))) addAddon(path, path);
  }
  // An addon finds its libraries by relative paths, so AOT has to take all of them from where they are.
  for (const [, path, name] of libraries.length ? bundle.source.matchAll(ADDON) : [])
    if (!others.has(name) && existsSync(path) && files.delete(name)) addAddon(EMBEDDED + name, resolve(path));
  const forks = new Map<string, string>();
  if (given.forked) {
    for (const key of pathsOf(realpathSync(entry))) forks.set(key, EMBEDDED + script);
    // Each has to be the main module of its process.
    for (const path of [...given.forked, ...others.values().filter(path => CODE_FILE.test(path))]) {
      if (!unwrapped.includes(path)) unwrapped.push(path);
      const fromEntry = join(EMBEDDED, relative(dirname(realpathSync(entry)), path));
      for (const key of [...pathsOf(path), fromEntry]) forks.getOrInsert(key, virtualPath(path, join(home, script)));
    }
    for (const [key, name] of [...forks]) for (const other of otherSpellings(key)) forks.getOrInsert(other, name);
  }
  assets += `const __forks = new Map(${JSON.stringify([...forks])}), __processes = ${forks.size && 'require("node:child_process")'};\n`;
  // The entry brings them along under the same names.
  if ((startsItself || bundle.workers.includes(realpathSync(entry))) && given.assetNaming === "[name].[ext]")
    for (const name of files.keys()) if (!name.endsWith(".node")) files.delete(name);
  const [imports, copies]: string[][] = [[], []];
  // All at once, since this thread may be too busy for many turns.
  const paths = Array.from(files, ([name, contents]) => write(name, contents));
  if (copying.length) await Promise.all(copying.splice(0));
  for (const [n, name] of [...files.keys()].entries()) {
    const path = paths[n];
    if (name.endsWith(".node")) addAddon(EMBEDDED + name, path);
    else {
      imports.push(`import asset${n} from ${JSON.stringify(path)} with { type: "file" };\nBun.file(asset${n});\n`);
      copies.push(`--asset=${path}`);
    }
  }
  const data = new Map(bundle.data);
  // These go past `__addons`, so the name of an addon is not enough.
  if (addons.length && /\b(dlopen|createRequire)/.test(bundle.source)) for (const path of addons) data.set(path, true);
  for (const path of given.assets?.map(path => realpathSync(path)) ?? [])
    for (const name of statSync(path).isFile() ? [""] : new Bun.Glob("**").scanSync(path))
      data.set(join(path, name), true);
  const roots = new Set<string>();
  // If these were imported, AOT would compile the scripts among them, and lose one that a worker's page has too.
  for (const asset of bundle.assets)
    if (asset.isOfPage && !files.has(join(asset.path)))
      roots.add(`--asset=${write(asset.path, Buffer.from(await asset.arrayBuffer()))}`);
  for (const [path, hasContents] of data) {
    const name = virtualPath(path, realpathSync(entry)).slice(EMBEDDED.length);
    if (name === script) continue;
    hasContents ? write(name, Bun.file(path), statSync(path).mtimeMs) : write(name, "");
    if (hasContents) await copying.pop();
    roots.add(`--asset=${join(home, name.split("/")[0])}`);
  }
  if (USES_WEBASSEMBLY.test(bundle.source) && !given.without?.includes("wasm")) {
    const readable = [...data].flatMap(([path, hasContents]): string[] =>
      hasContents ? [virtualPath(path, realpathSync(entry)).slice(EMBEDDED.length)] : [],
    );
    const { modules, added } = filesForWebAssembly(
      bundle,
      [...files.keys(), ...readable].filter(name => name !== script),
      home,
      EMBEDDED,
    );
    // AOT compiles a module that is named in a statement that it keeps, and does not embed it.
    for (const [n, bytes] of modules.entries())
      assets += `Bun.hash("${basename(write(`static-${n}.wasm`, bytes))}");\n`;
    namesFiles ||= modules.length > 0;
    for (const [name, contents] of added) roots.add(`--asset=${dirname(write(name, contents))}`);
  }
  // A worker may also start from an asset.
  const hasOtherCode =
    workers.size || unwrapped.length || startsItself || files.keys().some(name => extname(name) === extname(script));
  const setsMode = !!hasOtherCode && !given.noBundle;
  // In the functions of the bundle, only what was spelled in another way is left.
  if (setsMode)
    program = applyEdits(
      program,
      Array.from(
        findInCode(program, /(?<=\bprocess\.env)\.((?:NODE|BUN)_ENV)(?![\w$\\])/g),
        ({ 0: found, 1: key, index }) => [index, index + found.length, `["${key}"]`],
      ),
    );
  // Static code has one thread, so the engine runs the workers.
  const entries = [
    write(script, `// @ts-nocheck\n${assets}${imports.join("")}${program}`),
    ...[...workers].map(([name, path]) => write(name, `import ${JSON.stringify(path)};`)),
  ];
  const ordering: string[] = [];
  if (!given.without?.includes("order")) {
    if (given.record) ordering.push("--aot-record-order");
    else if (given.order) ordering.push(`--aot-order=${write("static-engine.order", given.order)}`);
  }
  const options = [
    ...(execArgv.length ? [`--compile-exec-argv=${execArgv.join(" ")}`] : []),
    ...(given.noFunctionSource ? ["--no-compile-function-source"] : []),
    ...(given.allowCodeFromDisk ? ["--aot-allow-code-from-disk"] : []),
    ...ordering,
  ];
  function build(...naming: string[]) {
    // Half a millisecond survives the conversion to seconds.
    for (const [path, time] of times) utimesSync(path, 0, (Math.floor(time) + 0.5) / 1000);
    return compileWithRuntime(
      [
        ...(unwrapped.length ? [`--root=${home}`] : []),
        ...(hasOtherCode ? GIVEN_FLAGS : [`--loader=${extname(script)}:js`]),
        ...options,
        ...naming,
        ...roots,
        ...entries,
        ...unwrapped,
        "--outfile",
        file,
      ],
      given.noFunctionSource ? dirname(home) : undefined,
      given.check,
      setsMode,
    );
  }
  progress("starts on the engine");
  const hasFiles = hasOtherCode || namesFiles || files.size || roots.size || forks.size || libraries.length;
  const copied = !hasFiles && !options.length && !given.check && copyEngine(file, script, bridge);
  if (copied) return (await copied, progress("has copied the engine"), false);
  async function buildWithUsualNames() {
    write(script, `// @ts-nocheck\n${assets}${program}`);
    await build(...copies, ...(given.assetNaming ? [`--asset-naming=${given.assetNaming}`] : []));
  }
  // The files above have their names already, but libraries need their paths, and two assets of workers may need their hashes.
  const hasDirectories = given.assetNaming && files.keys().some(name => name.includes("/") && !name.endsWith(".node"));
  if (libraries.length || hasDirectories) await buildWithUsualNames();
  else
    await build("--asset-naming=[name].[ext]").catch(error =>
      error.message.includes("TS100054") ? buildWithUsualNames() : Promise.reject(error),
    );
  progress("has the engine");
  return startsItself;
}

/** The engine's program has its path in it, so a random name would make each executable different. */
function makeDirectoryFor(outfile: string) {
  for (let n = 0; ; n++) {
    const directory = `${outfile}.tmp${n}`;
    try {
      return (mkdirSync(directory, 0o700), directory);
    } catch (error: any) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

export const compile = (entry: string, options: CompileOptions) =>
  makeExecutable(entry, options, options.noBundle ? compileBundle : compileProgram);
export async function makeExecutable(entry: string, given: CompileOptions, makeImage: typeof compileProgram) {
  const outfile = resolve(given.outfile);
  // A pipe has no real path.
  const real = (path?: string) => (path && existsSync(path) && statSync(path).isFile() ? [realpathSync(path)] : []);
  const replaced = [outfile, given.record, given.recordCoverage, given.saveProfile, given.observe].flatMap(real);
  for (const path of [entry, given.signatures, given.coverage, given.otherEntries, given.assets].flat())
    if (replaced.length && replaced.includes(real(path)[0])) throw new Error(`the output would overwrite "${path}"`);
  if (real(given.profile).includes(real(outfile)[0])) throw new Error(`the output would overwrite "${given.profile}"`);
  if (given.verify && !given.sealed) throw new Error("--verify-prebuilt needs --sealed");
  if (given.observe && !given.sealed) throw new Error("--observe needs --sealed");
  if (given.saveProfile && !given.profile) throw new Error("--save-profile needs a recording as --profile");
  if ((given.coverage || given.recordCoverage) && (!given.profile || given.record))
    throw new Error("a coverage needs --profile, and no --record");
  if (given.coverage && given.recordCoverage) throw new Error("a build cannot both use and record a coverage");
  const placeOf = (path: string) => real(path)[0] ?? resolve(path);
  for (const path of [given.profile, given.saveProfile, given.observe, given.outfile])
    if (path && given.recordCoverage && placeOf(path) === placeOf(given.recordCoverage))
      throw new Error(`the coverage would overwrite "${path}"`);
  if (statSync(outfile, { throwIfNoEntry: false })?.isFile() === false)
    throw new Error(`"${outfile}" is not a regular file`);
  const others = embeddedEntries(entry, given);
  const { execArgv = [] } = given;
  for (const word of execArgv)
    if (/\s/.test(word) || !OPTIONS.includes(word.split("=")[0])) throw new Error(`static code would ignore ${word}`);
  const imageOnly = given.image;
  const strict = !!(given.strict || imageOnly || given.noCollector);
  const signatures = given.rules ?? (given.signatures === undefined ? "" : await Bun.file(given.signatures).text());
  // As in AOT, unless the engine's program cannot have that name.
  const own = basename(realpathSync(entry));
  const isFree = /\.[cm]?[jt]sx?$/.test(own) && !others.has(own.replace(/\w+$/, "js"));
  const script = isFree ? own : `${basename(outfile)}.mjs`;
  // The previous output may be running, and has its file mapped.
  mkdirSync(dirname(outfile), { recursive: true });
  if (given.keep) mkdirSync(given.keep, { recursive: true });
  const directory = makeDirectoryFor(outfile);
  const cleaner = startCleaner(directory);
  const file = join(directory, basename(outfile));
  /** The latest build. An early guess at the program may have been wrong. */
  let engine: { origins: Origins; program: string; order?: string; done: Promise<boolean> } | undefined;
  let forked: string[] | undefined;
  function takeEngine(bundle: Bundle, program: string, order = engine?.order) {
    const [{ origins }, before] = [bundle, engine];
    if (program === before?.program && origins === before.origins) return;
    const asks = !given.prepared && !given.noBundle && seemsToFork(bundle.source);
    async function build() {
      if (before || asks) await Promise.allSettled([before?.done]);
      forked = asks ? await forkedBy(realpathSync(entry), bundle) : given.prepared?.forked;
      return buildEngine(file, entry, bundle, JSON.parse(program), {
        ...given,
        script,
        order,
        forked,
        isRepeated: !!before,
      });
    }
    (engine = { origins, program, order, done: build() }).done.catch(() => {});
  }
  try {
    const result = await makeImage(resolve(entry), signatures, {
      ...given,
      strict,
      script,
      replaced,
      takeEngine,
      rules: signatures,
    });
    if (execArgv.length && !fieldOf(result.image, "has_system"))
      throw new Error("--exec-argv needs the system library, which --without inference gives");
    if (given.noFunctionSource && result.inParts === undefined)
      throw new Error("--no-function-source needs a build in parts, which --without inference gives");
    if (result.engine) takeEngine(result, result.engine);
    else (await Promise.allSettled([engine?.done]), (engine = forked = undefined));
    const startsItself = await engine?.done;
    let finish;
    if (imageOnly) {
      result.image[0].write(`#!/bin/sh\nexec '${TARGET.replaceAll("'", "'\\''")}' --static-tier "$0" "$@"\n`);
      writeFileSync(file, Buffer.concat(result.image), { mode: 0o777 });
    } else {
      const hasPayload = !!result.engine || (await copyRuntime(file, given.check));
      finish = embed(file, result.image, hasPayload, execArgv.length > 0, given.mapByPage);
    }
    if ("toPrebuild" in result && result.toPrebuild) {
      progress("wrote the executable");
      const { slow, caveats } = await prebuild(
        file,
        result.image.reduce((size, bytes) => size + bytes.length, 0),
        result.toPrebuild,
        { ...given, verify: given.verify || !!given.record },
      );
      result.summary = slow.map(name => `${name} ${OUT_OF_TIME}\n`).join("") + result.summary;
      result.caveats.push(...caveats);
      progress("evaluated the declarations");
    }
    if (result.origins) result.caveats.push(...caveatsOfHeap(result.origins.map));
    // Unless it is closed, a program has all of its source. That cannot be searched, nor can the modules that run in AOT.
    const isPacked =
      result.reason !== undefined || startsItself || result.workers.length || forked?.length || others.size;
    const searched = [...result.image, Buffer.from(result.engine ?? "")];
    const warnings = result.warnings?.filter(text => isPacked || mayHave(searched, result.evidence?.get(text))) ?? [];
    result.caveats.push(...warnings, ...caveatsOfListings(result, given.assets));
    finish?.();
    renameSync(file, outfile);
    const workers = startsItself ? [...new Set([...result.workers, realpathSync(entry)])] : result.workers;
    return { ...result, workers, forked: forked?.filter(path => !workers.includes(path)) ?? [] };
  } finally {
    await Promise.allSettled([engine?.done]);
    // Another build may take the name as soon as it is free.
    await cleaner[Symbol.asyncDispose]();
    rmSync(directory, { recursive: true, force: true });
  }
}
