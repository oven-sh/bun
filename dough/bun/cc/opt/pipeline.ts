// What is done to a function, in order.
import { conventionOf, findExits, giveUp, handOn, hoistAddresses, keepToTheUsual, shapeHoles, Stands } from "./holes.ts";
import { int, latin1 } from "dough";
import { FN_FRAME, FN_HOT, linkName, TierFunction } from "../all.ts";
import type { Patterns } from "./texts.ts";
import { runAhead } from "./ahead.ts";
import { Aliases, findEscapes } from "./alias.ts";
import { countDown, pairCarries } from "./carries.ts";
import { pointToElements, pointToPages } from "./arm64/address.ts";
import { bringTogether } from "./arm64/neighbours.ts";
import { chainTests } from "./arm64/tests.ts";
import { toInstructions } from "./arm64/vectors.ts";
import { emit as emitForArm64 } from "./arm64/emit.ts";
import { polish as polishForArm64 } from "./arm64/polish.ts";
import { select as selectForArm64 } from "./arm64/select.ts";
import { assign } from "./assign.ts";
import { bundleNumbers } from "./bundles.ts";
import { Refused } from "./variables.ts";
import { findUnclean, findWide, separateWide } from "./wide.ts";
import { build } from "./build.ts";
import { faultsOfFrame, Selected } from "./check-frame.ts";
import { faultsOfAllocation } from "./check.ts";
import { paint } from "./colour.ts";
import { emit, Emitted } from "./emit.ts";
import { carryUnflipped, hasFlips } from "./flips.ts";
import { keepFloats } from "./floats.ts";
import { tidy } from "./flow.ts";
import { buildFrame } from "./frame.ts";
import { findHomes } from "./homes.ts";
import { countMultiples, dropIdleCounters, rebase, testAhead, widenCounters } from "./induction.ts";
import { trimFills } from "./fills.ts";
import { makeInPlace } from "./in-place.ts";
import { inlineCalls, MANY_TURNS } from "./inline.ts";
import { Fn, Loop, Op } from "./ir.ts";
import { gatherKept } from "./kept.ts";
import { fetchLate } from "./late.ts";
import { layOut } from "./layout.ts";
import { Live } from "./live.ts";
import { rotateFurther, rotateLoops, shapeLoops, unrollFully } from "./loops.ts";
import { dropDeadStores } from "./memory.ts";
import { estimate, findLoops, order, sweep, tellVersions } from "./order.ts";
import { unpack } from "./pack.ts";
import { packNeighbors } from "./pairs.ts";
import { Walk } from "./pass.ts";
import { place, takeBack } from "./place.ts";
import { bringResults, clearAtOnce, pairOverflows, pairProducts, putOff, shareCounts, stepAhead } from "./within.ts";
import { keepsContext, polish } from "./polish.ts";
import { skipBits } from "./counts.ts";
import { goRound } from "./itself.ts";
import { raiseCommon } from "./raise.ts";
import { narrowChoices } from "./narrow.ts";
import { keepTags } from "./tags.ts";
import { stayWithVectors } from "./units.ts";
import { orderTerms } from "./terms.ts";
import { separateExits } from "./exits.ts";
import { copyAddresses, isPlait, loadFloats } from "./plaits.ts";
import { findWays, isStrand, keepOperands } from "./spools.ts";
import { asksTwice, chooseAmounts, doubtLater, doWithoutFrame, expand, giveUpOnConstants, guessInstead, keptIn, lower } from "./prepare.ts";
import { faultsOf, print, printMachine } from "./print.ts";
import { promote } from "./promote.ts";
import { select } from "./select.ts";
import { askForBoth } from "./searches.ts";
import { shareSlots } from "./share.ts";
import { simplify } from "./simplify.ts";
import { sinkCommon } from "./sink.ts";
import { lendCopies, splitSlots } from "./slots.ts";
import { spill } from "./spill.ts";
import { summarize, Summary } from "./summary.ts";
import { lookUp } from "./tables.ts";
import { noteWhatStaysLow } from "./upper.ts";
import { dropForks, judgeOfLanes, versionLoops } from "./version.ts";
import { walkAlong } from "./walks.ts";
import type { World } from "./world.ts";

export class Settings {
  /** It matters more how long it takes to compile. */
  isQuick = false;
  /** So many nodes are not worth other threads. */
  little: number = 200;
  isShort = false;
  setsErrno = true;
  knowsLibrary = true;
  /** After each step, that the result is well formed. */
  checks = false;
  spoils = false;
  /** How many of the steps that can be left out are done. */
  steps = 1000;
  /** The functions from this symbol on get one less. */
  last = 0x7fffffff;
  /** By types. */
  tellsApart = true;
  /** Jumps keep away from multiples of 32 bytes. */
  mindsEdges = true;
  /** Vectors may be made of turns, and of neighbors. */
  takesLanes = true;
  packs = true;
  /** See both.ts */
  doubles = false;
  isAsked = false;
  /** The function that is printed. */
  shown = "";
  /** The functions that come first. */
  order: string[] = [];
  /** All of them lies behind all else, between two symbols. */
  atTheEnd = new Set<string>();

  /** For a function on which the usual ones have failed */
  quick(): Settings {
    const it = new Settings();
    it.isQuick = true;
    it.mindsEdges = this.mindsEdges;
    it.takesLanes = this.takesLanes;
    it.packs = this.packs;
    return it;
  }
}

/** So is what has never run when the program was tried out. */
const isQuick = (fn: Fn, settings: Settings): boolean => (settings.isQuick && !fn.isStencil) || (fn.entered === 0 && !fn.turnsTightly);

export const OWN_FAULT = "the optimizer has made a mistake";

function complain(world: World, fn: Fn, step: string, faults: string[]): void {
  if (faults.length > 0) throw new Error(`after ${step}: ${faults.slice(0, 8).join("\n")}\n${fn.shown}`);
}

function check(world: World, fn: Fn, settings: Settings, step: string): void {
  if (settings.shown !== "" && settings.shown === latin1(linkName(world.link, fn.symbol))) fn.shown += print(fn, step);
  if (settings.checks) complain(world, fn, step, faultsOf(fn));
}

export class Outcome {
  constructor(
    readonly summary: Summary | null,
    readonly code: Emitted | null,
    readonly shown: string,
    readonly refusal: string,
  ) {}
}

class Steps {
  constructor(
    readonly world: World,
    readonly fn: Fn,
    readonly settings: Settings,
    private next: int,
  ) {}

  /** One that can be left out. */
  take(name: string, step: () => void): void {
    const number = this.next++ + (this.fn.symbol < this.settings.last ? 0 : 1);
    if (number >= this.settings.steps) return;
    step();
    check(this.world, this.fn, this.settings, name);
  }

  /** How many walks may yet be worth it. */
  due = 0;

  after(did: boolean): boolean {
    if (did) this.due = 2;
    this.fn.isRenewed ||= did;
    return did;
  }

  clean(): void {
    this.take(
      "simplify",
      () =>
        void (
          this.due > 0 &&
          (this.due = simplify(this.world, this.fn, isQuick(this.fn, this.settings) ? Walk.Only : Walk.Early) ? this.due - 1 : 0)
        ),
    );
  }

  inLoops(name: string, step: () => boolean): void {
    this.take(name, () => {
      findLoops(this.fn);
      if (this.fn.loops.length === 0) return;
      shapeLoops(this.fn);
      estimate(this.fn);
      this.after(step());
    });
  }
}

function weigh(fn: Fn): void {
  findLoops(fn);
  estimate(fn);
}

/** What can be done without knowing the other functions. */
function start(world: World, f: TierFunction, settings: Settings): Steps {
  const fn = build(world, f);
  fn.isStencil = world.stands[fn.symbol] >= Stands.IsStencil;
  if (fn.symbol === settings.last - 1) fn.shown += `last: ${latin1(linkName(world.link, fn.symbol))}\n`;
  order(fn);
  promote(fn);
  sweep(fn);
  if (fn.isStencil && isPlait(world.stands[fn.symbol])) keepOperands(fn, world.stands);
  check(world, fn, settings, "promote");
  if (!fn.isStencil && !isQuick(fn, settings)) tellVersions(fn);
  const steps = new Steps(world, fn, settings, 0);
  for (let turn = 0; turn < 2; turn++) {
    let did = false;
    steps.take("slots", () => void (did = splitSlots(fn)));
    if (turn === 1 && isQuick(fn, settings) && !did) break;
    steps.after(true);
    steps.clean();
  }
  if ((fn.flags & FN_FRAME) !== 0) doWithoutFrame(fn);
  steps.take("itself", () => void steps.after(goRound(world, fn)));
  weigh(fn);
  if (steps.after(lookUp(fn))) weigh(fn);
  if (isQuick(fn, settings)) steps.due = 0;
  return steps;
}

export function begin(world: World, f: TierFunction, settings: Settings): Outcome {
  const { fn, due } = start(world, f, settings);
  return new Outcome(summarize(fn, due > 0), null, fn.shown, "");
}

function resume(world: World, from: Summary, settings: Settings): Steps {
  const fn = unpack(from.code);
  fn.isStencil = world.stands[fn.symbol] >= Stands.IsStencil;
  order(fn);
  sweep(fn);
  weigh(fn);
  const steps = new Steps(world, fn, settings, 5);
  steps.due = from.isUnfinished ? 1 : 0;
  return steps;
}

/** With `patterns`, as far as to the code. */
export function complete(
  world: World,
  from: Summary,
  settings: Settings,
  inlines: boolean,
  keeps: boolean,
  patterns: Patterns | null,
): Outcome {
  const steps = from.source === null ? resume(world, from, settings) : start(world, from.source!, settings);
  const fn = steps.fn;
  const size = from.source === null ? from.whole : fn.renumber();
  let hasChanged = false;
  for (let turn = 0, again = inlines; turn < 2; turn++) {
    steps.take("inline", () => void steps.after((again &&= inlineCalls(world, fn, size))));
    if (again) tidy(fn, false);
    for (let more = 0; more < 2; more++) {
      steps.take("slots", () => void steps.after(again && splitSlots(fn)));
      if (again) steps.clean();
      else steps.take("simplify", () => {});
    }
    if (again) weigh(fn);
    hasChanged ||= again;
  }
  const summary = !keeps ? null : hasChanged ? summarize(fn, steps.due > 0) : from;
  if (patterns === null) return new Outcome(summary, null, fn.shown, "");
  fn.turnsTightly = fn.isSmall && hasTightLoop(fn);
  fn.takesLanes = settings.takesLanes;
  fn.isWhole = !fn.isStencil;
  if (isQuick(fn, settings)) steps.due = 0;
  steps.after(giveUpOnConstants(fn));
  if (fn.isStencil) cutToSize(world, fn, settings);
  // What is known of values has not been kept.
  steps.inLoops("further", () => !fn.isStencil && !fn.isSmall && !isQuick(fn, settings) && rotateFurther(fn));
  steps.inLoops("rotate", () => rotateLoops(fn) || (!hasChanged && !isQuick(fn, settings)));
  steps.clean();
  if (isQuick(fn, settings)) {
    steps.take("shorten", () => void (fn.isSmall && shorten(world, fn)));
    expand(world, fn);
    steps.take("floats", () => keepFloats(fn));
    steps.take("choose", () => void tidy(fn, true));
    const code = generate(world, fn, patterns, settings);
    return new Outcome(summary, code, fn.shown, "");
  }
  steps.take("flips", () => {
    if (fn.isStencil || !hasFlips(fn)) return;
    weigh(fn);
    if (steps.after(carryUnflipped(fn, false))) simplify(world, fn, Walk.Early);
  });
  for (let turn = 0, again = !fn.isStencil || isPlait(world.stands[fn.symbol]); turn < 2; turn++) {
    let did = false;
    steps.inLoops("unroll", () => (did = again &&= unrollFully(fn, judgeOfLanes(world, fn))));
    steps.clean();
    steps.take("slots", () => void steps.after(did && splitSlots(fn)));
    steps.clean();
  }
  weigh(fn);
  steps.take("in place", () => void steps.after(makeInPlace(world, fn)));
  steps.take("lend", () => void steps.after(lendCopies(fn) && splitSlots(fn)));
  steps.clean();
  if (hasChanged && lookUp(fn)) simplify(world, fn, Walk.Early);
  fn.hasLimits = false;
  steps.take("choose", () => void tidy(fn, true));
  steps.due = 0;
  steps.after(fn.hasLimits);
  steps.inLoops("guess", () => guessInstead(fn));
  steps.inLoops("bits", () => skipBits(fn));
  steps.clean();
  steps.due = 0;
  steps.inLoops("widen", () => [narrowChoices(fn), widenCounters(fn)].includes(true));
  steps.clean();
  steps.due = 0;
  steps.inLoops("version", () => {
    if (fn.isStencil) return false;
    if (fn.isSmall || !dropForks(world, fn)) return versionLoops(world, fn);
    simplify(world, fn, Walk.Early);
    shapeLoops(fn);
    estimate(fn);
    versionLoops(world, fn);
    return true;
  });
  steps.clean();
  steps.inLoops("unroll", () => fn.hasLanesOfTurns && unrollFully(fn, (_, turns) => turns > 8));
  steps.clean();
  steps.inLoops("multiples", () => (countMultiples(fn), dropIdleCounters(fn), false));
  steps.take("stores", () => {
    findEscapes(world, fn);
    dropDeadStores(fn, new Aliases(world, fn));
    shareSlots(fn);
    trimFills(fn, new Aliases(world, fn));
  });
  steps.inLoops("bundles", () => (settings.packs ? bundleNumbers(world, fn) : void 0, false));
  let hasRolled = false;
  steps.take("pairs", () => void (hasRolled = settings.packs && packNeighbors(world, fn)));
  weigh(fn);
  steps.take("sink", () => {
    if (fn.isStencil || !sinkCommon(fn)) return;
    tidy(fn, false);
    weigh(fn);
    lookUp(fn);
    tidy(fn, true);
  });
  expand(world, fn);
  check(world, fn, settings, "expand");
  steps.take("simplify", () => void simplify(world, fn, Walk.Last));
  steps.take("flips", () => void (!fn.isStencil && hasFlips(fn) && carryUnflipped(fn, true)));
  steps.take("floats", () => keepFloats(fn));
  if (hasRolled) findEscapes(world, fn);
  if (hasRolled) dropDeadStores(fn, new Aliases(world, fn));
  steps.take("choose", () => void tidy(fn, true));
  steps.take("doubt", () => {
    if (world.isArm64 || fn.isStencil || !fn.blocks.some(asksTwice)) return;
    weigh(fn);
    doubtLater(fn);
  });
  return new Outcome(summary, generate(world, fn, patterns, settings), fn.shown, "");
}

function hasTightLoop(fn: Fn): boolean {
  const calling = new Set<Loop>();
  weigh(fn);
  for (const b of fn.blocks)
    for (let i = b.loop === null || b.isCold ? null : b.first; i !== null; i = i.next) if (i.op === Op.Call) calling.add(b.loop!);
  return fn.blocks.some(b => b.headsLoop && !b.isCold && b.loop!.inner.length === 0 && !calling.has(b.loop!));
}

function shorten(world: World, fn: Fn): void {
  weigh(fn);
  makeInPlace(world, fn);
  findEscapes(world, fn);
  dropDeadStores(fn, new Aliases(world, fn));
  shareSlots(fn);
  trimFills(fn, new Aliases(world, fn));
  packNeighbors(world, fn);
  weigh(fn);
  if (sinkCommon(fn)) tidy(fn, false);
  weigh(fn);
}

function cutToSize(world: World, fn: Fn, settings: Settings): void {
  hoistAddresses(fn);
  simplify(world, fn, Walk.Early);
  weigh(fn);
  if (isStrand(world.stands[fn.symbol])) return findWays(fn, world.stands, world.isTrained);
  findExits(fn, world.stands);
  giveUp(fn, world);
  check(world, fn, settings, "again");
  fn.isRenewed = true;
  simplify(world, fn, Walk.Early);
  weigh(fn);
  handOn(fn, world.stands);
}

function generate(world: World, fn: Fn, patterns: Patterns, settings: Settings): Emitted {
  findLoops(fn);
  estimate(fn);
  testAhead(fn);
  if (!fn.isStencil && !fn.isSmall) askForBoth(fn);
  chooseAmounts(fn);
  lower(world, fn);
  if (fn.isStencil && isPlait(world.stands[fn.symbol])) copyAddresses(fn);
  check(world, fn, settings, "lower");
  weigh(fn);
  if (!fn.isStencil) raiseCommon(fn);
  if (world.isArm64 && !fn.isStencil && chainTests(fn)) {
    order(fn);
    weigh(fn);
  }
  if (!isQuick(fn, settings) && separateExits(fn)) weigh(fn);
  if (fn.isStencil) shapeHoles(fn);
  if (fn.isStencil) keepToTheUsual(fn);
  if (!world.isArm64) stayWithVectors(fn, fn.isStencil && !isStrand(world.stands[fn.symbol]));
  if (fn.isStencil) takeBack(fn);
  if (fn.isStencil && isPlait(world.stands[fn.symbol]) && !world.isArm64) loadFloats(world, fn);
  check(world, fn, settings, "holes");
  if (separateWide(fn)) {
    order(fn);
    weigh(fn);
    findWide(fn);
  }
  if (!isQuick(fn, settings)) orderTerms(fn);
  if (world.isArm64) toInstructions(world, fn, patterns);
  if (world.isArm64) pointToPages(fn);
  if (world.isArm64 && !fn.isStencil) pointToElements(fn);
  bringResults(fn);
  place(world, fn);
  check(world, fn, settings, "place");
  if (!isQuick(fn, settings) && !fn.isStencil) rebase(fn);
  if (!isQuick(fn, settings) && !fn.isStencil) walkAlong(fn);
  check(world, fn, settings, "walk");
  putOff(fn);
  if (!isQuick(fn, settings) && !fn.isStencil && !fn.isSmall) runAhead(world, fn);
  if (!isQuick(fn, settings) && !fn.isStencil) shareCounts(fn);
  stepAhead(fn);
  clearAtOnce(fn);
  if (world.isArm64 && !fn.isStencil) bringTogether(fn);
  check(world, fn, settings, "put off");
  // Better slow code than wrong code.
  if (faultsOf(fn).length > 0) throw new Refused(OWN_FAULT);
  if (fn.isStencil && !world.isArm64) keepTags(world, fn);
  pairCarries(fn);
  if (!world.isArm64) countDown(fn);
  pairOverflows(fn);
  if (!world.isArm64) pairProducts(fn);
  findUnclean(fn);
  const m = world.isArm64 ? selectForArm64(world, fn) : select(world, fn);
  m.mayBeHot = fn.entered > 0 && ((fn.flags & FN_HOT) !== 0 || fn.entered < world.hot);
  const show = (step: string): void => void (fn.shown += fn.shown === "" ? "" : printMachine(m, step));
  if (m.hasUpper && !m.isArm64) noteWhatStaysLow(m, patterns);
  const live = new Live(m);
  const selected = settings.checks ? new Selected(m) : null;
  show("select");
  const where = spill(m, live);
  show("spill");
  findHomes(m, live, where);
  try {
    const hints = paint(m, where, isQuick(fn, settings) && !fn.isSmall);
    const atEntry = assign(m, live, where, hints);
    if (!isQuick(fn, settings)) fetchLate(m, where, atEntry);
  } catch (e) {
    throw new Error(`${e instanceof Error ? e.message : ""}\n${fn.shown}`);
  }
  gatherKept(m, where, fn.blocks.length);
  buildFrame(m, fn, live, where);
  show("frame");
  if (selected !== null)
    complain(world, fn, "allocation", [...selected.faults(m), ...faultsOfFrame(m, fn), ...faultsOfAllocation(m, live)]);
  if (fn.entered > 0 && !m.mayBeHot) m.staysDecodedFrom = Math.min(world.hottest / fn.entered, MANY_TURNS);
  if (world.isArm64) polishForArm64(m);
  else polish(m);
  layOut(m);
  m.changes = (m.changes & ~keptIn(fn, conventionOf(fn))) >>> 0;
  if (world.isArm64) return emitForArm64(m, patterns, fn.isStencil && isStrand(world.stands[fn.symbol]));
  if (fn.isStencil && keepsContext(m)) m.always = world.always.slice();
  return emit(m, patterns, settings.mindsEdges && !fn.isStencil && !m.isSmall, fn.isStencil && isStrand(world.stands[fn.symbol]));
}
