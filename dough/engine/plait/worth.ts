"use dough";
// Whether a function has lost more by waiting than a plait would cost. Times are in microseconds, unless they are ages.
import { getenv, roundOfCollector } from "dough";
import { Code } from "../index.ts";
import { usualWay } from "./terrain.ts";

const enum Term {
  /** The share of the price that has to be lost, in percent: at first, at least, and at most once the program is under way */
  AtFirst,
  AtLeast,
  AtMost,
  /** After how many milliseconds of work it is under way */
  UnderWay,
  /** Or else: how much of the price for all that is busy has to be lost, in percent */
  OfAll,
  /** Of a unit's time, in thousandths */
  Gain,
  ForTheFirst,
  /** Of the age, in percent */
  Share,
}
const terms = (getenv("DOUGH_PLAIT_WORTH") ?? "100,5,60,60,8,450,500,20").split(",").map(n => Number(n) + 0.001);

/** Milliseconds: what has been spent on plaits, what has run where there could be one, and when the first was made */
let spent: number = 0;
let work: number = 0;
let began: number = 0;
/** The list prices of all that is busy, and what it takes to get going */
let priceOfAll: number = 3500;
let doubt: number = 1;
/** What they have taken of late, to their list price */
let dearness: number = 1.2;
/** Nanoseconds for a unit, of late */
let pace: number = 1;
let [lookedAt, time, units]: number[] = [0, 0, 1];
let round = 0;

/** What copies leave over is lukewarm, and the time between two looks is mostly theirs. */
export const leftovers = { areExpected: false };

/** How many functions have been woven for the first time of late, and when the last has */
let [news, newsAt]: number[] = [0, 0];
const newsBy = (now: number): number => news * Math.exp((newsAt - now) / NEWS_LAST);
/** In milliseconds */
const NEWS_LAST = 10;
const NEWS_COUNT_FOR = 100;
const MANY_NEWS = 40;

export function noteNews(): void {
  const now = performance.now();
  [news, newsAt] = [newsBy(now) + 1, now];
}

/** What the engine does for itself says nothing about the pace. */
export function noteBreak(): void {
  lookedAt = 0;
}

function notePace(more: number): void {
  const now = performance.now();
  if (lookedAt !== 0 && round === roundOfCollector()) {
    time = 0.9 * time + Math.min(now - lookedAt, 0.3);
    units = 0.9 * units + more;
    pace = Math.min(Math.max((time * 1e6) / units, 0.5), 6);
  }
  lookedAt = now;
  round = roundOfCollector();
}

/** So many units have run since the last look. */
export function noteRun(code: Code, more: number): void {
  if (more > 2000 && more < 1e6 && !leftovers.areExpected) notePace(more);
  work += (more * pace) / 1e6;
  noteLoss(code, (more * pace * terms[Term.Gain]) / 1e6);
}

export function noteLoss(code: Code, more: number): void {
  code.lost += more;
}

/** With what it takes to call it */
export function unitsOfCall(code: Code): number {
  return 0.5 + (code.way ||= Math.min(20 + (code.ops.length < 100 ? (code.ops.length * 11) >> 4 : usualWay(code)), 65535) & 0xffff);
}

export function unitsOfRound(code: Code, size: int): number {
  return Math.min(0.7 * size, Math.max(unitsOfCall(code), 60));
}

export function canAfford(times: number): boolean {
  return spent < 4 + (times * terms[Term.Share] * performance.now()) / 100;
}

/**
 * Most programs end soon. The longer one has been at work, the longer it is going to be.
 * One that keeps turning to other code is soon done with this.
 */
export function caution(): number {
  if (leftovers.areExpected) return 1;
  const now = performance.now();
  const age = 0.001 + work + (began === 0 ? 0 : now - began);
  const ofAll = 0.001 + (work * terms[Term.Gain] * 100) / (1.2 * priceOfAll);
  doubt = Math.min(doubt, Math.min(terms[Term.UnderWay] / age, terms[Term.OfAll] / ofAll) ** 4);
  const byShare = terms[Term.AtLeast] * 4 ** (spent / (4 + (terms[Term.Share] * now) / 100) - 0.5);
  const byNews = terms[Term.AtFirst] * Math.min(newsBy(now) / MANY_NEWS, (NEWS_COUNT_FOR / age) ** 2, 1);
  return Math.max(terms[Term.AtFirst] * doubt, Math.min(byShare, terms[Term.AtMost]), byNews) / 100;
}

/** How often to find that it could have more in place */
export function looksForMore(): number {
  return 13 * dearness * caution();
}

/** What has not run is left out. */
function listPrice(code: Code): number {
  let used = 1;
  for (let i = 0; i < code.caches.length; i++) if (code.caches[i].isUsed) used++;
  return 40.5 + (code.ops.length * (used + 0.5)) / (code.caches.length + 1.5);
}

/** It brings in megabytes of code. Beside copies that takes a share of the age. */
const forTheFirst = (): number => Math.max(terms[Term.ForTheFirst], leftovers.areExpected ? Math.min(terms[Term.ForTheFirst] * 0.04 * performance.now(), 2e4) : 0);

export function hasLostEnough(code: Code): boolean {
  if (code.lost < code.lostByNextLook) return false;
  const listed = Math.min(listPrice(code), 65535) & 0xffff;
  priceOfAll += listed - code.listedAt;
  code.listedAt = listed;
  const enough = caution() * (Math.max(0.7 * code.price, dearness * listed) + (began === 0 ? forTheFirst() : 0));
  code.lostByNextLook = Math.min(enough, 1.25 * code.lost);
  if (code.lost < enough) return false;
  code.lost = code.lostByNextLook = 0;
  return true;
}

/** In milliseconds */
export function noteSpent(cost: number): void {
  spent += cost;
}

export function noteMade(code: Code, since: number, cost: number, isRich: boolean): void {
  noteBreak();
  began ||= since;
  spent += cost;
  code.price = Math.min(cost * 1000, 65535) & 0xffff;
  if (!isRich) dearness += (Math.min(Math.max((cost * 1000) / listPrice(code), 0.5), 10) - dearness) / 4;
}
