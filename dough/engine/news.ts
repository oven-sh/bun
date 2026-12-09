"use dough";
import { getenv } from "dough";
import { addedByName, brokenForGood, Code, compiledAs, describeCode, fickle, growthsIn, imitated, isMadeUp, knownFickle, rootShape, ScopeInfo, Shape, Source } from "./index.ts";
import { births, computed, held, leftOver, lost, unfitting } from "./index.ts";
import { canBeDescribed, printedSources, forgetWrongCandidates, instructionsSoFar, oftenCalledBy, patternsUsed, touched, unready, watchedLike, writeParts, ShapeNames } from "./index.ts";

/** The scopes that its copies may count on, or have to count, by the first instruction that has to do with each. -1: the one around it. */
export function scopesOf(code: Code): Map<int, ScopeInfo> {
  const all = new Map<int, ScopeInfo>();
  const seen = new Set<ScopeInfo>();
  const note = (pc: int, info: ScopeInfo | null): void => {
    if (info === null || seen.has(info)) return;
    seen.add(info);
    all.set(pc, info);
  };
  note(-1, code.around);
  for (const [pc, use] of code.at.uses) note(pc, use.v.scope.info);
  for (const [pc, v] of code.at.changes) note(pc, v.scope.info);
  for (const [pc, info] of code.at.scopes) note(pc, info);
  return all;
}

export function scopeAt(code: Code, pc: int): ScopeInfo | null {
  return pc < 0 ? code.around : (code.at.uses.get(pc)?.v.scope.info ?? code.at.changes.get(pc)?.scope.info ?? code.at.scopes.get(pc) ?? null);
}

const shapes = new ShapeNames(true);
const sources = new Set<Source>();
const told = new Map<string, Gc<Set<Shape>>>();
const computedBefore = new Map<Shape, number>();
let brokenBefore = 0;
let round = 0;

export function countOfShapes(): int {
  return shapes.count;
}

export function goOnCountingShapes(from: int): void {
  shapes.count = Math.max(shapes.count, from);
}

/** What a function has to do with may change while it notes nothing new. */
const NOW_AND_THEN = 8;
/** For a regular expression. */
const OFTEN = 1000;

function untold(letter: string, all: Shape[]): string {
  if (!told.has(letter)) told.set(letter, new Set<Shape>());
  const known = told.get(letter)!;
  const fresh = all.filter(shape => !known.has(shape));
  for (const shape of fresh) known.add(shape);
  return letter + " " + fresh.map(shape => shapes.numberIfAny(shape)).join(" ");
}

const begun = new Map<Shape, u32>();

/** In units of functions that are new. While the compiler reads, it makes nothing. */
const ROOM = Number(getenv("DOUGH_ROOM") ?? (getenv("DOUGH_TRIAL") === undefined ? 12000 : 150));
/** Of all instructions: what a copy that is made in a hurry includes */
const SHARE_FOR_A_UNIT = 1e-5;

/** The functions that have had least to do for their size wait for another time. */
function withhold(): Code[] {
  const isNew = (code: Code): boolean => code.observed?.isSeen === true && !code.observed.wasDescribed && !code.isPlannedAnew && !code.isInProfile;
  const density = (code: Code): number => (code.observed!.recent - code.observed!.tolls) / code.ops.length;
  const fresh = touched.filter(isNew).sort((a, b) => density(b) - density(a));
  let left = ROOM;
  for (const code of fresh) code.observed!.isWithheld = true;
  for (let i = 0; i < fresh.length && left > 0; i++) {
    const admitted = [fresh[i]];
    for (let code = admitted.pop(); code !== undefined; code = admitted.pop()) {
      const o = code.observed;
      if (o === null || !o.isWithheld) continue;
      o.isWithheld = false;
      left -= code.ops.length;
      admitted.push(...oftenCalledBy(code, SHARE_FOR_A_UNIT * (instructionsSoFar() - o.since)));
    }
  }
  return fresh.filter(code => code.observed!.isWithheld);
}

/** A profile of what has changed since the last one. A function is described again after `least` instructions for each unit of its code. */
export function writeNews(path: string, least: number): void {
  for (const key of knownFickle) fickle.add(key);
  shapes.next();
  if (++round % NOW_AND_THEN === 0) forgetWrongCandidates();
  const functions: string[] = [];
  const more: string[] = [];
  const made = printedSources.filter(each => !sources.has(each) && canBeDescribed(each));
  for (const each of made) sources.add(each);
  const withheld = withhold();
  for (const code of touched.splice(0)) {
    const o = code.observed!;
    if (o.isWithheld) continue;
    o.wasDescribed = true;
    const work = Math.max(Math.round(o.recent - o.tolls), 0);
    o.untold += o.recent + o.sampled;
    o.isSampled ||= o.sampled > 0;
    o.sampled = 0;
    o.isTouched = false;
    o.recent = o.tolls = 0;
    const isEarly = o.told !== "" && o.untold < least * code.ops.length;
    const summary = isEarly ? o.summary : o.summarize();
    const isSame = summary === o.summary && ((o.whole !== 0 && !o.isSampled) || 2 * o.untold < o.accountedFor) && (round + code.serial) % NOW_AND_THEN !== 0;
    if (isEarly || (o.told !== "" && isSame)) {
      more.push("w " + code.serial + " " + work + " 0 " + o.looksTold);
      continue;
    }
    const lines = describeCode(compiledAs(code.serial)!, shapes, o.since, false);
    const details = [...o.symbols].map(([pc, s]) => "k " + code.serial + " " + pc + " " + (s?.tag ?? ""));
    details.push(["O", code.serial, ...[...scopesOf(code)].flatMap(([pc, info]) => [pc, info.made])].join(" "));
    const text = [lines[1], lines[2], ...lines.slice(4), ...details].join("\n");
    const isNews = text !== o.told;
    const matters = code.entryInUse === null || o.hasHandedOver || !o.isSampled;
    more.push(["w", code.serial, work, Number(isNews && matters), (o.looksTold = o.looks)].join(" "));
    o.hasHandedOver &&= !isNews;
    o.told = text;
    o.summary = summary;
    if (!isNews && ((o.whole !== 0 && !o.isSampled) || 2 * o.untold < o.accountedFor)) continue;
    o.accountedFor += o.untold;
    o.untold = 0;
    functions.push(...lines);
    more.push(...details);
    for (const g of growthsIn(code)) if (g.room() > 0) more.push(["g", code.serial, g.pc, g.room()].join(" "));
    if (isMadeUp(code.source) && !sources.has(code.source)) made.push(code.source);
    sources.add(code.source);
  }
  touched.push(...withheld);
  for (const n of untold("n", [...addedByName]).split(" ").slice(1)) if (Number(n) > 0) more.push("n " + n);
  for (const b of births) {
    const size = b.reached.size + b.left.size + Number(b.hasLeft) + (b.code.observed?.wasDescribed === true ? 65536 : 0) + (b.occasions >= 3 ? 131072 : 0);
    if (size !== b.told) shapes.birth(b, more);
    if (size !== b.told) for (const root of [...b.reached].map(shape => rootShape(shape.proto))) if (!begun.has(root)) begun.set(root, 0);
    if (size !== b.told && b.occasions >= 3) more.push("q " + b.code.serial + " " + b.pc);
    b.told = size;
  }
  for (const [root, before] of begun) {
    if (root.begun !== before && root.begun >= 1000 && shapes.numberIfAny(root) !== 0) more.push("y " + shapes.number(root) + " " + (root.begun >>> 1));
    begun.set(root, root.begun);
  }
  for (const [shape, h] of held) {
    const state = h.kinds + (h.classes.length + 8 * h.shapes.length) * 65536;
    if (state !== h.told) shapes.contents(shape, h, more);
    h.told = state;
  }
  for (const [shape, times] of computed) {
    const since = Math.min(Math.round(times - (computedBefore.get(shape) ?? 0)), 2147483647);
    if (since > 0 && shapes.numberIfAny(shape) !== 0) more.push(["c", shapes.number(shape), since].join(" "));
    computedBefore.set(shape, times);
  }
  shapes.misfits(more);
  more.push(untold("u", [...unfitting]), untold("l", [...lost]), untold("L", [...leftOver]));
  more.push(untold("t", [...watchedLike]), untold("s", [...imitated.keys()]), "s " + shapes.several.join(" "));
  more.push(["B", ...brokenForGood.slice(brokenBefore)].join(" "));
  brokenBefore = brokenForGood.length;
  for (const code of unready) if (code.needs !== null && code.sample?.[0] != null) more.push("U " + code.serial + " " + code.needs!.obstacle());
  writeParts(path, functions, shapes, more, made, patternsUsed(OFTEN));
}
