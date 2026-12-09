"use dough";
// What a program that others wait for gets done decides about its addition
import { cycles, getenv, heapMade } from "dough";
import { writeFileSync } from "node:fs";
import { abandonCopies, areSomeFitted, generations, linesIn, noteAllOut, observing, processorTime, restoreCopies, shadowing, withholdCopies } from "./index.ts";
import { name, stampInUse, succeeds, tell, trial } from "./tier-places.ts";

/** The addition that has been judged last, what has come of it, whether it lacks much, how many have been ordered, ms for an event with it, ms and bytes without */
const SERVED = ".served";
const LOST = "lost";
const KEPT = "kept";

let verdict = "";
let isLacking = false;
let orders = 0;
let judgedAt: number = 0;
const MOST_ORDERS = 3;
const then = { alone: 0 as number, made: 0 as number };

function note(): void {
  if (trial === 0) succeeds(() => writeFileSync(name + SERVED, [stampInUse, verdict, isLacking, orders, judgedAt, then.alone, then.made].join("\t")));
}

let hasGuests = false;

/** Whether there is something to be learnt. What has no guests comes to an end, and has been timed. */
export function beginToJudge(areGuests: boolean): boolean {
  hasGuests = areGuests;
  usual = 0;
  const [stamp, found, lacks, ordered, cost, costAlone, made] = [...(linesIn(name + SERVED).at(0) ?? "").split("\t"), "", "", "", "", "", ""];
  then.alone = Number(costAlone);
  then.made = Number(made);
  if (stamp === stampInUse) [verdict, isLacking, judgedAt] = [found, lacks === "true", Number(cost)];
  orders = generations.current === 0 ? 0 : Number(ordered) | 0;
  noteChange();
  const isUnfit = hasGuests && areSomeFitted && verdict !== KEPT;
  if (isUnfit || verdict === LOST) goOnAlone();
  return generations.current === 0 || (orders < MOST_ORDERS && (lacks === "" || isUnfit || isLacking));
}

/** In ms of a processor */
const UNTIL_SETTLED = Number(getenv("DOUGH_UNTIL_SETTLED") ?? 1000);
const STRETCH = Number(getenv("DOUGH_STRETCH") ?? 240);
const FEWEST_EVENTS = 200;
const FEWEST_STRETCHES = 6;
const MOST_STRETCHES = 20;

let isAside = false;
let settlesAt: number = 0;
const began = { busy: -1 as number, events: 0, here: 0 as number, at: 0 as number, cycles: 0 as number, working: 0 as number, waiting: 0 as number };
const since = { made: 0 as number, events: 0 };
const costs: number[] = [];

/** It takes a while until what is measured says anything. */
export function noteChange(): void {
  settlesAt = processorTime() + UNTIL_SETTLED;
  began.busy = -1;
  costs.length = 0;
  shadowing.measure(!hasAbandoned && orders + generations.current > 0);
}

/** Whatever else the machine is doing only adds to it. */
function leastOf(some: number[]): number {
  const [least, next] = [...some].sort((a, b) => a - b);
  return (least + next) / 2;
}

function beginToWeigh(events: int): void {
  since.made = heapMade();
  since.events = events;
}

function madeForAnEvent(): number {
  return (heapMade() - since.made) / Math.max(shadowing.events() - since.events, 1);
}

/** The kernel has the same to do with copies and without, and how long it takes over it changes by itself. */
function outsideKernel(busy: number): number {
  const all = cycles() - began.cycles, awake = all - (shadowing.away(true) - began.waiting), own = awake - (shadowing.away(false) - began.working);
  const here = processorTime(true) - began.here;
  return Math.max(busy - here, 0) + (own / awake) * Math.min(here, (awake / all) * (performance.now() - began.at));
}

/** For an event, once it has stopped getting less */
function measure(): number {
  const busy = processorTime(), events = shadowing.events();
  if (events < began.events) began.busy = -1;
  if (busy < settlesAt || observing.isOn) return 0;
  if (began.busy >= 0 && (busy - began.busy < STRETCH || events - began.events < Math.max(FEWEST_EVENTS / ((busy - began.busy) / STRETCH) ** 2, 8))) return 0;
  if (began.busy >= 0) costs.push(outsideKernel(busy - began.busy) / (events - began.events));
  else beginToWeigh(events);
  began.busy = busy;
  began.events = events;
  [began.here, began.at, began.cycles, began.working, began.waiting] = [processorTime(true), performance.now(), cycles(), shadowing.away(false), shadowing.away(true)];
  if (costs.length < (isAside ? 2 : 1) * FEWEST_STRETCHES) return 0;
  const least = leastOf(costs), isEnough = costs.length === MOST_STRETCHES || least > 0.98 * leastOf(costs.slice(0, -4));
  if (costs.length === MOST_STRETCHES) costs.shift();
  return isEnough ? least : 0;
}

/** So many times as much as without, where plaits have not had long, and as it used to be */
const WORSE = Number(getenv("DOUGH_WORSE") ?? 0.97);
const OTHER_THAN_USUAL = 1.25;
const LITTLE_LEFT = 0.15;

/** What has been measured in another run, or long ago, says less. */
let alone: number = 0;
let usual: number = 0;
let withCopies: number = 0;
let hasAbandoned = false;
let triedAt: number = 0;

export function knowsCost(): boolean {
  return alone > 0;
}

export function isOnTrial(): boolean {
  return isAside;
}

/** An addition is being ordered that knows what it does for others. */
export function noteStudy(): void {
  if (orders++ + generations.current === 0) alone = then.alone = 0;
  note();
  noteChange();
}

export function judge(partWithoutCopies: number): void {
  const cost = hasAbandoned ? 0 : measure();
  if (cost === 0) return;
  if (isAside) return decide(cost);
  if (generations.current === 0) return noteAlone(cost);
  if (usual > 0 && (cost < OTHER_THAN_USUAL * usual || processorTime() < 4 * triedAt)) return;
  tell("an event takes " + (1000 * cost).toFixed(1) + " us, and took " + (1000 * (usual || alone)).toFixed(1));
  const isAsJudged = verdict === KEPT && (isLacking || partWithoutCopies <= LITTLE_LEFT || cost < OTHER_THAN_USUAL * judgedAt);
  isLacking = partWithoutCopies > LITTLE_LEFT;
  if (usual === 0 && (isAsJudged || (alone > 0 ? cost < Math.min(WORSE, 1) * alone : isFarBelowThen(cost)))) return keep(cost);
  if (!areSomeFitted) return tryAlone(cost);
  // Other code is slow with fitted objects, so that a trial would say nothing.
  if (usual === 0 && (alone > 0 || hasGuests)) lose();
  else usual = Infinity;
}

function noteAlone(cost: number): void {
  const isFirst = alone === 0;
  then.alone = alone = cost;
  then.made = madeForAnEvent();
  if (isFirst && orders > 0) note();
}

/** What is made for an event tells whether there is the same to do. */
function isFarBelowThen(cost: number): boolean {
  const part = madeForAnEvent() / then.made;
  return verdict === "" && cost < 0.85 * then.alone && part > 0.6 && part < 1.3;
}

function lose(): void {
  verdict = LOST;
  note();
  goOnAlone();
}

function keep(cost: number): void {
  if (verdict !== KEPT || usual > 0) judgedAt = cost;
  verdict = KEPT;
  usual = cost;
  triedAt = processorTime();
  note();
}

export function tryAlone(cost: number): void {
  tell("tries without copies");
  withCopies = cost;
  isAside = true;
  withholdCopies();
  noteChange();
}

export function decide(cost: number): void {
  tell("an event takes " + (1000 * cost).toFixed(1) + " us without copies");
  isAside = false;
  if (withCopies > WORSE * cost) return lose();
  tell("has them back");
  keep(withCopies);
  restoreCopies();
  noteChange();
}

export function goOnAlone(): void {
  if (hasAbandoned) return;
  tell("abandons the copies");
  hasAbandoned = true;
  shadowing.measure(false);
  isAside = false;
  noteAllOut();
  abandonCopies();
}
