// Scans and compiles parts. A compiled one names what it needs, and gets the addresses of those later.

import { edenGC, fullGC } from "bun:jsc";
import { appendFileSync, writeFileSync } from "node:fs";
import { shareHeld } from "../addresses";
import { constantsIn } from "../constants";
import { directionOf } from "../direction";
import { ownerOf, type FrameOwner } from "../frames";
import { forgetSites } from "../lower";
import { isConstructor, isMethod } from "../open/lower";
import { lastUpTo } from "../origins";
import { statementsOf } from "../parse";
import {
  awaits,
  functions,
  isClass,
  prefixOfName,
  resolve,
  symbolOfMethod,
  useNames,
  type Fn,
  type Node,
} from "../scope";
import { OWN_BODY, SYSTEM_BODY, SYSTEM_PREFIX, withoutGaps } from "../system";
import { giveWay, textOfError } from "../tools";
import { annotations, TYPES, useAnnotations } from "./annotations";
import { seemsChanged } from "./areas";
import {
  assemble,
  countLeads,
  packFrames,
  spellingFor,
  spellingOf,
  translate,
  withAddresses,
  type Procedure,
  type Translated,
} from "./assemble";
import { audit } from "./audit";
import { chaotic } from "./chaos";
import { shared, useChunks } from "./chunks";
import type { Coverage } from "./coverage";
import { DeclaredLowering, type Sighting } from "./declared";
import { doubt, DOUBTS } from "./doubts";
import { checkDrops, UNDECIDED } from "./drops";
import { KEEP_LAYOUTS, PartEmitter, readAllFacts } from "./emit";
import { unreachedBlocksOf, useFacts } from "./facts";
import { Flow, type Block } from "./flow";
import { forecast } from "./forecast";
import { UNUSED } from "./groups";
import { guessHeat, HEAT_LOG, heatOf, Survey, useHeat } from "./heat";
import { forgetTexts, useParts } from "./ir";
import { Leads } from "./leads";
import { checkLoans } from "./loans";
import { idOf, PartLowering, standInFor, type Part } from "./lower";
import { compilePattern, lowerMatchers } from "./matchers";
import { viewsMadeIn, type Views } from "./numbers";
import { optimizeAll, type Written } from "./optimize";
import {
  FIRST_FUNCTION,
  FOR_CALLER,
  INITIALIZER,
  MAIN,
  positionOfId,
  RESUME,
  TREATMENTS,
  type SharedOutline,
} from "./outline";
import { boxesOf, type Depth } from "./owned";
import { explainPlans, finishPlans, MIN_RUNS, planOf, startPlans, usePlans, type Hints, type Plans } from "./ownership";
import { useGuesses, type Guess } from "./packing";
import { applyFacts, exportPart } from "./phases";
import {
  noteConsulted,
  openBatch,
  stored,
  usePrecompiled,
  watchCallees,
  type BatchReader,
  type BatchWriter,
} from "./precompiled";
import { forgetPredictions, predict, summarize, usePredictions } from "./predict";
import { explainPredictions } from "./predict/explain";
import type { Needs, Order } from "./prelude";
import { readProfile, readTraining, Recording, SavedProfile, type Profile, type Summary } from "./profile";
import { candidatesIn } from "./proposals";
import { settleIdle } from "./proven";
import { hasOwnedFields, makeRecords } from "./records";
import { scan, stepsOf } from "./scan";
import { unseal } from "./sealed";
import { settleVariables } from "./settled";
import { structOf } from "./shapes";
import {
  flowOf,
  forgetShelved,
  gatherMembers,
  labelOf,
  memberOf,
  newShelf,
  shelvedCounts,
  useMembers,
  useShelves,
  type Label,
} from "./shelf";
import { linkStock } from "./stock/link";
import { resolveStores, storesOf } from "./stores";
import { findSymbols, useSymbolsOfLibrary } from "./symbols";
import { readerOf, type Table } from "./table";

export interface Setup {
  outline: SharedOutline;
  script: string;
  names: Map<string, string>;
  symbolsOfLibrary?: string[];
  records: boolean;
  coverage?: Coverage;
  sealed: boolean;
  runsScripts?: boolean;
  infersRecords: boolean;
  unsealed: string[];
  /** There is room for fast paths everywhere. */
  isSmall: boolean;
  /** See heat.ts. */
  guessesHeat: boolean;
  hasFloor: boolean;
  savesProfile: boolean;
  provesAll: boolean;
  hasTimeLimits: boolean;
  /** Also with LIMITS_FROM_DISK. */
  mayHaveTimeLimits: boolean;
  showsPrivate: boolean;
  seesDeaths: boolean;
  mayUpload: boolean;
  hasContexts: boolean;
  addressings: number[];
  collects: boolean;
  guesses: Guess[];
  explains: boolean;
  checks: boolean;
  /** Whether a note says where its call is in the source. */
  quotes: boolean;
  hidesNames: boolean;
  without: string[];
}
/** For a `PartInfo` of parts.h. */
export interface Description {
  id: number;
  captures: number;
  constructs: number;
  hasPrototype: boolean;
  /** As from "directionOf", unless that is 0. */
  direction?: number;
  /** See `structOf`. */
  struct: number;
  reader?: number;
  from: number;
  to: number;
  length: number;
  /** An index of FUNCTION_PROTOTYPES. */
  variant: number;
  blocks: number;
  owner: FrameOwner;
  group: number;
  turn: number;
  /** That of the runs that have asked for its name. */
  named: number;
  /** Without a profile. See areas.ts. */
  seemsChanged?: boolean;
  /** The blocks that are proven not to run. 0 stands for all. */
  removed?: number[];
}
/** It has to survive JSON. */
export interface Lowered {
  links: string[];
  /** For each link, the first group that needs it. */
  groups: number[];

  /** One of each for each procedure. */
  descriptions: Description[];
  names: string[];
  /** The functions that its code has numbers for, from FIRST_FUNCTION on. */
  ids: number[];
}

const MAX_INLINED_SOURCE = 800;
const MAX_COST = 2 ** 16;
/** In milliseconds and in bytes. */
const [TIDY_EVERY, MAX_GARBAGE] = [10, 16e6];

declare const self: Worker;
let source: string;
/** By the piece of the source, the typed arrays that it and its neighbors make. */
const [PIECE, views] = [1 << 17, new Map<number, Views>()];
const viewsNear = (position: number) =>
  views.getOrInsertComputed(Math.floor((position - setup.outline.systemEnd) / PIECE), n => {
    const [from, to] = [Math.max(n - 1, 0), n + 2].map(n => setup.outline.systemEnd + n * PIECE);
    return viewsMadeIn(n < 0 ? "" : source.slice(from, to));
  });
let setup: Setup;
let summary: Summary | undefined;
let profile: Profile | undefined;
/** Without that, the system library has one of its own. */
let training: Profile | undefined;
const profileOf = (part: { isSystem: boolean }) => profile ?? (part.isSystem ? training : undefined);
let readOutline: (key: string) => string;
/** With the function that it is of, the links that it needs, and the length of its text. */
type Emitted = Procedure & { id: number; links: Uint32Array; size: number };
/** No text can be translated until all are emitted, so they wait compressed. */
const pending = new Map<
  number,
  { procedures: Emitted[]; text: Buffer; ids: number[]; reader?: BatchReader; writer?: BatchWriter }
>();
/** Without the copy, it would keep the room for the worst case. */
const compressed = (text: Buffer) => Buffer.from(Bun.zstdCompressSync(text, { level: 1 }));
const translated = new Map<number, { functions: Translated; ids: number[] }>();
/** See leads.ts. */
let counters: Uint8Array | undefined;
const leadsOf = (ids: number[]) =>
  counters && new Leads(counters, id => (id < FIRST_FUNCTION ? id : ids[id - FIRST_FUNCTION]));

const facts = new Map<string, any>();
const readFact = (name: string) => JSON.parse(readOutline(name) || "null") ?? undefined;
const factOf = (name: string) => facts.getOrInsertComputed(name, readFact);

/** Puts each initializer that can wait in a function, and returns the functions that exist before any code runs. */
function arrange(program: Node): Node[] {
  const { treatments, variables } = setup.outline;
  const roots: Node[] = [];
  const at = ({ start, end }: Node, type: string, rest: object) => ({ type, start, end, ...rest });
  const assign = (n: Node, id: Node, right: Node) =>
    at(n, "AssignmentExpression", { operator: "=", left: { ...id }, right });
  function initializer(n: Node) {
    if (n.id) return assign(n, n.id, isClass(n) ? { ...n, type: "ClassExpression" } : n.init);
    const [first] = n.expression.arguments;
    if (first.body) return first.body.body[0].expression;
    // The helper lists its keys with for...in.
    const [key, value] = [at(n, "Identifier", { name: "__proto__" }), at(n, "Literal", { value: null })];
    n.expression.arguments[1].properties.unshift(at(n, "Property", { kind: "init", key, value }));
    const empty = at(n, "ObjectExpression", { properties: [] });
    return at(n, "SequenceExpression", { expressions: [assign(n, first, empty), n.expression, { ...first }] });
  }
  function lazily(n: Node, body: Node, after?: unknown) {
    const facts = { params: [], body, expression: true, isLazy: true, after, runsOnce: true, role: INITIALIZER };
    return roots[roots.push(at(n, "ArrowFunctionExpression", facts)) - 1];
  }
  function takeApart({
    id,
    init: {
      arguments: [wrapped],
    },
  }: Node) {
    const [{ imports, hasCode, number }, first] = [variables.get(id.name) as any, roots.length];
    let reached = 2;
    wrapped.body.body = stepsOf(wrapped)
      .slice(imports)
      .flatMap(s => {
        if (!treatments.has(s.start)) return s;
        const { after } = variables.get(s.expression.left.name) as any;
        lazily(s, s.expression, after);
        return reached < (reached = after[1]) ? at(s, "Progress", { after }) : [];
      });
    if (hasCode) roots.push(Object.assign(wrapped, { runsOnce: true, shownName: id.name, module: number }));
    return roots.slice(first);
  }
  const statements: Node[] = program.body.flatMap(
    (s: Node) => s.declarations?.map((d: Node) => ({ ...s, declarations: [d] })) ?? s,
  );
  const run: Node[] = [];
  program.body = statements.flatMap(s => {
    const n = s.declarations?.[0] ?? s;
    const treatment = treatments.get(n.start);
    if (treatment === "dropped" || (s.kind === "var" && !n.init)) return [];
    if (treatment === "lazy") return lazily(n, initializer(n));
    if (treatment === "module") return takeApart(n);
    if (treatment || s.type === "FunctionDeclaration") roots.push(n.init ?? s);
    else run.push(s);
    return s;
  });
  Object.defineProperty(program, "run", { value: run }).async = run.some(awaits);
  return roots;
}

/** What is in runtime/system has no source, unlike the modules of src/js. */
const standsForNative = (fn?: Fn | null): boolean =>
  !!fn && (fn.name.startsWith(OWN_BODY) || standsForNative(fn.parent));
/** Bun's own functions have no prototype, unless they are classes. One would lead a context of node:vm to the main realm. */
function isHelperOfSystem(fn: Fn) {
  let top = fn.parent;
  while (top && !top.name.startsWith(SYSTEM_BODY)) top = top.parent;
  const isMember = fn.node.parent?.left?.object || !standsForNative(fn);
  return !!top && (/^_?[a-z]/.test(fn.name) || (!/^[\w$]/.test(fn.name) && isMember));
}
const guessesChanges = () => !profile && !setup.without.includes("areas");
function describe(flow: Flow) {
  const { fn } = flow.lowering;
  const { params = [], async, generator, parent } = fn.node;
  const isMember = !fn.classNode && isMethod(fn.node);
  const { start, end } = fn.classNode ?? (isMember ? parent : fn.node);
  const profile = profileOf(flow.lowering.part);
  const description: Description = {
    id: idOf(fn),
    captures: flow.lowering.captured.length,
    // A declared function makes its own instance, as a class does.
    constructs: fn.classNode ? 1 : flow.lowering.struct ? 3 : 2 * +isConstructor(fn),
    struct: setup.without.includes("structs") || !(fn.classNode || isConstructor(fn)) ? 0 : structOf(fn),
    hasPrototype: (!!generator || (!fn.classNode && isConstructor(fn))) && !isHelperOfSystem(fn),
    direction: (!(flow.lowering instanceof DeclaredLowering) && !fn.classNode && directionOf(fn.node)) || undefined,
    from: standsForNative(fn) && !fn.classNode ? end : start + (isMember && parent.static ? "static ".length : 0),
    to: end,
    length: params.slice(0, params.findIndex((p: Node) => /^(Assignment|Rest)/.test(p.type)) >>> 0).length,
    variant: +!!async + 2 * +!!generator,
    blocks: flow.blocks.length,
    owner: ownerOf(fn),
    reader: flow.lowering.reader || undefined,
    group: profile?.groupOf(idOf(fn)) ?? UNUSED,
    turn: profile?.turnOf(idOf(fn)) ?? 0,
    named: profile?.namedGroupOf(idOf(fn)) ?? UNUSED,
    seemsChanged: (guessesChanges() && seemsChanged(fn)) || undefined,
  };
  if (flow.lowering.part.hidesNames) return { description, name: (description.owner.name = "") };
  const symbol = fn.node.parent?.value === fn.node && symbolOfMethod(fn.node.parent);
  if (symbol) return { description, name: `[${symbol.description}]` };
  return { description, name: fn.node.shownName ?? prefixOfName(fn.classNode ?? fn.node) + fn.name };
}

function load(start: number, end: number) {
  const { outline, script, sealed } = setup;
  const program: Node = { type: "Program", start, end, role: MAIN, body: [...statementsOf(source, start, end)] };
  program.sloppyFrom = outline.sloppyFrom;
  const roots = arrange(program);
  functions.length = 0;
  const isSystem = start < outline.systemEnd;
  useNames(isSystem ? new Map() : setup.names);
  const modules = isSystem ? roots.filter(n => n.id?.name.startsWith(SYSTEM_BODY)) : [];
  for (const n of modules) n.runsOnce = true;
  const textOf = (n: Node) => source.slice(n.start, n.end);
  const has = (name: string) => outline.variables.has(name) && (isSystem ? name.startsWith(SYSTEM_PREFIX) : true);
  const main = resolve(program, false, true, { has });
  if (!setup.without.includes("settling")) settleVariables(functions);
  const snapshot = standInFor(script, setup.runsScripts);
  const own = new Set<number>();
  for (const name of main.scope.vars.keys()) {
    const top = outline.variables.get(name);
    if (top?.onlyIn === undefined) continue;
    if (top.onlyIn <= start || top.onlyIn > end) throw new Error(`scan.ts has missed a mention of ${name}`);
    if (top.kind === "function") own.add(top.callee.id);
  }
  const part: Part = {
    outline,
    isSystem,
    countsLoops: !isSystem && setup.mayHaveTimeLimits && !setup.hasTimeLimits,
    textOf,
    constants: new Map(modules.flatMap(n => constantsIn(n, textOf))),
    without: setup.without,
    sealed,
    snapshot,
    functions: new Set(roots.map(n => n.fn)),
    statements: new Map(),
    captures: new Map(),
    watched: new Map(),
    exposed: new Set([main, ...roots.flatMap(n => (own.has(idOf(n.fn)) ? [] : n.fn))]),
    hidden: new Set(),
    hidesNames: setup.hidesNames && !isSystem,
    showsPrivate: setup.showsPrivate,
    seesDeaths: setup.seesDeaths,
    mayUpload: setup.mayUpload,
    hasContexts: setup.hasContexts,
    // An owned struct cannot have a second reference.
    addressings: hasOwnedFields(start, end) ? [] : setup.addressings,
    loans: [],
    applied: new Set(),
    branded: [],
  };
  shareHeld(functions, part.addressings);
  return { program, main, part };
}
/** Some functions of a part. The cost says about how long they take to emit. */
export type Batch = { key: number; ids: number[]; cost: number };
function lower(from: number, to: number) {
  for (const known of [facts, profile, training]) known?.clear();
  forgetSites();
  const { program, main, part } = load(from, to);
  const start = program.run.length ? (part.functions.add(main), idOf(main)) : undefined;
  const guesses = (setup.isSmall || setup.guessesHeat || !!profile) && !part.isSystem;
  const shelf = newShelf(guesses && (!profile || setup.hasFloor), guesses);
  const survey = guessesHeat(part) ? new Survey() : undefined;
  const sightings: Sighting[] = [];
  // The early ones do not wait for the facts, and only the last wait for the plans.
  const [early, late, last]: Batch[][] = [[], [], []];
  let lowerings: Iterable<PartLowering> = part.functions.values().map(fn => {
    const lowering = new (annotations && !part.isSystem ? DeclaredLowering : PartLowering)(part, fn);
    return (lowering.lower(), lowering);
  });
  const hasRecords = part.sealed && (setup.infersRecords || hasOwnedFields(from, to));
  const records = hasRecords ? makeRecords(part, (lowerings = [...lowerings]), from, to, setup) : [];
  const flows = Iterator.from(lowerings).map(lowering => {
    const [flow, { fn }] = [new Flow(lowering), lowering];
    const counts = profileOf(part)?.meet(flow);
    for (const [row, type, isWritten] of (lowering as DeclaredLowering).sightings ?? [])
      sightings.push([row, type === TYPES.any && (!profile || counts?.totals) ? 0 : type, isWritten]);
    shelf.add(flow, describe(flow), counts);
    survey?.add(flow);
    const batches = waitsForPlans(counts) ? last : counts?.totals ? late : early;
    const cost = lowering.nextReg * (counts?.totals ? 4 : 1);
    if (!batches.length || batches.at(-1)!.cost + cost > MAX_COST) batches.push({ key: idOf(fn), ids: [], cost: 0 });
    batches.at(-1)!.ids.push(idOf(fn));
    batches.at(-1)!.cost += cost;
    return flow;
  });
  const exported = exportPart(flows, profile);
  const hasStores = part.sealed && !part.isSystem;
  const stores = hasStores ? storesOf(main, part, hasRecords) : undefined;
  const applied = [...part.applied];
  return {
    exported,
    applied,
    branded: part.branded,
    loans: part.loans,
    sightings,
    shelf: shelf.finish(),
    survey: survey?.finish(),
    early,
    late,
    last,
    start,
    records,
    stores: stores && JSON.stringify(stores),
  };
}

function inSharedMemory(part: ReturnType<typeof lower>) {
  part.exported.code = new Int32Array(shared(part.exported.code).buffer);
  return { ...part, shelf: shared(part.shelf) };
}

const guessesHeat = (part: Part) => setup.guessesHeat && !part.isSystem;
function waitsForPlans(counts?: { peaks?: Uint32Array }) {
  // The plans tell which facts need guards.
  const always = setup.isSmall || setup.without.includes("trust");
  return setup.provesAll || counts?.peaks?.some(n => always || n >= MIN_RUNS);
}
function takeFlow(id: number) {
  const flow = flowOf(id, setup.sealed);
  const totals = setup.savesProfile && profile!.countsOf(id, flow.blocks.length);
  if (totals) readAllFacts(flow, totals, profile!);
  settleIdle(flow);
  if (DOUBTS)
    doubt(flow, [planOf(id, 0), planOf(id, 1), planOf(id, 2)], setup.isSmall || !profile || !!shelvedCounts(id));
  else applyFacts(flow, setup.without);
  return flow;
}
/** Functions of any part, for inlining. */
const others = new Map<
  number,
  | {
      fn: Pick<Label, "callee" | "size" | "ignoresSelf" | "makesCalls" | "makesTailCalls"> & {
        classNode: boolean;
        takesThis: boolean;
      };
      flow?: Flow;
    }
  | undefined
>();
function consult(id: number) {
  noteConsulted(id);
  return others.getOrInsertComputed(id, () => {
    const label = labelOf(id);
    return (
      label && {
        fn: {
          callee: label.callee,
          ignoresSelf: label.ignoresSelf,
          makesCalls: label.makesCalls,
          makesTailCalls: label.makesTailCalls,
          size: label.size,
          classNode: label.description.constructs === 1,
          takesThis: label.description.constructs === 2,
        },
      }
    );
  });
}
function otherFunction(id: number, maxSize = MAX_INLINED_SOURCE) {
  const found = consult(id);
  if (found && found.fn.size < maxSize) return (found.flow ??= takeFlow(id));
}

/** As if each block had its group, but were cold. */
const WITHOUT_HEAT = {
  countsOf: (id, blocks, kind) => (kind === "peaks" ? new Uint32Array(blocks) : profile!.countsOf(id, blocks, kind)),
  factsOf: (_i, _key) => undefined,
} as Profile;
/** Returns the JSON of a `Lowered`. A draft has no code. It only tells the linker early what the real thing is going to need. */
function emit(key: number, order: string, isDraft: boolean) {
  const [{ records }, ids] = [setup, JSON.parse(order)];
  others.clear();
  const result: Lowered = { links: [], groups: [], descriptions: [], names: [], ids: [] };
  const [known, numbers, spellings] = [new Map<string, number>(), new Map<number, number>(), [] as string[]];
  /** By the procedure at hand, each with the first group that needs it. */
  const needed = new Map<number, number>();
  function need(name: string, group: number) {
    const n = known.getOrInsert(name, known.size);
    if (n === spellings.length)
      (spellings.push(spellingFor(n, name)), result.links.push(name), result.groups.push(UNUSED));
    if (group < result.groups[n]) result.groups[n] = group;
    return n;
  }
  function link(name: string, group: number) {
    if (isDraft && name[0] === "c") return spellingOf(0);
    const n = need(name, group);
    if (group < needed.getOrInsert(n, UNUSED)) needed.set(n, group);
    return spellings[n];
  }
  const numberOf = (id: number) => (id < FIRST_FUNCTION ? id : numbers.getOrInsert(id, FIRST_FUNCTION + numbers.size));
  // Those that are not precompiled are emitted, and have a text.
  const [procedures, emitted, texts]: [Emitted[], Emitted[], Written[]] = [[], [], []];
  const variants = new Map<number, number>();
  const variantOf = (id: number, depth: Depth) =>
    variants.getOrInsertComputed(id + FOR_CALLER[depth], variant => {
      const { isCopied, sites } = planOf(id, depth);
      const isPlain =
        isCopied && !DOUBTS && !(id % 8) && labelOf(id)?.description.variant === 0 && waitsForPlans(shelvedCounts(id));
      return isPlain && sites.values().some(site => site.home === "caller") ? variant : id;
    });
  const queue = (ids as number[]).flatMap(id =>
    ([0, 1, 2] as const)
      .filter(depth => !depth || (!(id % 8) && variantOf(id, depth) !== id))
      .map(depth => [id, depth] as const),
  );
  const hasFloor = setup.hasFloor && !isDraft;
  const forecasts = (!profile || hasFloor) && !records && !setup.without.includes("predictions");
  const withStruct = (id: number, d: Description) => {
    if (forecasts && d.struct) d.struct = forecast.structOf(id) || d.struct;
    return d;
  };
  const { reader, writer } = openBatch(key, setup.mayHaveTimeLimits ? "limited" : "code", result);
  reader?.ids.forEach(numberOf);
  for (const [id, depth] of queue) {
    const ready = reader?.take(id, need);
    for (const { procedure, description } of ready ?? []) {
      if (!setup.quotes) procedure.spans = undefined;
      procedures.push(procedure as Emitted);
      result.descriptions.push(withStruct(id, description));
      result.names.push(procedure.name);
    }
    if (ready) continue;
    // With fast paths, a batch leaves a hundred times as much garbage as text.
    if (performance.now() > collected + TIDY_EVERY) collect();
    const flow = takeFlow(id);
    const [{ fn, part }, { description, name }] = [flow.lowering, labelOf(id)!];
    withStruct(id, description);
    if (flow.blocks.some(b => b.isRemoved)) description.removed = [...unreachedBlocksOf(id)];
    const refuse = (fault: string) => {
      const [text, log] = [
        `unsafe code for ${source.slice(fn.node.start, fn.node.start + 160)}\n${fault}`,
        process.env.BUN_STATIC_AUDIT,
      ];
      if (!log || log === "1") throw new Error(text);
      appendFileSync(log, text + "\n\n");
    };
    const guess = guessesHeat(part) ? heatOf(flow) : undefined;
    const heat = profile ? undefined : guess;
    if (heat) description.turn = heat.turn;
    const add = (entry: Block, facts: Description, without = setup.without): void => {
      needed.clear();
      const emitter = new PartEmitter(
        flow,
        entry,
        {
          link,
          numberOf,
          collects: setup.collects,
          // A function that the training has not run is not known to be cold. It may be newer.
          profile: isDraft ? WITHOUT_HEAT : training && shelvedCounts(id) ? training : profile,
          // The library's code is the same in all programs.
          forecast: forecasts && !part.isSystem && !(training && shelvedCounts(id)) ? forecast : undefined,
          otherFunction,
          memberOf,
          sourceOf: id => consult(id)?.fn,
          planOf,
          variantOf,
          viewsNear,
          records,
          stops: setup.hasTimeLimits && !part.isSystem,
          polls: setup.mayHaveTimeLimits && !part.isSystem,
          outlastsLimits: setup.mayHaveTimeLimits && part.isSystem,
          passesStops: setup.mayHaveTimeLimits,
          checks: setup.checks,
          without,
          isHot: heat?.isHot ?? (setup.isSmall && !part.isSystem && !profile && !flow.lowering.runsOnce(fn)),
          grades: heat?.grades,
          floor: hasFloor ? (guess ?? { isHot: false }) : undefined,
          isAllBusy: guess?.isAllBusy,
        },
        depth,
      );
      const misuse = checkDrops(emitter.lines, emitter.ledger, depth, planOf, at => result.links[+at.slice(1)]);
      if (misuse) {
        if (without !== setup.without) throw new Error(`unsafe code for ${fn.name}: ${misuse}`);
        if (misuse !== UNDECIDED && (setup.checks || process.env.BUN_STATIC_AUDIT)) refuse(misuse);
        return add(entry, facts, [...without, "ownership"]);
      }
      result.descriptions.push(facts);
      if (isDraft) return;
      const { lines, notes, frames, calls, claims, heats } = emitter;
      if (heats) appendFileSync(HEAT_LOG!, Array.from(heats, ([n, hot]) => `${id}.${n} ${+hot}\n`).join(""));
      const fault = claims && audit({ lines, calls, claims }, facts.captures, at => result.links[+at.slice(1)]);
      if (fault) refuse(fault);
      const spans = setup.quotes ? new Uint32Array(3 * notes.length) : undefined;
      if (spans) notes.forEach((node, n) => node && ([spans[3 * n], spans[3 * n + 1], spans[3 * n + 2]] = node.quote));
      texts.push(emitter.finish());
      procedures.push({
        id,
        links: Uint32Array.from(needed.keys()),
        size: 0,
        name,
        hasTrap: emitter.hasTrap,
        group: facts.group,
        coverage: setup.coverage && { ...setup.coverage, name: parseInt(profile!.keyOfFunction(id), 36) },
        spans,
        frames: packFrames(frames, numberOf),
        calls: new Uint32Array(calls),
      });
      emitted.push(procedures.at(-1)!);
      result.names.push(name);
      writer?.add(id, { ...facts, struct: labelOf(id)!.description.struct }, needed);
    };
    add(flow.blocks[0], depth ? { ...description, id: id + FOR_CALLER[depth], blocks: 0, named: UNUSED } : description);
    if (flow.resume)
      add(flow.resume, {
        ...description,
        id: description.id + RESUME,
        captures: flow.frameSize + boxesOf(planOf(description.id, 0)),
        variant: 0,
        blocks: 0,
        named: UNUSED,
      });
  }
  result.ids = [...numbers.keys()];
  const { text, sizes } = optimizeAll(texts, KEEP_LAYOUTS);
  sizes.forEach((size, n) => (emitted[n].size = size));
  if (!isDraft) pending.set(key, { procedures, text: compressed(text), ids: result.ids, reader, writer });
  return JSON.stringify(result);
}

/** Of a batch: the functions that have left it, and the positions of the procedures and links that stay. */
export type Withdrawal = Batch & { procedures: number[]; links: Set<number> };
/** Takes back the functions that were emitted before the solver found code in them that is never reached. */
function withdraw() {
  const all: Withdrawal[] = [];
  for (const [key, part] of setup.without.includes("removal") ? [] : pending) {
    const gone = new Set(part.procedures.flatMap(({ id }) => (unreachedBlocksOf(id).length ? id : [])));
    if (!gone.size) continue;
    const [procedures, links] = [[] as number[], new Set<number>()];
    const text = Bun.zstdDecompressSync(part.text);
    let [from, to] = [0, 0];
    part.procedures = part.procedures.filter((p, n) => {
      if (((from += p.size), gone.has(p.id))) return false;
      to += text.copy(text, to, from - p.size, from);
      for (const link of p.links) links.add(link);
      return procedures.push(n);
    });
    part.text = compressed(text.subarray(0, to));
    all.push({ key, ids: [...gone], cost: (from - to) >> 6, procedures, links });
  }
  return all;
}

let [tidied, collected, kept] = [0, 0, 0];
/** The engine would only do so after hundreds of megabytes, as it counts all shared memory for each thread. */
function collect() {
  const size = edenGC();
  // The engine may have made a full collection of its own.
  kept = size > kept + MAX_GARBAGE ? fullGC() : Math.min(kept, size);
  return (collected = performance.now());
}
/** Between two items hardly anything is alive. */
function tidyUp() {
  if (performance.now() < tidied + TIDY_EVERY) return;
  for (const known of [facts, profile, training, others, forecast]) known?.clear();
  (forgetSites(), forgetTexts(), forgetShelved(), forgetPredictions(), (functions.length = 0));
  tidied = collect();
}

/** In milliseconds. */
const WORK_BEFORE_REST = 20;
let worked = 0;
let resting: Timer | undefined;
/** A thread that waits allocates nothing, so it would keep the garbage of its last request while the others need more. */
function restAfter(work: number) {
  clearTimeout(resting);
  if ((worked += work) > WORK_BEFORE_REST) resting = setTimeout(() => (Bun.gc(true), (worked = 0)), 1);
}

export const REQUESTS = {
  share(name: string, items: unknown[][], taken: Int32Array) {
    for (let item; (item = Atomics.add(taken, 0, 1)) < items.length; tidyUp())
      postMessage({ item, value: (REQUESTS as any)[name](...items[item]) });
  },
  useChunks,
  usePrecompiled,
  useAnnotations,
  candidates(from: number, to: number) {
    const { main, part } = (profile?.clear(), load(from, to));
    const candidates = (part.isSystem ? [] : part.functions.add(main)).values().flatMap(fn => {
      const lowering = new PartLowering(part, fn);
      const flow = (lowering.lower(), new Flow(lowering));
      const counts = profile?.meet(flow);
      return !profile || counts?.totals ? candidatesIn(flow, counts?.totals) : [];
    });
    return [...candidates];
  },
  /** The JSON of a `Scanned`, or "" if the cuts may be wrong. */
  scan: (from: number, to: number, impostors: string[]) =>
    stored("scan", from, () => JSON.stringify(scan(source, from, to, impostors)) ?? ""),
  readProfile: (path: string, withShapes?: boolean, withThrift?: boolean) =>
    readProfile(path, source, withShapes, withThrift),
  readTraining,
  /** "treatments" has in ascending order four times each position, plus an index of TREATMENTS. */
  prepare(given: Setup, variables: Table, treatments: Uint32Array, counts?: Summary, trained?: Summary) {
    unseal(given.unsealed);
    useGuesses(given.guesses, given.without);
    [setup, readOutline, summary] = [given, readerOf(variables), counts];
    const treatmentAt = (position: number) =>
      TREATMENTS[treatments[lastUpTo(treatments, 4 * position + 3)] - 4 * position];
    setup.outline.variables = { get: factOf, has: name => !!factOf(name) };
    setup.outline.treatments = { get: treatmentAt, has: position => !!treatmentAt(position) };
    profile = counts && new (chaotic(counts.saved ? SavedProfile : Recording))(counts, source);
    training = trained && new (chaotic(SavedProfile))(trained, source);
    if (profile) [profile.training, training] = [training, undefined];
    useSymbolsOfLibrary(given.symbolsOfLibrary);
    if (training) watchCallees(training);
    if (profile instanceof Recording && given.savesProfile) profile.entries = new Map();
  },
  lower: (from: number, to: number) => stored("lowered", from, () => lower(from, to), inSharedMemory),
  useCode: (parts: Int32Array[], shelves: Uint32Array[]) => (useParts(parts), useShelves(shelves)),
  gatherMembers,
  useMembers,
  /** Only this thread, and the processes that it starts. */
  giveWay: () => giveWay(0),
  summarize: (ids: Int32Array) => stored(`summary${ids[0] % 8}`, positionOfId(ids[0]), () => summarize(ids)),
  predict,
  usePredictions,
  explainPredictions,
  useFacts,
  guessHeat,
  useHeat,
  useHints: (unsealed: string[], hints: Hints[], trusts: boolean) => (unseal(unsealed), startPlans(hints, trusts)),
  plan: finishPlans,
  explainPlans,
  checkLoans,
  usePlans(plans: Plans) {
    for (const key of plans.keys())
      if (key % 4 === 3 && !waitsForPlans(shelvedCounts((key - 3) / 4))) throw new Error("a function lacks its guards");
    usePlans(plans);
  },
  emit,
  withdraw,
  entries: () => (profile as Recording).entries!,
  patterns: (names: string[]) => names.map(compilePattern),
  lowerMatchers,
  linkStock: (directory: string, order: Order, needs: Needs) =>
    linkStock(directory, withoutGaps(source, order.system), order, needs),
  useCounters: (given: Uint8Array) => void (counters = given),
  translate(orders: { key: number; addresses: Int32Array; keep?: string }[], threads: number) {
    const parts = orders.map(({ key, addresses, keep }) => {
      const part = pending.get(key)!;
      pending.delete(key);
      part.text = Bun.zstdDecompressSync(part.text);
      part.writer?.finish(part.procedures, part.text, addresses);
      withAddresses(part.text, addresses);
      if (keep) writeFileSync(keep, part.text);
      return { ...part, ...part.reader?.link(part.procedures, part.text, addresses) };
    });
    translate(parts, threads).forEach((functions, n) => {
      const { ids, merge } = parts[n];
      if (merge) functions = merge(functions);
      if (counters) countLeads(functions, leadsOf(ids)!);
      translated.set(orders[n].key, { functions, ids });
    });
    parts.length = 0;
    tidyUp();
  },
  resolveStores: (texts: string[]) => resolveStores(texts, setup.infersRecords),
  assemble: (keys: number[]) =>
    keys.map(key => {
      const { functions, ids } = translated.get(key)!;
      return (translated.delete(key), tidyUp(), assemble(functions, summary?.runs, leadsOf(ids)));
    }),
};
self.onmessage = ({ data }) => {
  if (typeof data === "string") return findSymbols((source = data));
  const began = performance.now();
  try {
    const [name, ...args] = data;
    const value = (REQUESTS as any)[name](...args);
    postMessage(
      { value },
      name === "assemble" ? value.flatMap(Object.values).flatMap((list: any) => list.buffer ?? []) : [],
    );
  } catch (error) {
    postMessage({ error: textOfError(error) });
  }
  restAfter(performance.now() - began);
};
