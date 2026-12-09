"use dough";
import { Hints } from "./hints.ts";
import { Names } from "./names.ts";
import { Shelf } from "./shelf.ts";
import { Guesses, HAS_BEEN, Stage, keyOf } from "./surmise.ts";
import { Twins } from "./twins.ts";
import { Wholes } from "./wholes.ts";
import { K, Node } from "./ast.ts";
import { partsOf } from "./sugar.ts";
import { processors } from "./verdict.ts";
import { Alone } from "./alone.ts";
import { checkDropped } from "./dropped.ts";
import { lap, resetLaps, tellLaps } from "./clock.ts";
import { dropWhatIsForSpecializers } from "./ghosts.ts";
import { Late } from "./late.ts";
import { collectGarbage, getenv, inTurns, wipeNativeStack } from "dough";
import { closeSync, existsSync, openSync, readFileSync, readSync, writeFileSync, writeSync } from "node:fs";
import { setAside } from "./body.ts";
import { Bottoms } from "./bottoms.ts";
import { beginRound, breathe, clearUp, endOfLooks, isHeld, letCollect } from "./breath.ts";
import { Shared } from "./calls.ts";
import { Amend } from "./amend.ts";
import { makeInPlace } from "./in-place.ts";
import { jumpToHandlers } from "./landed.ts";
import { Caught } from "./caught.ts";
import { unfold } from "./unfold.ts";
import { Confined } from "./confined.ts";
import { shareBareFunctions } from "./bare.ts";
import { Demand } from "./demand.ts";
import { keepInVariables, Mostly } from "./mostly.ts";
import { Detours, forgetWhatCannotSink } from "./detours.ts";
import { keepAsDoubles, keepOrZero, keepAsIntegers, lookBehindDoubles } from "./doubles.ts";
import { Contracts } from "./contracts.ts";
import { checkCpu, checkImmediates } from "./cpu.ts";
import { dump } from "./dump.ts";
import { echoed } from "./echo.ts";
import { Effects } from "./effects.ts";
import { Emitter } from "./emit.ts";
import { Mistakes } from "./mutate.ts";
import { Escapes } from "./escapes.ts";
import { Left } from "./left.ts";
import { Lessons } from "./lessons.ts";
import { Lends } from "./lends.ts";
import { Owners } from "./owners.ts";
import { Facts } from "./facts.ts";
import { Fusion } from "./fusion.ts";
import { Guest, LINKED, OFFERS, checkOffers, isHosted, offeredBy } from "./guest.ts";
import { identityOf } from "./identity.ts";
import { Inliner } from "./inline.ts";
import { Inits } from "./inits.ts";
import { Restated } from "./restated.ts";
import { Racing, layOutForThreads, refuseLentGlobals, startsThreads } from "./racing.ts";
import { Diag, Fn, Ins, lineOf, Module, Op, OPERATES, Sym, WITH_TYPES } from "./ir.ts";
import { drain, entryFor, libraryEntry, lowerAgain, lowerBorder, lowerProgram, serveBorder } from "./lower.ts";
import { agrees, isAbsurd, isOfUnknown } from "./moot.ts";
import { checkMoves } from "./moves.ts";
import { ADDONS, dirname, Failure, FOREIGN, Program, joinPath, INTEGERS, mentions, namesOwners, undeclared } from "./program.ts";
import { Tasks } from "./tasks.ts";
import { plaits } from "./plaits.ts";
import { forgetBodies, forgetFunctions, forgetLongBodies, forgetText, forgetTypes, Known, openedBy, tell } from "./prune.ts";
import { OVERFLOWS, markHalved } from "./marks.ts";
import { Reach } from "./reach.ts";
import { emptyWhatNothingFits } from "./unborn.ts";
import { Memory } from "./reads.ts";
import { Neighbours } from "./neighbours.ts";
import { Parts } from "./parts.ts";
import { Postfix } from "./postfix.ts";
import { Repeats } from "./repeats.ts";
import { Tests } from "./tests.ts";
import { Vectors } from "./vectors.ts";
import { TK, Type } from "./types.ts";
import { Verifier } from "./verify.ts";
import { Zeros } from "./zeros.ts";
import { keepNearby } from "./rooms.ts";
import { keepingTests, split } from "./scalars.ts";
import { Secrets } from "./secrets.ts";
import { Shadows } from "./shadows.ts";
import { Sums } from "./sums.ts";
import { Unmade } from "./unmade.ts";
import { OnlyValues } from "./onlyvalues.ts";
import { tallyWithoutJumps } from "./tallies.ts";
import { Unswitch } from "./unswitch.ts";
import { Shortcuts } from "./shortcuts.ts";
import { Weighing } from "./weigh.ts";
import { BEYOND, SHUT } from "./usual.ts";

/** What is not said as long as there is another way */
let withheld: string[] | null = null;

function say(text: string): void {
  if (withheld === null) console.error(text);
  else withheld.push(text);
}

function show(d: Diag): void {
  for (const line of linesOf(d)) say(line);
}

function linesOf(d: Diag): string[] {
  const origin = d.module.origin, lines: string[] = [];
  lines.push((origin === null ? lineOf(d.module, d.pos) : lineOf(origin, d.module.originPos)) + ": error[" + d.code + "]: " + d.message);
  for (const n of d.notes) lines.push("    " + n);
  let depth = 0;
  const isOneOfMany = (f: Fn): boolean => f.module.isLib || (!f.module.isUsual && !f.isOnlyInstance);
  for (let f = d.fn; f !== null && f.from !== null && (isOneOfMany(f) || depth === 0) && depth < 6; f = f.from) {
    if (isOneOfMany(f) && f.module.origin === null && f.from.module.origin === null) lines.push("    in " + f.name + ", called at " + lineOf(f.from.module, f.fromPos));
    depth++;
  }
  return lines;
}

function wordsOf(line: string): string[] {
  const words: string[] = [];
  for (let from = 0, at = 0; at <= line.length; at++) {
    const c = at < line.length ? line.charCodeAt(at) : 0;
    if (c === 95 || (c >= 48 && c <= 57) || ((c | 32) >= 97 && (c | 32) <= 122)) continue;
    if (at > from) words.push(line.slice(from, at));
    from = at + 1;
  }
  return words;
}

const ONLY_LOOK = ["REQUIRE", "MAY", "P_threads", "GUEST_AT"];

/** The primitives that need nothing of the thread, also not by way of other macros. */
function purePrimitives(runtime: string): Set<string> {
  const macros = runtime.replaceAll("\\\n", " ").split("\n").filter(line => line.startsWith("#define ")).map(line => wordsOf(line.slice(8)));
  const needy = new Set<string>();
  for (let before = -1; before < needy.size; ) {
    before = needy.size;
    for (const words of macros) if (words.some(w => w.includes("cx") || (needy.has(w) && !ONLY_LOOK.includes(w)))) needy.add(words[0]);
  }
  return new Set<string>(["tail", ...macros.map(words => words[0]).filter(name => name.startsWith("P_") && !needy.has(name)).map(name => name.slice(2))]);
}

let last: number = 0;
const timed = getenv("DOUGH_TIMES") !== undefined;

function phase(name: string): void {
  breathe(1 / 4);
  const now = performance.now();
  if (timed) console.error(name + ": " + (now - last).toFixed(0) + " ms");
  last = now;
}

const AGAIN = -1;
/** With less to compile, and from the beginning */
const LESS = -2;
/** From the beginning, and without room for what the type checker does not see */
const TIMID = -3;
export const ALL_LEFT = 66;
const BEYOND_TYPES = ["'arguments' is not supported", "This function has no 'prototype'", "'Object' has no member", "'Reflect' has no member"];
const BEYOND_CLASSES = ["A class cannot be declared here", "Cannot extend what is not declared as a class", "Each call of its function makes another", "A class has to be open"];
/** The grade that has types beside open classes */
const BESIDE = 5;
const PATIENCE = 60;
/** So many rounds may end with the same complaints. */
const SAME = 16;
/** What needs more rounds to keep all its types does better to give up some. */
const HASTE = Number(getenv("DOUGH_HASTE") ?? 16);
const UNTOLD = ["infer", "type", "member", "name", "arity", "const", "unsupported", "class", "return", "tdz", "nullish", "dynamic", "assign"];

function makesPrecise(p: Program, diags: Diag[]): boolean {
  const all = p.types.guesses!.literal, before = all.size;
  for (const d of diags) for (let f = d.fn; f !== null; f = f.from ?? f.anchor) if (p.vague.has(f)) all.add(p.vague.get(f)!);
  return all.size > before;
}

function askAbout(p: Program, d: Diag): boolean {
  let m = d.module, pos = d.pos === 0 && d.fn?.module === m && p.guest === null ? d.fn!.pos : d.pos;
  for (let f = d.fn; !p.hints!.has(m); f = f!.from) {
    if (f?.from == null) return false;
    [m, pos] = [f!.from!.module, f!.fromPos];
  }
  return p.hints!.askAbout(m, pos, p.left !== null, isOfUnknown(d), (type, found) => agrees(p, m, type, found, d));
}

function seeWhatIsKept(p: Program): void {
  for (const m of p.order) for (const s of m.seen === null ? [] : [...m.scope.values()]) if (s.global !== null) m.saw("d", (s.node.a ?? s.node).pos, 0, s.global.type, p.root, null);
  for (const c of p.classes) for (const it of c.resolved && c.module?.seen != null ? (c.decl?.list.slice() ?? []) : []) if (it.a !== null && c.field(it.a.str) !== null) c.module!.saw("d", it.a.pos, 0, c.field(it.a.str)!.type, c.env, c);
}

function belowTry(reach: Reach): Set<Fn> {
  const all = new Set<Fn>();
  for (const fn of reach.fns) {
    if (!(fn.module.isLib ? fn.name !== "$runBelow" && fn.blocks.some(b => b.ins.at(0)?.op === Op.Catch) : fn.catches)) continue;
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.handler !== null) for (const t of reach.targets(ins)) all.add(t);
  }
  for (const fn of all) for (const t of reach.callees.get(fn)!) all.add(t);
  return all;
}

function findsUnproven(p: Program, reach: Reach): boolean {
  if (![...p.late.keys()].some(v => v.checkedInit)) return false;
  const all = belowTry(reach), g = p.types.guesses!, before = g.unproven.size;
  for (const fn of reach.fns.filter(each => each.module.isUsual && (each.catches || all.has(each)))) {
    for (const b of fn.blocks) for (const ins of b.ins) if (ins.place?.base.checkedInit === true && !ins.init && p.late.has(ins.place.base)) g.unproven.add(p.late.get(ins.place.base)!);
  }
  return g.unproven.size > before;
}

function guard(p: Program, reach: Reach): void {
  const all = belowTry(reach), g = p.types.guesses!, before = g.guarded.size + g.recurring.size;
  for (const fn of all) if (fn.module.isUsual) g.guarded.add(keyOf(fn.module.path, fn.pos, 0));
  for (const fn of p.words.has(OVERFLOWS) ? [...all].filter(each => each.module.isUsual) : []) {
    const below = new Set<Fn>(reach.callees.get(fn)!);
    for (const each of below) for (const t of below.has(fn) ? [] : reach.callees.get(each)!.slice()) below.add(t);
    if (below.has(fn)) g.recurring.add(keyOf(fn.module.path, fn.pos, 0));
  }
  g.hasNewBearers ||= g.guarded.size + g.recurring.size > before;
}

function lookBack(p: Program, reach: Reach): void {
  p.bearWhatComesBack();
  p.leaveOutArguments();
  if (p.catches() && !p.isUntyped) guard(p, reach);
  p.doubtWhatIsParsed();
}

/** Calls that cannot lead back to the function that makes them add little to the depth. */
function countOnlyRecursion(reach: Reach, groups: Fn[][]): void {
  const group = new Map<Fn, int>();
  for (const [i, all] of groups.entries()) for (const fn of all) group.set(fn, i);
  for (const fn of reach.fns) {
    const open: i32[] = [], kept = new Set<i32>(), counts = (ins: Ins): boolean => ins.op === Op.Call && (ins.fn!.name === "$deeper" || ins.fn!.name === "$back");
    for (const b of fn.module.isUsual ? fn.blocks : []) {
      for (const ins of b.ins) {
        if (!counts(ins)) for (const pos of [...reach.targets(ins), ...reach.calledBack(ins)].some(t => group.get(t) === group.get(fn)) ? open : []) kept.add(pos);
        else if (ins.fn!.name === "$deeper") open.push(ins.pos);
        else if (open.includes(ins.pos)) open.length = open.lastIndexOf(ins.pos);
      }
    }
    for (const b of fn.module.isUsual ? fn.blocks : []) if (b.ins.some(counts)) b.ins = b.ins.filter(ins => !counts(ins) || kept.has(ins.pos));
  }
}

function wakes(p: Program, reach: Reach): boolean {
  const all = p.types.guesses!.literal, before = all.size;
  for (const fn of reach.fns) for (const b of fn.blocks) for (const ins of b.ins) if (ins.op === Op.CallValue) for (const t of reach.targets(ins)) if (p.idle.has(t)) all.add(p.idle.get(t)!);
  return all.size > before;
}

function doubts(p: Program, diags: Diag[], isSure: boolean): boolean {
  if (p.guest !== null || p.main?.isUsual !== true || !(isSure || p.hints!.mayDoubt())) return false;
  for (const d of diags) {
    const misfit = p.misfits.get(d);
    if (misfit !== undefined) p.hints!.doubt(misfit[0], 0, misfit[1]);
    else if (!isSure && ["type", "copy", "member", "unsupported"].includes(d.code)) p.hints!.doubt(d.module, d.pos, null);
  }
  return p.hints!.hasNews();
}

/** What did not hold in the round before may have been needed in this one. */
function dropsStale(p: Program, guesses: Guesses): boolean {
  const isTold = p.diags.some(d => d.code === "stale-check"), mayBe = p.isUntyped || p.diags.some(d => d.code !== "zero" && d.code !== "fraction");
  const paths = [...guesses.stale.keys()].filter(path => (p.modules.get(path)?.isOwn === true && p.guest === null ? isTold : mayBe));
  for (const path of paths) guesses.stale.delete(path);
  guesses.keepsStale &&= paths.length === 0;
  return paths.length > 0;
}

/** Once it has failed */
function outcome(p: Program): int {
  const guesses = p.types.guesses, diags = p.diags;
  if (p.left?.hasNews() === true) {
    if (guesses !== null) (guesses.hasGoneFar ||= guesses.stage === Stage.Plain), (guesses.stage = Stage.Look);
    return LESS;
  }
  if (p.lacksExport) return diags.filter(d => d.code === "module").forEach(show), 1;
  if (p.isEntangled()) return diags.slice(0, 1).forEach(show), 1;
  if (guesses !== null && dropsStale(p, guesses)) return AGAIN;
  const isAgainstItself = (d: Diag): boolean => [" is not assignable to ", " meets "].some(words => d.message.includes(words) && d.message.split(words)[1].startsWith(d.message.split(words)[0]));
  if (p.types.hasMostly && (diags.some(d => d.code === "verify" || isAgainstItself(d)) || ++guesses!.failedWithMostly > 3)) {
    if (getenv("DOUGH_GUESSES") !== undefined) for (const d of diags) show(d);
    return (guesses!.isMostlyRefused = true), AGAIN;
  }
  if (guesses?.stage === Stage.Plain && guesses!.isBold && getenv("DOUGH_GUESSES") !== undefined) for (const d of diags) show(d);
  if (guesses?.stage === Stage.Plain && guesses!.isBold && !p.isUntyped) return TIMID;
  const brief = (d: Diag): string => linesOf(d)[0].slice(Math.max(linesOf(d)[0].lastIndexOf("/node_modules/") + 14, 14) - 14);
  if (guesses?.stage === Stage.Plain && p.lessons === null && p.givesUp(diags, brief, true)) return (guesses!.stage = Stage.Look), AGAIN;
  if (guesses === null || guesses.stage === Stage.Plain) return 1;
  diags.push(...new Set<Diag>(p.besides.splice(0).filter(d => !diags.includes(d))));
  if (getenv("DOUGH_GUESSES") !== undefined) for (const d of diags) show(d);
  if (getenv("DOUGH_GUESSES") === "2") console.error("wider", [...guesses.wider].map(([from, to]) => from + " > " + to.text()).join("; "), "| bearers", [...guesses.bearers.keys()].join("; "), "| shared", [...guesses.shared].join("; "));
  if (getenv("DOUGH_GUESSES") === "2" && p.isMixed) console.error("loose", [...guesses.loose].map(key => key.slice(key.lastIndexOf(":"))).join(), "| opened", [...guesses.opened].join("; "), "| vague", [...guesses.vague].join("; "));
  const missed = p.guest !== null ? [] : [...guesses.dropped].filter(([, why]) => diags.some(d => d.code === "unsupported" && d.message === why)).map(([key]) => key);
  for (const key of missed) guesses.dropped.delete(key), guesses.needed.add(key);
  if (missed.length > 0) return (guesses.stage = Stage.Look), AGAIN;
  if (leaves(p, diags.filter(d => p.subset.has(d))) || (p.left !== null && ++p.left.rounds % PATIENCE === 0 && leavesAll(p))) return outcome(p);
  const beyond = p.isUntyped || p.guest !== null || p.droppable.size > 0 ? undefined : diags.find(d => d.module.isUsual && BEYOND_TYPES.some(start => d.message.startsWith(start)));
  if (beyond !== undefined) return (guesses.isFarFromTypes = true), show(beyond), 1;
  const closed = p.opensClasses || p.guest !== null || p.droppable.size > 0 ? undefined : diags.find(d => d.module.isUsual && (d.arm || (d.fn?.arm ?? "")) === "" && BEYOND_CLASSES.some(start => d.message.startsWith(start)));
  if (closed !== undefined) return (p.needsOpening = p.needsNothingLess = true), show(closed), 1;
  if (p.opensWhatIsAt(diags.filter(d => d.module.isUsual && BEYOND_CLASSES.some(start => d.message.startsWith(start))))) return (guesses.stage = Stage.Look), AGAIN;
  const isEndless = p.isUntyped && diags.some(d => d.message.startsWith("This asks for more and more") && p.isErasedAt(d.module, d.pos));
  if (isEndless && p.isMixed) return (guesses.holdsAll = true), 1;
  if (isEndless && !guesses.holdsAll) return (guesses.holdsAll = true), p.hints!.beginAgain(), (guesses.stage = Stage.Look), AGAIN;
  for (const d of diags) p.doubt(d.fn);
  p.leaveOutArguments();
  if (p.isMixed) guesses.keepsStandIns ||= p.comparesStandIns();
  const isTaught = guesses.hasNewBearers, literal = guesses.literal.size;
  let isWiser = isTaught || p.hints!.hasNews();
  const mayWaive = p.lessons?.hasMissed === true;
  if (mayWaive && guesses.waive(!isWiser && diags.some(d => d.message.startsWith(HAS_BEEN)))) isWiser = true;
  const isWatched = p.order.some(m => m.seen !== null);
  const earlier = new Set<string>(guesses.said.splice(0)), isDue = (d: Diag): boolean => !isWiser || (isOfUnknown(d) && !isTaught && !d.isAsked) || earlier.has(linesOf(d)[0]) || d.message.endsWith("needs a type");
  guesses.said = diags.map(d => linesOf(d)[0]);
  guesses.hear(guesses.said);
  if ((!isWiser || isWatched) && guesses.stage === Stage.Look && (!p.isUntyped || p.isMixed)) {
    seeWhatIsKept(p);
    if (p.isMixed && diags.some(d => p.subset.has(d)) && p.loosen([...p.subset], false)) isWiser = true;
    if (p.isMixed && p.loosen(diags.filter(d => UNTOLD.includes(d.code) && earlier.has(linesOf(d)[0]) && (d.code === "tdz" || guesses.saidBefore.includes(linesOf(d)[0]))), false)) isWiser = true;
    const untold = diags.filter(d => UNTOLD.includes(d.code) && !(mayWaive && d.message.startsWith(HAS_BEEN)) && !p.isErasedAt(d.module, d.pos) && !(p.isMixed && (p.subset.has(d) || p.isLoosened(d))) && isDue(d) && ((isWatched && guesses.vague.size > 0 && isAbsurd(d)) || !askAbout(p, d)));
    const isLeft = (d: Diag): boolean => earlier.has(linesOf(d)[0]) && diags.every(other => untold.includes(other) || linesOf(other)[0] !== linesOf(d)[0]);
    if (p.isMixed && p.loosen(untold.filter(isLeft), false)) isWiser = true;
    const absurd = isWatched && !p.isUntyped && !isTaught && !diags.some(d => d.code === "erased") ? untold.filter(d => isAbsurd(d) && !(guesses.isBehind && d.message.startsWith("number is")) && !makesPrecise(p, [d])) : null;
    if (absurd !== null && !isWiser) makesPrecise(p, untold.filter(d => d.code === "member"));
    for (const d of isWatched && !isTaught ? diags : []) if (d.code === "type" && earlier.has(linesOf(d)[0]) && !isOfUnknown(d)) p.widenTexts(d);
    for (const d of isWatched && p.guest === null ? diags : []) if (d.code === "type" && earlier.has(linesOf(d)[0]) && (!isTaught || guesses.saidBefore.includes(linesOf(d)[0]))) p.eraseWhatClashes(d);
    isWiser = p.hints!.hasNews() || isWiser || guesses.hasNewBearers;
    if (absurd !== null && (p.cutArms(absurd, "") || guesses.literal.size > literal)) isWiser = true;
  }
  guesses.saidBefore = [...earlier];
  if (p.isMixed && !guesses.keepsResults && diags.some(d => d.code === "void")) isWiser = guesses.keepsResults = true;
  if (isWiser && p.guest === null && p.main?.isOrdinary === true) p.shareWhatIsSure(!p.isUntyped && (!isTaught || diags.some(d => d.code === "copy" && earlier.has(linesOf(d)[0]))) && !p.order.some(m => p.hints!.knowsMore(m, (type, found) => agrees(p, m, type, found, null))));
  if (p.isMixed && p.loosen(diags.filter(d => d.code === "erased" && d.pos > 0), !isWiser)) isWiser = true;
  if (p.isMixed && p.guest === null && strikesCalls(p, diags.filter(d => d.code === "nullish" && earlier.has(linesOf(d)[0])))) isWiser = true;
  if (isWiser) return (guesses.hasNewBearers = false), (guesses.stage = Stage.Look), AGAIN;
  if (guesses.halved.size > 0 && diags.some(d => d.message.startsWith(HAS_BEEN)) && guesses.waive(true)) return (guesses.stage = Stage.Look), AGAIN;
  if (p.opensWhatIsNamed(diags.filter(d => d.code === "erased"))) return (guesses.stage = Stage.Look), AGAIN;
  if (diags.some(d => d.code === "erased" && !p.isOfLoose(d))) return diags.filter(d => d.code === "erased").forEach(show), 1;
  if (p.refuseLoans(diags.flatMap(d => d.fn?.lentFrom() ?? []))) return (guesses.stage = Stage.Look), AGAIN;
  const hopeless = diags.filter(d => d.code === "closed" || (guesses.stage === Stage.Look && (!d.mayPass || p.blamed.length === 0) && d.code !== "fraction"));
  if (leaves(p, hopeless)) return outcome(p);
  if (guesses.stage === Stage.Look && p.main?.isOrdinary === true) guesses.complaints = [...new Set<string>(diags.map(d => linesOf(d).join("\n")))];
  const around = diags.flatMap(d => d.fn?.vars.map(v => v.type) ?? []), isOpen = p.blamed.length > 0 && [...p.modules.values()].some(m => m.isOrdinary);
  if (isOpen && p.freeze()) return (guesses.stage = Stage.Look), AGAIN;
  if (isOpen && p.guest === null && p.blamed.flatMap(t => p.outlinesIn(t)).every(each => guesses.shared.has(each)) && makesPrecise(p, diags.filter(d => d.code === "copy"))) return (guesses.stage = Stage.Look), AGAIN;
  if (isOpen && guesses.share(p.blamed.flatMap(t => p.outlinesIn(t)), around.flatMap(t => p.outlinesIn(t)))) return (guesses.stage = Stage.Look), AGAIN;
  if (p.thawAll()) return (guesses.hasNewBearers = false), (guesses.stage = Stage.Look), AGAIN;
  if (guesses.stage === Stage.Look && p.guest === null && p.widenNarrowed()) return AGAIN;
  if (makesPrecise(p, diags)) return (guesses.stage = Stage.Look), AGAIN;
  if (guesses.stage === Stage.Look && !guesses.isBehind && !p.isUntyped && (p.mixAllLists() || p.cutArms(diags, "-") || doubts(p, diags, true) || p.giveUpTypes(diags) || doubts(p, diags, false) || p.cutArms(diags, "+"))) return (guesses.hasNewBearers = false), AGAIN;
  if (guesses.stage === Stage.Look && !guesses.isBehind && !p.isUntyped && isWatched) return (p.hints!.asksAll = true), AGAIN;
  if (p.isMixed && !guesses.keepsResults && diags.some(d => d.code === "void")) return (guesses.keepsResults = true), (guesses.stage = Stage.Look), AGAIN;
  if (p.isMixed && !guesses.isBehind && diags.some(d => d.code !== "zero" && d.code !== "fraction") && (p.mixAllLists() || doubts(p, diags, true) || p.giveUpTypes(diags) || p.loosen(diags))) return (guesses.hasNewBearers = false), (guesses.stage = Stage.Look), AGAIN;
  if (p.isUntyped && p.guest === null && guesses.stage === Stage.Look && strikesCalls(p, diags)) return AGAIN;
  for (const [key, why] of p.droppable) guesses.dropped.set(key, why);
  if (p.droppable.size > 0) return (guesses.stage = Stage.Look), AGAIN;
  if (guesses.stage === Stage.Look && !guesses.isBehind && leaves(p, diags.filter(d => d.code !== "fraction"))) return outcome(p);
  if (p.opensWhatIsNamed(diags.filter(d => d.code !== "zero" && d.code !== "fraction"))) return (guesses.stage = Stage.Look), AGAIN;
  if (p.mixesOpen && diags.some(d => d.code !== "zero" && d.code !== "fraction" && !p.isOfLoose(d))) return 1;
  if (p.givesUp(diags.filter(d => p.subset.has(d) || ["unsupported", "name", "module", "trusted", "erased"].includes(d.code) || (guesses.holdsAll && d.code !== "zero" && d.code !== "fraction")), brief, false)) return (guesses.stage = Stage.Look), AGAIN;
  if (p.opensClasses && !guesses.holdsAll && diags.some(d => d.code !== "zero" && d.code !== "fraction")) return (guesses.holdsAll = true), p.hints!.beginAgain(), (guesses.stage = Stage.Look), AGAIN;
  if (guesses.stage === Stage.Use && guesses.isHasty && p.isUntyped && !p.isMixed && diags.some(d => d.code !== "zero" && d.code !== "fraction")) return (guesses.isHasty = false), (guesses.stage = Stage.Look), AGAIN;
  const isSign = (d: Diag): boolean => d.code === "zero";
  if (p.isMixed && p.loosen(diags.filter(d => isSign(d) && earlier.has(linesOf(d)[0])), false)) return (guesses.stage = Stage.Look), AGAIN;
  guesses.retreat(diags.filter(isSign).map(d => keyOf(d.module.path, d.pos, 0)), diags.filter(d => !isSign(d) && d.fn !== null).map(d => keyOf(d.fn!.module.path, d.fn!.pos, 0)));
  if (guesses.isOver && guesses.hasOpenPlaces && !p.isUntyped) return diags.forEach(show), 1;
  return guesses.isOver && leaves(p, diags) ? outcome(p) : AGAIN;
}


function callsAt(n: Node, pos: int): boolean {
  return ((n.kind === K.Call || n.kind === K.New) && [n, n.a!, ...n.list].some(part => part.pos === pos)) || partsOf(n).some(part => callsAt(part, pos));
}

function strikesCalls(p: Program, diags: Diag[]): boolean {
  const { struck } = p.types.guesses!, now = new Set<string>();
  for (const d of diags.filter(it => ["type", "member", "arity", "call"].includes(it.code) || (it.module.isLib && ["nullish", "infer", "dynamic", "assign"].includes(it.code)))) {
    let m = d.module, pos: int = d.pos;
    for (let f = d.fn; m.isLib && f !== null && f.from !== null; f = f.from) (m = f.from.module), (pos = f.fromPos);
    const key = keyOf(m.path, pos, 0);
    if (!m.isLib && pos > 0 && p.isErasedAt(m, pos) && (struck.get(key) ?? 0) < 2 && callsAt(m.ast, pos)) now.add(key);
  }
  for (const key of now) struck.set(key, (struck.get(key) ?? 0) + 1);
  return now.size > 0;
}

function leaves(p: Program, diags: Diag[]): boolean {
  const follows = (d: Diag): boolean => d.code === "tdz" && p.diags.some(other => other.code !== "tdz" && other.module === d.module && other.pos < d.pos);
  if (p.left !== null && getenv("DOUGH_GUESSES") !== undefined) for (const d of diags) console.error("hopeless: " + linesOf(d)[0]);
  return p.left?.take(p, diags.filter(d => !follows(d)), d => linesOf(d)[0]) === true;
}

function leavesAll(p: Program): boolean {
  return p.diags.length > 0 && p.left?.takeAll(p, d => linesOf(d)[0]) === true;
}

/** One after the other, as what is struck again goes further */
function isTaught(p: Program, lessons: Diag[]): boolean {
  for (const d of lessons) {
    if (p.left === null) show(d);
    else if (d.module.isUsual) leaves(p, [d]);
    else p.diags.push(d);
  }
  leavesAll(p);
  return lessons.length > 0;
}

function failed(p: Program): boolean {
  const seen = new Set<string>(), guesses = p.types.guesses;
  if (guesses !== null && guesses.stage !== Stage.Plain) return p.diags.length > 0;
  if (leaves(p, p.diags) || leavesAll(p)) return true;
  if (guesses?.isBold === true && !p.isUntyped) return p.diags.length > 0;
  if (guesses?.isUnseen === true && guesses!.complaints.length > 0 && p.diags.length > 0) {
    for (const text of guesses!.complaints) say(text);
    return true;
  }
  const isMoot = (d: Diag): boolean => d.code === "fraction" && guesses?.isUnseen === true && p.diags.some(other => other.code !== "fraction");
  for (const d of p.diags.filter(each => !isMoot(each))) {
    const key = d.module.path + d.pos;
    if (!seen.has(key)) show(d);
    seen.add(key);
  }
  return p.diags.length > 0;
}

/** May add functions once the program has been checked. */
export type Extension = (p: Program, reach: Reach, facts: Facts, workers: Workers) => void;

/** Fills in a function that has its parameters already. */
export class Job {
  constructor(
    readonly fn: Fn,
    readonly size: number,
    readonly run: () => void,
    /** The busiest code is laid out together, and what is below 0 at the end. */
    readonly heat: number = 0,
  ) {}
}

export class Workers {
  count = 1;
  /** The one that this process is. */
  me = 0;
  out = "";
  /** A process has broken down at the job that is about to run. */
  isWarned = false;

  /** It may have waited elsewhere. */
  begin(): void {}

  /** Into how many shares. */
  divide(jobs: Job[]): int {
    return 1;
  }

  /** What `report` says when each has done its share. */
  run(jobs: Job[], report: () => string, isRare: boolean = false): string[] {
    for (const job of jobs) job.run();
    return [report()];
  }

  /** Before a copy of the process is made which goes on alone. */
  prepare(): void {}

  typeOfSlot(fn: Fn): string {
    return "";
  }

  /** What is written from now on is loaded after something that has been written with the stages as they are. */
  takeStagesAsKnown(): void {}

  /** By that copy: what it has filled in, with the tables, as one file, from after the beginning that all have if it is only to be the `rest`. */
  writeAll(out: string, fns: Fn[], isRest: boolean): boolean {
    return false;
  }

  /** It has not written functions that the next file would take to be there. */
  canGoOn = true;
}

/** Each writes a file of its own. */
function lanes(): int {
  return Number(getenv("JOBS") ?? Math.min(processors(), 16)) | 0;
}

/** What a job takes does not show. Who is done draws the next lot from a file, in which all have the same place. */
const LOTS = 200;

class Adders extends Workers {
  constructor(
    private readonly p: Program,
    private readonly reach: Reach,
    private readonly facts: Facts,
    private readonly emitter: Emitter,
    private readonly lends: Lends,
    private readonly host: string,
    out: string,
  ) {
    super();
    this.out = out;
  }

  begin(): void {
    this.count = lanes();
  }

  /** How many files there are. */
  written = 0;
  private isRare = false;

  write(roots: Fn[], piece: int, isLast: boolean): boolean {
    lap("between");
    const added = this.reach.addition(roots, this.emitter.pure);
    this.canGoOn &&= added?.every(fn => fn.slot !== 0 || fn.anyLike !== null || roots.includes(fn)) === true;
    lap("reach");
    this.facts.proveTheRest(added ?? []);
    if (getenv("DOUGH_RESTORED") !== undefined) for (const d of this.facts.restored.splice(0)) show(d);
    for (const fn of added ?? []) checkImmediates(this.p, fn);
    new Owners(this.p, this.facts, false).run(added ?? []);
    if (failed(this.p)) return false;
    lap("rest");
    for (const fn of added ?? []) if (!fn.resumable) keepingTests(this.p, fn, () => split(this.p.types, fn));
    lap("split");
    new Verifier(this.p, this.reach).run(added?.filter(fn => !fn.isElsewhere) ?? []);
    lap("verify");
    new Escapes(this.p, this.reach).run(added ?? []);
    this.lends.run(added ?? []);
    lap("escapes");
    if (failed(this.p)) return false;
    const text = added === null ? null : this.emitter.addition(added, piece, isLast ? this.host : "");
    if (text === null) console.error("This cannot be added to the program as it is.");
    else writeFileSync(this.out + "." + piece + ".c", (this.isRare && !isLast ? "//@rare\n" : "") + (this.isRest ? "" : this.emitter.beginningOf(piece)) + text);
    lap("emit");
    return text !== null;
  }

  prepare(): void {
    this.emitter.addKinds();
  }

  takeStagesAsKnown(): void {
    this.emitter.described = this.p.stages?.identity() ?? 0;
  }

  private isRest = false;

  writeAll(out: string, fns: Fn[], isRest: boolean): boolean {
    this.out = out;
    this.isRest = isRest;
    return this.write([...fns, ...this.p.instead!.values()], 0, true);
  }

  typeOfSlot(fn: Fn): string {
    return this.emitter.typeOfSlot(fn);
  }

  private readonly placed: Job[] = [];

  /** A process that ends soon has little to collect. */
  divide(jobs: Job[]): int {
    return this.count * Math.max(1, Math.round(jobs.reduce<number>((sum, job) => sum + job.size, 0) / this.count / Number(getenv("DOUGH_EACH") ?? 20000)) | 0);
  }

  run(jobs: Job[], report: () => string, isRare: boolean = false): string[] {
    this.prepare();
    this.emitter.beforePieces();
    const shares = this.divide(jobs), whole = jobs.reduce<number>((sum, job) => sum + job.size, 0), lots: Gc<Job[]>[] = [[]];
    let size: number = 0;
    for (const job of jobs.slice().sort((a, b) => b.size - a.size)) {
      if (size >= whole / LOTS) lots.push([]), (size = 0);
      lots[lots.length - 1].push(job);
      size += job.size;
      job.fn.isEntry = job.fn.isElsewhere = true;
    }
    const first = this.written;
    for (const job of jobs.filter(each => each.heat !== 0).sort((a, b) => b.heat - a.heat)) this.placed.push(job);
    const namesOf = (some: Job[]): string => some.map(job => this.emitter.fnName(job.fn)).join("\n");
    writeFileSync(this.out + ".order", namesOf(this.placed));
    writeFileSync(this.out + ".last", namesOf(this.placed.filter(job => job.heat < 0)));
    this.isRare = isRare;
    this.written += shares;
    const fatal = new Set<int>();
    const share = (i: int, left: i32, busy: i32): void => {
      const note = (id: i32): void => void writeSync(busy, new Uint8Array([id & 255, (id >> 8) & 255, (id >> 16) & 255]), 0, 3, i * 3);
      this.me = i;
      resetLaps();
      const mine: Job[] = [], next = new Uint8Array(1), most = i < shares - this.count ? whole / shares : Infinity;
      for (let taken: number = 0; taken < most && readSync(left, next, 0, 1, null) === 1; ) {
        for (const job of lots[next[0]]) {
          job.fn.isElsewhere = false;
          this.isWarned = fatal.has(job.fn.id);
          note(job.fn.id);
          job.run();
          mine.push(job);
          taken += job.size;
        }
      }
      note(0);
      writeFileSync(this.out + "." + i + ".report", report());
      if (!this.write(mine.map(job => job.fn), first + i, false)) process.exit(1);
      tellLaps();
    };
    for (let areMade = false; !areMade; ) {
      writeFileSync(this.out + ".lots.report", new Uint8Array(lots.map((_, i) => i)));
      writeFileSync(this.out + ".busy.report", new Uint8Array(shares * 3));
      const left = openSync(this.out + ".lots.report", 0), busy = openSync(this.out + ".busy.report", 1), known = fatal.size;
      areMade = inTurns(shares, lanes, i => share(i, left, busy));
      closeSync(left);
      closeSync(busy);
      const ids = readFileSync(this.out + ".busy.report");
      for (let i = 0; i + 2 < ids.length; i += 3) fatal.add(ids[i] | (ids[i + 1] << 8) | (ids[i + 2] << 16));
      fatal.delete(0);
      if (!areMade && (fatal.size === known || known >= 8)) throw new Error("A part of the addition could not be made");
    }
    return Array.from({ length: shares }, (_, i) => readFileSync(this.out + "." + i + ".report", "utf8"));
  }
}
/** Sees the functions while they have all their checks. */
export type Preview = (reach: Reach, inliner: Inliner, late: Late) => void;

export const enum Product {
  Whole,
  /** A program that can load additions while it runs. */
  Host,
  /** What the extension adds to the host. */
  Addition,
  /** The Dough modules of a program that the host runs. */
  Guest,
}

/** Of an addition. By then nothing holds on to what only the way there has needed. */
class Rest {
  constructor(
    private readonly sh: Shared,
    private readonly facts: Facts,
    private readonly written: Reach,
    private readonly inliner: Inliner,
    private readonly lends: Lends,
    private readonly emitter: Emitter,
    private readonly runtime: string,
    private readonly opened: Gc<Set<Fn>> | null,
    private readonly asked: Gc<Fn[]>,
    readonly finish: () => int,
  ) {}

  private forget(order: Order, opened: Set<Fn>): void {
    const p = this.facts.p, reaches = [this.facts.reach, this.written, this.inliner.reach];
    const isRead = new Set<Module>([...p.modules.values()].filter(m => m.isLib || order.reads(m)));
    order.learn(p, this.facts.reach);
    for (const fn of p.fns.left) if (!opened.has(fn)) forget(fn);
    const named = new Set<Module>(isRead);
    for (const m of named) for (const other of [...m.deps, ...m.stars]) named.add(other);
    const known = new Known(this.facts, this.emitter.l);
    const asked = new Set<Fn>(this.asked.splice(0));
    known.find(opened, reaches, [...[...asked].filter(fn => !fn.module.isLib), ...p.tracers, ...p.forLetters], p.fns.left.filter(fn => isRead.has(fn.module) && (asked.has(fn) || isPlain(fn))), named);
    for (const fn of opened) if (order.onlyNames(fn)) forget(fn);
    if (order.hostOut !== "") writeFileSync(order.hostOut.slice(0, -2) + ".offers", "{[!f]*;f[!0-9]*;\n" + [...known.fns].map(fn => this.emitter.fnName(fn).split("_")[0] + "_*;\n").join("") + "};\n");
    const needed = [...known.named].filter(fn => this.emitter.forTools.has(fn));
    if (needed.length > 0) console.error("The tools cannot be cut off: an addition can call " + needed.map(fn => fn.name).join(", "));
    if (needed.length > 0 && order.hostOut !== "") writeFileSync(order.hostOut.slice(0, -2) + ".tools", "");
    for (const m of isRead) if (order.onlyCalls(m)) forgetLongBodies(m);
    forgetText(p, this.sh, isRead, named, opened);
    p.stored = order.stored = "";
    this.emitter.forgetAllBut(known);
    this.emitter.l.forgetAllBut(known.types, known.classes, known.distant);
    const keys = known.keys();
    for (let i = 0; i < p.keyNames.length; i++) if (!keys.has(i)) p.keyNames[i] = "";
    this.facts.forgetAllBut(known.fns, known.types, keys);
    this.lends.forgetAllBut(known);
    for (const each of reaches) each.forgetAllBut(known.fns, known.slots, known.called, c => known.classes.has(c) || known.distant.has(c));
    this.inliner.forget();
    order.forgetAllBut(known);
    forgetFunctions(p, known);
    forgetTypes(p, this.sh, known, named);
    if (getenv("DOUGH_PRUNE") !== undefined) console.error(opened.size, "opened,", known.fns.size, "functions,", known.types.size, "types,", known.classes.size, "+", known.distant.size, "classes,", known.globals.size, "globals,", named.size, "modules");
  }

  /** What all additions begin with. */
  begin(order: Order): string {
    "use noinline";
    if (this.opened !== null) this.forget(order, this.opened);
    this.emitter.prepareAdditions(this.runtime);
    this.written.takeStock();
    order.rehearse(this.facts.p, this.facts.reach, this.facts);
    return this.emitter.beginningOf(0);
  }
}

export class Order {
  rest: Rest | null = null;
  /** For a guest: what the host has written about itself, where its numbers begin, and the modules. */
  host = "";
  from: int[] = [];
  modules: string[] = [];
  /** For an addition: where the host goes, if it is new. */
  hostOut = "";
  /** What stands for stored.txt */
  stored = "";
  /** How little of the types it begins with */
  erasure: string = getenv("DOUGH_UNTYPED") ?? "";

  constructor(
    public out: string,
    readonly product: Product,
  ) {}

  /** After that, all that additions may open says so. */
  markWhatOpens: (p: Program) => void = () => {};

  looksInto: (fn: Fn) => boolean = () => false;

  /** What a preview has made of functions. */
  readonly copies: Fn[] = [];

  /** Whether additions may have functions of the module lowered again. */
  reads: (m: Module) => boolean = () => false;

  /** Whether they have no use for more of it than what is small. */
  onlyCalls: (m: Module) => boolean = () => false;

  /** Whether all that counts of its body is what it mentions. */
  onlyNames: (fn: Fn) => boolean = () => false;

  /** Before these are forgotten */
  learn: (p: Program, reach: Reach) => void = () => {};

  forgetAllBut: (known: Known) => void = () => {};

  /** For what all additions need. */
  rehearse(p: Program, reach: Reach, facts: Facts): void {}

  /** All is ready for an addition, which `finish` makes. */
  fulfil(beginning: string, finish: () => int): int {
    collectGarbage();
    return finish();
  }
}

function forget(fn: Fn): void {
  fn.blocks = [];
  fn.vars = fn.params.slice();
}

/** And what these call. */
function forgetAllBut(p: Program, roots: Fn[]): void {
  const needed = new Set<Fn>(roots);
  for (const fn of needed) for (const b of fn.blocks) for (const ins of b.ins) if (ins.fn !== null) needed.add(ins.fn);
  for (const fn of p.fns.left) if (fn.checked && !needed.has(fn)) forget(fn);
}

/** By additions. All else that the host has they only call. */
function isLookedInto(fn: Fn): boolean {
  return fn.inline || fn.isCtor || fn.directives.length > 0 || fn.module.isLib;
}

/** What a whole program needs of the library. */
class Support {
  readonly finish: Fn;
  readonly uncaught: Fn;
  readonly sameText: Fn;
  readonly policy: Fn[];
  readonly called: Fn[];

  constructor(p: Program, sh: Shared) {
    this.finish = libraryEntry(p, sh, "$finish");
    this.uncaught = libraryEntry(p, sh, "$uncaught");
    this.sameText = libraryEntry(p, sh, "$sameAsLiteral");
    this.sameText.isEntry = false;
    const policy = "$refill $refillAlone $got $about $heard $meanwhileAlone $expect $before $seen $forking $enlisted $adopt $joined $retire $vacated $allotted $inUse $assist $depart $arrive $arrived $paint $paintAround $visit $showing $shownAll $hideAll $mark $markInside $onStack $weak $pairs $stack $moved $unused $freed";
    this.policy = policy.split(" ").map(name => libraryEntry(p, sh, name));
    this.called = ["$flat", "$lost", ...(p.isolates.length > 0 ? ["$awaitIsolates", "$ended"] : [])].map(name => libraryEntry(p, sh, name));
    p.tracers.push(...this.policy.slice(-9));
    p.forLetters.push(...this.called.slice(0, 2));
  }

  all(): Fn[] {
    return [this.finish, this.uncaught, this.sameText, ...this.policy, ...this.called];
  }
}

function inBun(runtime: string, more: string): string {
  const [types, program, at] = [more.indexOf("//@types"), more.indexOf("//@program"), runtime.indexOf("//@program")];
  return more.slice(0, types) + runtime.slice(0, at) + more.slice(types + 8, program) + runtime.slice(at) + more.slice(program + 10);
}

/** From here on only the host has these. */
function leaveToHost(p: Program): void {
  for (const fn of p.fns.left) {
    if (!isHosted(fn)) continue;
    fn.cName = "host_" + fn.directives[0].slice(11);
    fn.isCalm = !fn.throws;
    fn.isElsewhere = fn.isEntry = true;
    fn.blocks.length = 0;
  }
}

/** False if functions have been lowered again. What it finds out is large, and a frame that lasts would keep it. */
const isPlain = (fn: Fn): boolean => !fn.name.includes("<") && fn.takes.length === 0 && fn.anchor === null;

function settleEffects(p: Program, reach: Reach, threads: Fn[][], groups: Fn[][]): boolean {
  "use noinline";
  breathe(1 / 2);
  const racing = startsThreads(reach) ? new Racing(p, reach, []).findSolos() : [];
  const effects = new Effects(p, reach);
  p.types.isMusing = true;
  effects.run();
  p.types.isMusing = false;
  phase("effects, " + effects.again.size + " to do again" + (effects.again.size > 3 ? "" : [...effects.again].map(fn => " " + fn.name).join("")));
  if (effects.again.size === 0) {
    for (const g of effects.groups) groups.push(g.slice());
    new Inits(effects).run(threads);
    const hasRoom = (t: Type): boolean => t.room > 0 || (t.kind === TK.Struct ? t.cls!.fields.map(f => f.type) : t.members.slice()).some(hasRoom);
    const changed = new Set<int>(), filled = new Set<int>();
    for (const fn of racing) effects.eachChanged(fn, (key, isElement) => void (isElement ? filled : changed).add(key));
    for (const g of p.globals) g.isChanged = (changed.has(g.index) || (hasRoom(g.type) && filled.has(g.index))) && !g.isRaced && !g.isCache;
    if (startsThreads(reach)) refuseLentGlobals(p, reach, effects);
    if (p.guest !== null) for (const fn of reach.fns) for (const b of fn.blocks) for (const ins of b.ins) ins.isPlaced = true;
    p.guest?.answer(reach, effects);
    return true;
  }
  p.diags.length = 0;
  const done = new Set<Fn>();
  for (const fn of effects.again) lowerAgain(p, fn, f => reach.callers.get(f)!.slice(), done);
  drain(p);
  return false;
}

function move(p: Program, reach: Reach, facts: Facts, parts: Parts, marked: Fn[], groups: Fn[][], forms: Fn): void {
  "use noinline";
  const memory = new Memory(facts), shortcuts = new Shortcuts(p), fusion = new Fusion(facts, memory), repeats = new Repeats(facts, memory), postfix = new Postfix(memory);
  const shadows = new Shadows(facts, memory), sums = new Sums(p), unswitch = new Unswitch(p), unmade = new Unmade(p), bottoms = new Bottoms(p, groups);
  const total = new Set<Fn>(marked.filter(fn => fn.directives.includes("use total")));
  for (const fn of total) for (const t of reach.callees.get(fn)!) total.add(t);
  if (p.types.hasMostly) for (const fn of reach.fns) keepInVariables(p, fn);
  for (const fn of reach.fns) echoed(fn, facts, "unmade", () => unmade.run(fn));
  if (p.usual !== null) for (const fn of reach.fns) echoed(fn, facts, "doubles", () => (keepAsDoubles(p, fn), keepOrZero(p, fn)));
  const detours = p.usual === null || getenv("DOUGH_DETOURS") === "0" ? null : new Detours(p);
  if (detours !== null) for (const fn of reach.fns) echoed(fn, facts, "detours", () => detours.run(fn));
  for (const fn of reach.fns) {
    echoed(fn, facts, "parts", () => parts.run(fn));
    echoed(fn, facts, "shortcuts", () => shortcuts.run(fn));
    if (p.usual !== null) echoed(fn, facts, "integers", () => (keepAsIntegers(p, fn), lookBehindDoubles(p, fn)));
    bottoms.note(fn);
  }
  for (const fn of reach.fns) echoed(fn, facts, "bottoms", () => bottoms.run(fn));
  for (const fn of reach.fns) {
    echoed(fn, facts, "fusion", () => fusion.run(fn));
    echoed(fn, facts, "unswitch", () => unswitch.run(fn));
    echoed(fn, facts, "repeats", () => repeats.run(fn));
    echoed(fn, facts, "postfix", () => postfix.run(fn));
  }
  const inTasks = new Set<Fn>(marked.filter(fn => fn.directives.includes("use parallel") || fn.directives.includes("use beside")));
  for (const fn of inTasks) if (!fn.directives.some(d => d === "use alone" || d === "use attempt")) for (const t of reach.callees.get(fn)!) inTasks.add(t);
  const tried = new Set<Fn>([...inTasks].filter(fn => fn.directives.includes("use attempt"))), alone = new Alone(p, reach);
  for (const fn of tried) if (!fn.directives.includes("use alone")) for (const ins of alone.before(fn, false)) for (const t of reach.targets(ins)) tried.add(t);
  const twins = p.types.guesses === null || getenv("DOUGH_TWINS") === "0" ? null : new Twins(p);
  const neighbours = new Neighbours(p), vectors = new Vectors(p, forms);
  for (const fn of reach.fns) echoed(fn, facts, "shadows", () => shadows.run(fn, !inTasks.has(fn) && !tried.has(fn)));
  for (const fn of reach.fns) if (twins !== null && !total.has(fn)) echoed(fn, facts, "twins", () => twins.run(fn));
  const mostly = p.types.hasMostly ? new Mostly(p, reach) : null;
  for (const fn of reach.fns) {
    mostly?.run(fn);
    if (total.has(fn)) continue;
    echoed(fn, facts, "sums", () => sums.run(fn));
    echoed(fn, facts, "tallies", () => tallyWithoutJumps(p, fn));
    if (!facts.paranoid) echoed(fn, facts, "vectors", () => vectors.run(fn));
    echoed(fn, facts, "neighbours", () => neighbours.run(fn));
  }
}

function runtimeIn(root: string): string {
  const whole = readFileSync(root + "/nucleus/runtime.c", "utf8");
  const types = whole.indexOf("//@types"), program = whole.indexOf("//@program");
  return (getenv("DOUGH_MARK") === undefined ? "" : "#define SHOWS_SECRETS\n") + whole.slice(0, types) + readFileSync(root + "/nucleus/simd.h", "utf8") + readFileSync(root + "/nucleus/arm64.h", "utf8") + whole.slice(types, program) + readFileSync(root + "/nucleus/threads.h", "utf8") + whole.slice(program);
}

function compile(p: Program, root: string, entry: string, order: Order, preview: Preview, extend: Extension, guesses: Guesses): int {
  "use noinline";
  last = performance.now();
  p.stored = order.stored;
  const sh = new Shared();
  sh.names = new Names(p.shelf.names);
  const runtime = (p.shelf.runtime ||= runtimeIn(root));
  const forGuests = readFileSync(root + "/nucleus/guest.h", "utf8");
  const isForBun = entry === root + OFFERS[1], complete = isForBun ? inBun(runtime, readFileSync(root + "/nucleus/bun.h", "utf8")) : runtime;
  const guest = (p.guest = order.product === Product.Guest ? new Guest(p, order.host, order.from.slice()) : null);
  const pure: Gc<Set<string>> = (p.pure = p.shelf.pure ??= purePrimitives(guest === null ? complete : runtime + forGuests));
  p.isHost = order.product === Product.Host || order.product === Product.Addition;
  p.takesUsual = (guest === null ? !p.isHost : !guest.isInBun && getenv("DOUGH_USUAL") !== "0") && getenv("DOUGH_GUESS") !== "0";
  p.isLookedAt = guesses.stage === Stage.Look && (!p.isUntyped || p.isMixed);
  p.loadPrelude();
  p.shareFindings(guesses.findings, true);
  const first = p.load(p.real(entry));
  if (p.shareFindings(guesses.findings, false)) return AGAIN;
  for (const path of order.modules) if (guest !== null) p.load(p.real(path));
  if (guest?.modules.length === 0) return writeFileSync(order.out + ".about", guest!.about()), ALL_LEFT;
  p.loadUsual();
  if (!p.isHost && getenv("DOUGH_GUESS") !== "0" && !p.modules.has(root + "/engine/dynamic.ts")) p.types.guesses = guesses;
  for (const m of p.modules.values()) m.hasOnlyNumbers = p.isPlain(m) && !mentions(m.ast, undeclared(m.ast, INTEGERS));
  for (const m of p.modules.values()) m.isOrdinary = m.hasOnlyNumbers && !namesOwners(m.ast);
  if (![...p.modules.values()].some(m => m.hasOnlyNumbers || (p.isPlain(m) && mentions(m.ast, ["number"])))) p.types.guesses = null;
  guesses.isOn = p.types.guesses !== null;
  const quotients = new Set<string>();
  for (const m of p.modules.values()) if (m.isUsual && guest === null) markHalved(m.ast, pos => quotients.add(keyOf(m.path, pos, 0)).size > 0 && guesses.halved.has(keyOf(m.path, pos, 0)));
  for (const [path, all] of guesses.stale) for (const [pos, why] of all) p.modules.get(path)?.stale.set(pos, why);
  if (guesses.isOn && guest !== null) for (const m of p.modules.values()) if (p.isPlain(m)) p.noteShown(m);
  p.begin(first);
  guest?.begin(order.modules);
  if (failed(p)) return outcome(p);
  phase("parse");
  if (p.hasLateChanges) return AGAIN;
  guesses.hasNewReceivers = false;
  if (guest !== null) serveBorder(p, sh);
  guesses.putsOff = p.types.unitesCarefully = guest === null && p.usual !== null && guesses.stage === Stage.Look;
  lowerProgram(p, sh);
  const support = guest === null ? new Support(p, sh) : null;
  const later = libraryEntry(p, sh, "$later");
  const settled = libraryEntry(p, sh, "$settled");
  const forms = libraryEntry(p, sh, "$formsOfLanes");
  later.isEntry = settled.isEntry = forms.isEntry = false;
  const offered = offeredBy(p).map(s => entryFor(p, sh, s));
  for (const fn of offered) fn.cName = "host_" + fn.name;
  const forBridge = offeredBy(p, "use entry", ["/runtime/bun/things.ts"]).map(s => entryFor(p, sh, s));
  for (const fn of forBridge) fn.cName = "bun_" + fn.name;
  const foreign = p.modules.get(p.libDir + FOREIGN);
  if (foreign !== undefined) forBridge.push(entryFor(p, sh, foreign.scope.get("$answer")!));
  if (foreign !== undefined) forBridge[forBridge.length - 1].cName = "foreign_answer";
  for (const [file, name] of foreign === undefined ? [] : [["index", "named"], ["direct", "direct"], ["anywhere", "anywhere"]]) {
    forBridge.push(entryFor(p, sh, p.modules.get(dirname(p.libDir) + ADDONS + file + ".ts")!.scope.get(name)!));
    forBridge[forBridge.length - 1].cName = "foreign_" + name;
  }
  const entries = support === null ? [libraryEntry(p, sh, "$explain"), lowerBorder(p, sh), ...guest!.sketch.entries(), ...guest!.sketch.drafts()] : [...support.all(), ...offered, ...forBridge];
  drain(p);
  if (p.isolates.some(m => m.hasPattern)) {
    const more = ["$asModel", "$asCopy"].map(name => libraryEntry(p, sh, name));
    support!.called.push(...more);
    entries.push(...more);
    drain(p);
  }
  const threads = guest !== null ? [] : [first, ...p.isolates].map(m => p.orderOf(m).flatMap(each => [each.init!, ...each.pieces]));
  for (const m of p.isolates) if (m.enter !== null) entries.push(m.enter);
  const inits: Fn[] = p.order.filter(m => guest?.isFirst(m) !== false).flatMap(m => [m.init!, ...m.pieces]);
  let reach: Reach;
  const groups: Fn[][] = [], mayHurry = guesses.isOn && guesses.isHasty && p.isUntyped && !p.isMixed && guest === null && p.lessons === null, hurries = mayHurry && guesses.stage === Stage.Look;
  for (let passes = 0; ; ) {
    phase("lower");
    p.checkTypes();
    if (first.seen === null && failed(p)) return outcome(p);
    reach = new Reach(p);
    reach.run([...inits, ...entries, later, settled]);
    for (const fn of reach.fns) {
      const d = fn.diag;
      if (d !== null) p.diags.push(d);
    }
    for (const slot of p.usual === null || guest !== null || p.diags.length > 0 ? [] : [...reach.liveSlots].filter(each => !each.owner.isIface)) {
      for (const c of reach.liveClasses) if (c.decl !== null && !slot.impls.has(c) && c.extendsClass(slot.owner)) p.diags.push(new Diag("unsupported", c.name + " has no place in the table of '" + slot.name + "'", c.module!, c.decl.pos, []));
    }
    const reason = p.reasonToOpen() ?? p.diags.find(d => (d.code === "shut" || d.message.includes(WITH_TYPES)) && (d.arm || (d.fn?.arm ?? "")) === "" && p.closesClasses && guest === null) ?? null;
    if (p.opensWhatLeaks() || p.doubtsWhatIsLent() || (reason !== null && p.opensWhatIsNamed([reason]))) return (guesses.hasNewBearers = false), (guesses.stage = Stage.Look), AGAIN;
    if (p.mixesOpen) p.diags.push(...p.blindCasts(reach.fns));
    if (reason !== null) return (p.needsOpening = p.needsNothingLess = true), show(reason), 1;
    if (p.isEntangled()) return outcome(p);
    if (p.diags.length === 0) checkDropped(p, reach.fns);
    if (p.diags.length > 0) break;
    if (guesses.hasNewReceivers) return AGAIN;
    if (guesses.hasNewBearers && p.isUntyped && guest === null && guesses.stage === Stage.Look) return p.bearWhatComesBack(), p.doubtWhatIsParsed(), (guesses.hasNewBearers = false), AGAIN;
    if (guesses.hasNewBearers && p.usual !== null && guest === null && guesses.stage === Stage.Use && guesses.relapses++ < 2) return (guesses.hasNewBearers = false), AGAIN;
    if (guesses.putsOff) {
      guesses.putsOff = false;
      if (p.idle.size > 0 && wakes(p, reach)) return AGAIN;
      lookBack(p, reach);
      if (guesses.hasNewBearers || guesses.catchUp() || p.hints!.hasNews()) return (guesses.hasNewBearers = false), AGAIN;
      drain(p);
      continue;
    }
    phase("reach, " + p.types.all.length + " types, " + p.keyNames.length + " keys");
    if (mayHurry && passes++ > 0 && !hurries) return (guesses.isHasty = false), (guesses.stage = Stage.Look), AGAIN;
    if (hurries && passes > 1) break;
    const isSettled = settleEffects(p, reach, threads, groups);
    if (!isHeld()) clearUp();
    if (isSettled) break;
  }
  if (p.types.isInlineMisplaced) p.diags.push(new Diag("type", "An Inline is the whole type of a field, a variable, a parameter or a result", first, 0, []));
  if (failed(p)) return outcome(p);
  const isLooking = guesses.isOn && guesses.stage === Stage.Look;
  if (findsUnproven(p, reach) && !isLooking) return AGAIN;
  const isMended = (s: Sym): boolean => (p.isUntyped ? p.isMixed && p.loosen([new Diag("erased", "This may be used before it has a value", s.module, s.node.pos, [])], false) : p.hints?.noteEarly(s.module, s.module.ast, s.name) === true);
  if ([...p.vars].filter(([v, s]) => v.checkedInit && isMended(s)).length > 0) return (guesses.stage = Stage.Look), AGAIN;
  if (!isLooking) p.shelf.clear();
  if (guest === null) forgetBodies(p, m => m.isLib || order.reads(m) || (isLooking && !m.isUsual));
  breathe(1 / 4);
  if (!hurries) new Caught(reach).run();
  for (const fn of hurries ? [] : reach.fns) {
    checkMoves(p, fn);
    checkCpu(p, fn);
  }
  for (const fn of reach.fns) if (p.diags.length > 0 && fn.name.includes(getenv("DOUGH_DUMP_MOVES") ?? "\0")) console.error(dump(fn));
  if (failed(p)) return outcome(p);
  phase("moves");
  for (const m of guesses.keepsStale ? [...p.modules.values()] : []) if (m.stale.size > 0 && (p.isUntyped || (m.isOwn && guest === null))) guesses.stale.set(m.path, new Map<i32, string>(m.stale));
  if (guesses.hasNewReceivers) return (guesses.hasNewReceivers = false), AGAIN;
  if (p.idle.size > 0 && wakes(p, reach)) return (guesses.stage = Stage.Look), AGAIN;
  const taught = p.usual === null ? [] : (p.lessons?.complaints(p, reach) ?? []);
  if (p.isMixed && taught.length > 0 && taught.every(d => d.module.isUsual && p.loosen([d]))) return (p.types.guesses!.stage = Stage.Look), AGAIN;
  if (p.usual !== null && isTaught(p, taught)) return p.left === null ? 1 : outcome(p);
  if (guesses.isOn && guesses.stage === Stage.Look) {
    lookBack(p, reach);
    if (getenv("DOUGH_GUESSES") === "2") console.error("back", [...p.takenBack].join("; "), "| wider", [...guesses.wider].map(([from, to]) => from + " > " + to.text()).join("; "), guesses.hasNewBearers);
    if (guesses.hasNewBearers) return (guesses.hasNewBearers = false), AGAIN;
    if (guesses.catchUp() || p.hints!.hasNews()) return (guesses.hasNewBearers = false), AGAIN;
    if (p.mixesOpen && p.shelf.mixing.leavesOut) return (p.shelf.mixing.leavesOut = false), AGAIN;
    if (p.left !== null && p.usual !== null && getenv("DOUGH_WEIGH") !== "0" && p.left.weighings++ < 3 && new Weighing(p, p.left, reach).run()) return outcome(p);
    for (const fn of reach.fns) if (fn.name.includes(getenv("DOUGH_DUMP_LOOK") ?? "\0")) console.error(dump(fn));
    guesses.supposed.clear();
    guesses.large.clear();
    breathe(1 / 4);
    for (let more = 3; new Wholes(p, reach).run() && more > 0; ) more--;
    for (const site of guesses.between) if (quotients.has(site) && guesses.halved.size < guesses.halved.add(site).size) guesses.isBehind = true;
    for (const site of guesses.countedOn) if (guesses.places.get(site + ":-3")?.root().isWhole !== true && guesses.doubtful.size < guesses.doubtful.add(site).size) guesses.isBehind = true;
    if (guesses.catchUp()) return AGAIN;
    phase("wholes");
    for (const m of guesses.keepsStale && guest === null ? [...p.modules.values()] : []) if (m.stale.size > 0) guesses.stale.set(m.path, new Map<i32, string>(m.stale));
    guesses.stage = guesses.hasFractions && p.usual === null ? Stage.Plain : Stage.Use;
    if (guesses.isOver) guesses.onDoubles.clear();
    return AGAIN;
  }
  const isBeyond = (ins: Ins): boolean => ins.op === Op.Trap && ins.name.startsWith(BEYOND), doubtful = p.isUntyped || guest !== null ? undefined : reach.fns.find(fn => fn.blocks.some(b => b.ins.some(isBeyond)));
  if (doubtful !== undefined && getenv("DOUGH_GUESSES") !== undefined) console.error(doubtful.blocks.find(b => b.ins.some(isBeyond))!.ins.find(isBeyond)!.name + ", in " + doubtful.name);
  const isVain = (ins: Ins): boolean => ins.op === Op.Conv && ins.checked && ins.a!.type.kind === TK.Any && p.comesBackAsOther(ins.dst!.type), vain = p.isUntyped || guest !== null ? undefined : reach.fns.find(fn => fn.module.isUsual && fn.blocks.some(b => b.ins.some(isVain)));
  if (vain !== undefined && getenv("DOUGH_GUESSES") !== undefined) console.error("a cast cannot succeed, in " + vain.name);
  const mistaken = p.isUntyped || guest !== null || p.main?.isUsual !== true ? null : p.isAnotherMeant();
  if (mistaken !== null && getenv("DOUGH_GUESSES") !== undefined) console.error("another may be meant: " + mistaken.toString());
  if (!p.isUntyped && p.replacedMethod() !== null) guesses.goesBeyondTypes = p.needsNothingLess = true;
  if (!p.isUntyped && p.replacedMethod() !== null && getenv("DOUGH_GUESSES") !== undefined) show(p.replacedMethod()!);
  guesses.goesBeyondTypes ||= doubtful !== undefined || mistaken !== null || vain !== undefined;
  guesses.liesPlainly ||= doubtful !== undefined && reach.fns.some(fn => fn.blocks.some(b => b.ins.some(ins => isBeyond(ins) && ins.name.includes(" is not assignable to "))));
  breathe(1 / 2);
  if (p.usual !== null && guest === null && order.product === Product.Whole && getenv("DOUGH_UNBORN") !== "0") {
    emptyWhatNothingFits(p, [...inits, ...entries, later, settled]);
    reach = new Reach(p);
    reach.run([...inits, ...entries, later, settled]);
    for (const [i, group] of groups.entries()) groups[i] = group.filter(fn => fn.reachable);
  }
  const isShut = (ins: Ins): boolean => ins.op === Op.Trap && ins.name.startsWith(SHUT), shut = p.isUntyped && !p.opensClasses && guest === null ? reach.fns.find(fn => fn.blocks.some(b => b.ins.some(isShut))) : undefined;
  if (shut !== undefined) {
    const it = shut.blocks.find(b => b.ins.some(isShut))!.ins.find(isShut)!;
    return (p.needsOpening = p.needsNothingLess = true), show(new Diag("shut", it.name.slice(SHUT.length), shut.module, it.pos, [])), 1;
  }
  for (const fn of reach.fns) fn.checked = true;
  if (p.usual !== null) for (const fn of reach.fns) forgetWhatCannotSink(p, fn);
  if (p.usual !== null && guest === null && order.product === Product.Whole && getenv("DOUGH_ONLY") !== "0") new OnlyValues(p, reach).run();
  if (guest === null) shareBareFunctions(p, reach.fns);
  if (p.isUntyped) countOnlyRecursion(reach, groups);
  const inliner = new Inliner(p, reach);
  inliner.keepsViews = guest !== null;
  inliner.run(groups, later, settled);
  guest?.look(reach, inliner, groups);
  if (guest !== null && guesses.hasNewBearers) return (guesses.hasNewBearers = false), (guesses.stage = Stage.Look), AGAIN;
  const parts = new Parts(p);
  for (const fn of reach.fns) parts.swapByFields(fn);
  for (const fn of reach.fns) jumpToHandlers(p, fn);
  const fromC: Gc<Fn[]> = support === null ? [] : [support.sameText, ...support.called.slice(0, 2)];
  if (startsThreads(reach)) {
    const inlined = new Reach(p);
    inlined.run([...inits, ...entries, later, settled]);
    new Racing(p, inlined, fromC).double(groups);
  }
  phase("inline");
  const mistakes = new Mistakes(p, getenv("DOUGH_MUTATE"));
  mistakes.make([...inits, ...entries], groups);
  const facts = new Facts(p, reach);
  facts.paranoid = getenv("DOUGH_PARANOID") !== undefined;
  facts.lies = Number(getenv("DOUGH_LIES") ?? 0) | 0;
  facts.traced = getenv("DOUGH_TRACE") ?? "";
  facts.run(groups);
  reach = new Reach(p);
  const template = p.fns.left.filter(fn => fn.checked && fn.directives.some(d => d === "use threaded" || d === "use open")).map(fn => fn.module);
  const isAtHand = (m: Module): boolean => m.isLib || dirname(m.path) === (p.isHost ? root + "/engine" : dirname(first.path));
  const mayBeAskedFor = (fn: Fn): boolean => guest !== null || template.includes(fn.module) || (isAtHand(fn.module) && !fn.name.includes("<"));
  const matters = (fn: Fn): boolean => fn.directives.some(d => d !== "use inline") || (fn.directives.length > 0 && mayBeAskedFor(fn));
  const marked = p.fns.left.filter(fn => fn.checked && matters(fn) && guest?.isOfProgram(fn.module) !== false);
  reach.run([...inits, ...entries, ...marked]);
  facts.follow(reach);
  phase("ranges");
  guest?.sketch.drawAll(inliner);
  entries.length -= guest?.sketch.drafts().length ?? 0;
  preview(reach, inliner, new Late(p, sh, inliner));
  if (guest === null) forgetAllBut(p, [...reach.fns, forms]);
  endOfLooks();
  phase("preview");
  // It keeps all tests, and is not examined for what takes a proof.
  const isDraft = getenv("DOUGH_DRAFT") !== undefined && order.product === Product.Whole;
  if (!isDraft) move(p, reach, facts, parts, marked, groups, forms);
  phase("motion");
  if (startsThreads(reach)) new Racing(p, reach, fromC).prepare();
  if (!isDraft) for (const fn of reach.fns) if (!template.includes(fn.module)) unfold(p, fn);
  const limit = isDraft ? 0 : Number(getenv("DOUGH_PROVE") ?? Infinity);
  facts.proveAll(reach.fns.filter(fn => fn.order < limit || (isDraft && fn.directives.includes("use threaded"))));
  for (const fn of reach.fns) if (fn.order === limit - 1) console.error("last: " + fn.name);
  mistakes.dropRefused();
  // An addition only fits a host with the same text, which has been checked.
  const writes = order.product !== Product.Addition || order.hostOut !== "", isNew = writes && !isDraft;
  if (isNew) new Zeros(facts).run();
  const contracts = new Contracts(p, reach);
  if (isNew && !facts.paranoid && facts.lies === 0) contracts.run();
  mistakes.ignoreTheRest();
  if (isNew) contracts.confine();
  for (const line of contracts.doubtsIn(getenv("DOUGH_DOUBTS")?.split(",") ?? [])) console.error(line);
  const wanted = getenv("DOUGH_DUMP");
  if (wanted !== undefined) for (const fn of reach.fns) if (fn.name.includes(wanted)) console.error(dump(fn));
  if (failed(p)) return outcome(p);
  phase("facts");
  const checked = reach;
  if (order.product === Product.Whole) extend(p, checked, facts, new Workers());
  if (getenv("DOUGH_RESTORED") !== undefined) for (const d of facts.restored.splice(0)) show(d);
  const roots = !p.isHost ? entries.slice() : [...entries, ...marked.filter(fn => template.includes(fn.module))];
  const demand = p.order.some(m => m.pieces.length > 0) ? new Demand(p, checked, facts, threads, inits, entries, marked) : null;
  reach = new Reach(p);
  reach.run([...inits, ...roots]);
  if (p.isHost) reach.allowAdditions();
  reach.allowWeaving();
  if (isNew && guest === null && order.product !== Product.Addition) forgetAllBut(p, reach.fns);
  if (isNew && offered.length > 0) checkOffers(p, reach, offered, forBridge);
  if (!isDraft && limit === Infinity) facts.proveTheRest(reach.fns);
  for (const fn of reach.fns) checkImmediates(p, fn);
  if (p.types.hasSecrets && !facts.paranoid && isNew) new Secrets(p, reach).run();
  if (isNew && facts.lies === 0) new Owners(p, facts, getenv("DOUGH_AUDIT") === "1").run(reach.fns);
  mistakes.dropRefused();
  if (failed(p)) return outcome(p);
  if (order.product === Product.Addition) order.markWhatOpens(p);
  const opened = order.product !== Product.Addition ? null : openedBy(facts, [...checked.fns, forms, ...order.copies].filter(fn => fn === forms || fn.id < 0 || order.looksInto(fn) || fn.directives.some(d => d === "use open" || d === "use replaceable" || (d === "use threaded" && !plaits(fn)))));
  const prunes = getenv("DOUGH_PRUNE") !== "0";
  const kept = opened === null ? [] : reach.fns.filter(fn => (prunes ? opened.has(fn) : isLookedInto(fn) || order.looksInto(fn)));
  const asked: Gc<Fn[]> = [...marked.filter(mayBeAskedFor), forms], isAsked = new Set<Fn>(asked);
  const mayBeLinked = (fn: Fn): boolean => opened !== null && (isAsked.has(fn) || ((fn.module.isLib || order.reads(fn.module)) && isPlain(fn)));
  demand?.onlyForTools(reach, [...threads.flatMap(fns => fns.slice()), ...roots, ...kept, ...reach.fns.filter(mayBeLinked)]);
  const bodies = kept.map(setAside);
  const tests = new Tests(p), amend = new Amend(p);
  for (const fn of reach.fns) {
    dropWhatIsForSpecializers(p, fn);
    if (fn.resumable || facts.paranoid || isDraft) continue;
    breathe(1 / 16);
    amend.run(fn);
    keepingTests(p, fn, () => {
      split(p.types, fn);
      makeInPlace(p.types, fn);
      tests.run(fn);
    });
  }
  phase("extend");
  for (const fn of reach.fns) if (fn.name.includes(getenv("DOUGH_DUMP_LATE") ?? "\0")) console.error(dump(fn));
  if (isNew && !facts.paranoid) new Verifier(p, reach).run(reach.fns);
  if (!isNew && !facts.paranoid) for (const fn of reach.fns) fn.blocks = fn.blocks.filter(b => b.reachable);
  if (order.product === Product.Whole) for (const fn of reach.fns) if (!fn.isElsewhere) keepNearby(p, fn);
  if (isNew || isDraft) new Escapes(p, reach).run(reach.fns);
  const lends = new Lends(reach);
  lends.run(reach.fns);
  mistakes.dropRefused();
  mistakes.tell();
  if (failed(p)) return outcome(p);
  phase("verify");
  if (startsThreads(reach)) new Racing(p, reach, fromC).close();
  const tasks = new Tasks(p, reach, facts, fromC);
  tasks.run();
  if (failed(p)) return outcome(p);
  if (tasks.proved + tasks.tests > 0) phase("tasks, " + tasks.proved + " writes proved, " + tasks.tests + " tested");
  if (support === null) {
    guest!.sketch.examine(reach, facts);
    leaveToHost(p);
    reach = new Reach(p);
    reach.run([...inits, ...entries]);
    for (const fn of reach.fns) fn.usesCx = true;
    const [made, sketch] = new Emitter(p, reach, pure).guest(runtime, forGuests, entries[1], entries[0]);
    const about = guest!.about();
    if (failed(p)) return outcome(p);
    writeFileSync(order.out, made);
    writeFileSync(order.out + ".about", about);
    writeFileSync(order.out + ".sketch", sketch);
    phase("emit");
    return 0;
  }
  reach.findCx(pure);
  for (const fn of reach.fns) for (const b of fn.blocks) for (const ins of b.cold || fn.cold ? [] : b.ins) for (const s of ins.place?.projs ?? []) if (s.field !== null) s.field.uses++;
  const emitter = new Emitter(p, reach, pure);
  layOutForThreads(reach, emitter.l, fromC);
  if (failed(p)) return outcome(p);
  phase("threads");
  if (getenv("DOUGH_AUDIT") !== undefined) emitter.audit = readFileSync(root + "/nucleus/audit.c", "utf8");
  const links = isForBun ? [...LINKED, ...offered.map(fn => fn.cName)].join() : "";
  for (const fn of isForBun ? [...offered, ...forBridge] : forBridge) fn.usesCx = true;
  const confined = new Confined(p, reach, emitter.l);
  if (!facts.paranoid && !isDraft && getenv("DOUGH_HEAP") === undefined) confined.run(reach.fns);
  emitter.rooms = confined.rooms;
  const restated = new Restated(facts, emitter.l);
  if (!facts.paranoid && !isDraft && getenv("DOUGH_RESTATED") !== "0") for (const fn of reach.fns) restated.run(fn);
  emitter.changes = restated.changes;
  emitter.counts = confined.counts;
  emitter.demand = demand;
  emitter.forTools = demand?.onlyForTools(reach, []) ?? new Set<Fn>();
  const forTools = [...emitter.forTools].map(fn => emitter.fnName(fn));
  phase("confine, " + confined.rooms.size + " rooms");
  let left = reach.fns.length;
  emitter.whenWritten = fn => {
    if (!fn.isCtor && !fn.isTable) forget(fn);
    breathe(1 / 16);
    if (--left === 0) letCollect(), clearUp();
  };
  const all = foreign === undefined ? complete : inBun(complete, readFileSync(root + "/nucleus/foreign.h", "utf8"));
  let text = emitter.run(all, threads, support.finish, support.uncaught, support.sameText, support.policy, support.called);
  emitter.rooms = new Map<Ins, int>();
  emitter.counts = new Map<Ins, int>();
  if (isForBun) text += "ptr bun_links(void){static const ptr all[]={(ptr)literals,&cpu_has," + links + "};return (ptr)all;}\n";
  phase("emit");
  if (getenv("DOUGH_TEXT") !== undefined) writeFileSync(getenv("DOUGH_TEXT")!, text);
  const host = p.isHost ? identityOf(text) : "", kinds = emitter.l.forgetNamesOfKinds();
  if (writes) {
    const out = order.hostOut || order.out;
    writeFileSync(out, host === "" ? (p.isMixed ? "// mixed\n" : "") + text : "#define HOST " + host + "\n" + text);
    if (emitter.first.length > 0) writeFileSync(out.slice(0, -2) + ".order", emitter.first.splice(0).join("\n"));
    if (forTools.length > 0) writeFileSync(out.slice(0, -2) + ".tools", forTools.join("\n"));
    if (host !== "") writeFileSync(out.slice(0, -2) + ".kinds", kinds);
    if (host !== "" && offered.length > 0) writeFileSync(out.slice(0, -2) + ".abi", "host=" + host + "\n" + (isForBun ? "links=" + links + "\n" : "") + emitter.description(runtime + forGuests, offered));
  }
  if (order.product !== Product.Addition) return 0;
  for (const fn of reach.fns) forget(fn);
  for (let i = 0; i < bodies.length; i++) bodies[i].giveTo(kept[i]);
  demand?.leaveToAdditions(kept);
  const written = reach;
  order.rest = new Rest(sh, facts, written, inliner, lends, emitter, runtime, prunes ? opened : null, asked, () => {
    phase("wait");
    p.instead = new Map<Fn, Fn>();
    const adders = new Adders(p, written, facts, emitter, lends, host, order.out);
    extend(p, checked, facts, adders);
    phase("extend");
    return adders.write([...p.instead!.values()], adders.written, true) ? 0 : 1;
  });
  return 0;
}

export function build(root: string, entry: string, order: Order, preview: Preview, extend: Extension): int {
  const absolute = (path: string): string => joinPath(path.startsWith("/") ? "" : process.cwd(), path);
  const told = absolute(getenv("DOUGH_HINTS") ?? entry + ".hints"), left = getenv("DOUGH_LEAVE") === "0" ? null : new Left();
  let hints = new Hints(told);
  const learnt = getenv("DOUGH_LESSONS"), lessons = learnt === undefined ? null : new Lessons(learnt);
  let guesses = new Guesses();
  let mayErase = false, mustOpen = false, isTold = false, isSilenced = false, wasHasty = false, grade = 0, mixedRounds = 0;
  const mayMix = existsSync(told) && lessons === null && getenv("DOUGH_HYBRID") === "1";
  const shelf = new Shelf();
  const begin = (): void => {
    const isBare = grade > 1 && grade < BESIDE;
    if (grade === BESIDE) mixedRounds = 0;
    const holdsAll = guesses.holdsAll && !(guesses.isMixed && guesses.opensClasses);
    guesses = new Guesses();
    guesses.holdsAll = holdsAll;
    guesses.isMixed = !isBare;
    guesses.keepsPlain = grade <= 2;
    guesses.opensClasses = grade >= 4;
    guesses.isUntyped = guesses.keepsCursors = guesses.hasNoMessage = true;
    guesses.isTimid = isBare;
    guesses.sharesAll = isBare || getenv("DOUGH_MX") === "0";
    hints = new Hints(told);
    hints.isIdle = isBare;
    if (grade === 2) hints.askForPlainNames();
    guesses.addsToErrors = grade > 1;
    if (grade === BESIDE) guesses.keepsStandIns = guesses.testsCuts = guesses.keepsResults = true;
    for (let i = 0; grade > 1 && i < 9; i++) guesses.receivers.add(i + ",false").add(i + ",true");
    hints.beginAgain();
  };
  const erase = (): void => {
    if (grade === BESIDE) shelf.plan?.refused.clear(), shelf.givenUp.clear();
    grade = grade === 0 && order.erasure !== "" ? ["m", "k", "1", "2", "h"].indexOf(order.erasure) + 1 : grade === BESIDE ? 4 : mustOpen ? (grade < 2 && mayMix ? BESIDE : 4) : guesses.forcesLies && grade < 3 ? 3 : grade === 2 ? 4 : grade + 1;
    if (timed || getenv("DOUGH_GUESSES") !== undefined) console.error("grade " + "0mk12h".slice(grade, grade + 1));
    begin();
  };
  if (order.erasure !== "" && order.erasure !== "0") erase();
  if (order.product === Product.Whole && getenv("DOUGH_GUESSES") === undefined) withheld = [];
  let hasStumbled = false, complaints = "", inGrade = 0;
  const heard = new Map<string, int>();
  const attempt = (): int => {
    "use noinline";
    const p = new Program(absolute(root) + "/lib");
    p.hints = hints;
    p.isUntyped = guesses.isUntyped;
    p.isMixed = guesses.isMixed;
    p.keepsPlain = guesses.keepsPlain;
    p.loose = new Set<string>(guesses.loose);
    p.opened = new Set<string>(guesses.opened);
    guesses.beginRound();
    p.opensClasses = guesses.opensClasses;
    p.holdsAll = guesses.holdsAll;
    if (guesses.showsTexts) p.words.add("%shows texts");
    if (guesses.unproven.size > 0) p.words.add("%unborn");
    if (guesses.outgrown.has(OPERATES)) p.words.add(OPERATES);
    p.moreAtoms = [...guesses.atoms];
    p.shelf = shelf;
    for (const word of shelf.heard) p.words.add(word);
    guesses.isBehind = false;
    p.lessons = lessons;
    if (lessons !== null) p.words.add("%rehearsal");
    if (getenv("DOUGH_BRIEF") !== undefined) p.words.add("%brief").add("exitCode");
    if (order.product === Product.Guest) p.left = left;
    try {
      return compile(p, absolute(root), absolute(entry), order, preview, extend, guesses);
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      p.diags.push(e.diag);
      if (guesses.stage === Stage.Plain || p.types.guesses === null) leaves(p, p.diags) || leavesAll(p);
      const next = outcome(p);
      if (next === AGAIN || next === LESS || next === TIMID) return next;
      show(e.diag);
      return 1;
    } finally {
      letCollect();
      p.noteWhatIsMet();
      mustOpen = p.needsNothingLess;
      hasStumbled = p.diags.length > 0;
      if (order.product === Product.Whole && hasStumbled) (complaints = p.diags.map(d => linesOf(d)[0]).join("\n")), heard.set(complaints, (heard.get(complaints) ?? 0) + 1);
      isTold = order.product === Product.Whole && guesses.isOn && p.main?.isUsual === true && p.main!.written >= 0;
      isSilenced = isTold && p.order.some(m => m.isUsual && m.written >= 0 && ["@ts-expect-error", "@ts-ignore", "@ts-nocheck"].some(word => m.src.includes(word)));
      mayErase = p.closesClasses && (isTold || (p.needsOpening && order.product === Product.Whole)) && !(wasHasty && grade === 0) && order.erasure !== "0" && getenv("DOUGH_STAY") === undefined;
    }
  };
  const attempts = (): int => {
    if (order.product === Product.Whole && existsSync(told)) beginRound();
    inGrade = 0;
    heard.clear();
    let code = attempt();
    for (let round = 0; code === AGAIN || code === LESS || code === TIMID || (code === 1 && mayErase); round++) {
      const isLate = (round >= HASTE || guesses.longest * 8 >= HASTE * 3) && hasStumbled && grade === 0 && isTold;
      if ((round === PATIENCE || isLate) && lessons !== null && order.product === Product.Whole) return 1;
      if ((isLate || (code === TIMID && isTold) || (guesses.mustOpenObjects && grade === 0)) && mayErase) (code = 1), (wasHasty = true);
      if ((isSilenced || guesses.isUnreliable) && mayErase && grade < 2) (grade = guesses.liesPlainly ? 2 : 1), (code = 1), (wasHasty = true);
      if (grade === 0 && guesses.isFarFromTypes) mixedRounds = HASTE + 4;
      if ((isSilenced || guesses.isUnreliable) && mayErase && grade === BESIDE) code = 1;
      if (guesses.isMixed && mayErase && ++mixedRounds > 2 * HASTE) code = 1;
      const isStuck = order.product === Product.Whole && (++inGrade > PATIENCE || (heard.get(complaints) ?? 0) > SAME);
      if (isStuck && !mayErase) return say(complaints), 1;
      if (isStuck) code = 1;
      if (code === 1) erase(), (inGrade = 0), heard.clear();
      else if (grade === BESIDE && shelf.mixing.hasNews()) begin(), (inGrade = 0), heard.clear();
      if (code === TIMID) (guesses = new Guesses()), (guesses.isTimid = true), hints.beginAgain();
      if (code === LESS) (guesses = guesses.hasGoneFar ? new Guesses() : guesses), hints.beginAgain();
      if (order.product === Product.Whole) beginRound();
      code = attempt();
    }
    return code;
  };
  try {
    let code = attempts();
    if (code === 1 && wasHasty) (grade = 0), (guesses = new Guesses()), (hints = new Hints(told)), (code = attempts());
    if (code === 0 && mayErase && (guesses.isSuspect || guesses.goesBeyondTypes)) {
      const typed = readFileSync(order.out, "utf8");
      grade = Math.max(grade, guesses.isSuspect ? 1 : 0);
      guesses.forcesLies ||= guesses.liesPlainly;
      erase();
      if (attempts() !== 0) writeFileSync(order.out, typed);
    }
    const rest = order.rest, said = withheld?.splice(0) ?? [];
    withheld = null;
    if (code !== 0) said.forEach(say);
    if (rest === null) return code;
    const beginning = rest.begin(order);
    tell("all");
    wipeNativeStack();
    return order.fulfil(beginning, rest.finish);
  } catch (e) {
    if (!(e instanceof Failure)) throw e;
    show(e.diag);
    return 1;
  }
}
