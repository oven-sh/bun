"use dough";
// A thread that makes cloths and plaits while the program goes on.
import { alsoShared, atomicAdd, atomicExchange, getenv, isolate, processorsAtHand, sharedBytes } from "dough";
import type { Port } from "dough";
import { claimAmongThreads } from "../bun/net/processors.ts";
import helper from "./beside-thread.ts" with { type: "file" };
import { leftovers, shadowing } from "./index.ts";

export const enum Goods {
  /** It brings the table of how often each ticket has been asked for. */
  Nothing,
  Cloth,
  Plait,
  Braid,
}
export type Letter = { what: number; ticket: number; words: Int32Array; halves: Uint16Array; bytes: Uint8Array };
/**
 * The plan and what is `known` only come if it could not make the plait.
 * `wanted`: the nodes that are further constants, times two, plus one for a `Real`.
 */
export type Answer = {
  ticket: number;
  trouble: string;
  size: number;
  plan: Uint32Array;
  known: Uint8Array;
  exits: Uint16Array;
  wanted: Int32Array;
};

export function shortAnswer(trouble: string, size: int): Answer {
  const [plan, known, exits, wanted] = [new Uint32Array(0), new Uint8Array(0), new Uint16Array(0), new Int32Array(0)];
  return { ticket: 0, trouble, size, plan, known, exits, wanted };
}

export abstract class Order {
  ticket: u32 = 0;
  abstract receive(answer: Answer | null): void;
}

const TICKETS = 200;

class Helper {
  private end: Port<Letter, Answer> | null = isolate(helper);
  isReady = false;
  readonly asked = sharedBytes(4 * (TICKETS + 1));

  constructor() {
    const [words, halves] = [new Int32Array(0), new Uint16Array(0)];
    this.end!.send({ what: Goods.Nothing, ticket: 0, words, halves, bytes: alsoShared(this.asked) });
  }

  get port(): View<Port<Letter, Answer>> {
    return this.end!;
  }

  dismiss(): void {
    const end = this.end;
    this.end = null;
    end?.close();
  }
}

/** In units that have been woven here */
const startsAfter = (): int => (leftovers.areExpected ? 12000 : 1000);
const LONGEST_IDLE = 3000;
let help: Helper | null = null;
/** How many there have been */
export let helpersSoFar = 0;
const orders = new Map<int, Order>();
const tickets: u32[] = [];
let issued: u32 = 0;
let effort = 0;
let orderedAt: number = 0;
let claimedAt: number = -Infinity;
/** 0: never. From 1 on, for tests: all is ordered, and comes at each so manieth look. */
let looks: number = NaN;
let looked = 0;

const isFull = (): boolean => tickets.length === 0 && issued === TICKETS;

export const helping = {
  /** By the first thread, if it ends the process without waiting for others */
  isAllowed: false,
};

export function isTried(): boolean {
  if (looks !== looks && helping.isAllowed) looks = Number(getenv("DOUGH_BESIDE") ?? -1);
  return looks > 0;
}

export function mayBeHelped(): boolean {
  return helping.isAllowed && !shadowing.isOn && (isTried() || looks !== 0);
}

export function noteEffort(units: int): void {
  effort += units;
}

/** There is going to be much to do. */
export function expectEffort(): void {
  effort += startsAfter();
  isWorthOrdering(true);
}

export function isWorthOrdering(isLarge: boolean): boolean {
  const isWorthIt = isTried() || (isLarge && effort >= startsAfter() && helping.isAllowed);
  if (isWorthIt && help === null && looks < 0 && processorsAtHand() < 2) looks = 0;
  if (!isWorthIt || looks === 0 || shadowing.isOn || isFull()) return false;
  orderedAt = performance.now();
  if (orderedAt > claimedAt + 2) {
    claimedAt = orderedAt;
    claimAmongThreads();
  }
  if (help === null) helpersSoFar++;
  help ??= new Helper();
  help.isReady ||= (looks > 0 ? help.port.receive() : help.port.poll()) !== null;
  return help.isReady && !help.port.isLeft;
}

/** It is going to take orders again, or at last. */
export function isOverbooked(): boolean {
  return help !== null && looks < 0 && !shadowing.isOn && !help.port.isLeft && (isFull() || !help.isReady);
}

/** What `mayWait` is made after the rest, and first what has been asked for most. The helper is only roused for what `isPressing`. */
export function order(it: Order, letter: Own<Letter>, mayWait: boolean = false, isPressing: boolean = letter.what === Goods.Braid): void {
  letter.ticket = it.ticket = tickets.pop() ?? ++issued;
  orders.set(it.ticket, it);
  atomicExchange(help!.asked, 4 * it.ticket, 2, mayWait ? 0n : 1n << 30n);
  help!.port.send(letter);
  if (isPressing) help!.port.rouse();
}

export function askFor(ticket: u32): void {
  if (help !== null) atomicAdd(help.asked, 4 * ticket, 2, 1n);
}

export function collect(waits: boolean): void {
  if (waits && help !== null && !shadowing.isOn) help.isReady ||= help.port.receive() !== null;
  if (orders.size === 0 || shadowing.isOn || (!waits && looks > 0 && ++looked % looks !== 0)) return;
  if (waits || looks > 0) help!.port.rouse();
  while (orders.size > 0 && (waits || looks > 0 || help!.port.hasNews)) {
    const answer = help!.port.receive(), it = orders.get(answer === null ? [...orders.keys()][0] : answer.ticket | 0)!;
    orders.delete(it.ticket);
    it.receive(answer);
    tickets.push(it.ticket);
  }
}

/** What does ahead of time what may be needed */
export abstract class Assistant {
  abstract get usedAt(): number;
  abstract get threads(): int;
  abstract dismiss(): void;
}
export const assistants: Assistant[] = [];

/** Whether there have been some that were of no use for so many ms */
function dismissAssistants(idle: number): boolean {
  const all = shadowing.isOn ? [] : assistants.splice(0), now = performance.now();
  for (const it of all) now - it.usedAt < idle ? assistants.push(it) : it.dismiss();
  return assistants.length < all.length;
}

/** What is under way keeps alive what it is made for. */
export function collectWhatIsUnderWay(): void {
  if (orders.size > 0) collect(true);
}

/** It waits for it. */
export function hasAllThatIsOrdered(): boolean {
  collect(true);
  return !dismissAssistants(0);
}

export function countHelpers(): int {
  return assistants.reduce<int>((all, it) => all + it.threads, help === null || help.port.isLeft ? 0 : 1);
}

export function dismissHelper(): void {
  looks = 0;
  helping.isAllowed = false;
  help?.port.terminate();
  dismissAssistants(0);
}

/** Another one is started if there is much to do again. */
export function dismissIdleHelper(): void {
  dismissAssistants(LONGEST_IDLE / 3);
  if (help === null || orders.size > 0 || shadowing.isOn || performance.now() - orderedAt < LONGEST_IDLE) return;
  help.dismiss();
  help = null;
  effort = 0;
}
