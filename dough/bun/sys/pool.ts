"use dough";
// The threads that run errands
import { countIsolates, getenv, isolate, mostThreads } from "dough";
import type { Port } from "dough";
import { whenItRings } from "../net/bell.ts";
import { currentOwner, KeepAlive, loop, soon, Task } from "../net/poller.ts";
import type { Owner } from "../net/poller.ts";
import { callOff, files, giveUp, learnFrom, Op, perform } from "./errands.ts";
import type { Errand } from "./errands.ts";
import { pretence } from "./pretence.ts";
import runner from "./runner.ts" with { type: "file" };

const MOST = 8;
const MOST_LINES = 4;
const BATCH = 16;
const LONG_LINE = 2048;
const WORTH_A_LOOK = 65536;

export abstract class Client extends Task {
  errand: Errand | null = null;
  readonly owner: Owner | null = currentOwner();
  readonly keep = new KeepAlive();
  /** About how long it takes, if it waits for nothing but a disk, or else 0 */
  weight: int = 0;
  /** It keeps a processor busy. */
  isLong = false;
  /** That of the errand, while it is away */
  fd: i32 = -1;

  abstract done(errand: Own<Errand>): void;

  take(): Errand | null {
    const errand = this.errand;
    this.errand = null;
    return errand;
  }

  run(): void {
    const errand = this.take();
    loop.isWoken = true;
    if (errand !== null) this.done(errand);
  }

  dropped(): void {
    const errand = this.take();
    if (errand !== null) giveUp(errand);
  }
}

let reports = 0;

export class Runner {
  private readonly port: Port<Errand[], Errand[]> = isolate(runner);
  /** In the order in which they are served */
  readonly clients: Client[] = [];
  /** How many have left something here */
  guests: int = 0;
  load: int = 0;
  /** How many messages have not come back */
  sent: int = 0;
  lastReport = 0;
  private hasOnlyBrief = false;
  private unsent: Errand[] = [];
  private unsentLoad: int = 0;

  get hasNoThread(): boolean {
    return this.port.isOver;
  }

  get isLine(): boolean {
    return this.hasOnlyBrief && this.clients.length > 0;
  }

  get hasNews(): boolean {
    return this.port.hasNews;
  }

  dismiss(): void {
    this.port.terminate();
  }

  /** It is yet to be sent. */
  add(client: Client): void {
    const errand = client.take();
    if (errand === null) return;
    this.hasOnlyBrief = client.weight > 0 && (this.hasOnlyBrief || this.clients.length === 0);
    this.load += client.weight;
    this.unsentLoad += client.weight;
    this.clients.push(client);
    this.unsent.push(errand);
    if (this.unsentLoad >= BATCH / 2) this.send();
  }

  send(): void {
    if (this.unsent.length === 0) return;
    const none: Errand[] = [], all = this.unsent;
    this.unsent = none;
    this.unsentLoad = 0;
    this.sent++;
    this.port.expect();
    this.port.send(all);
  }

  give(client: Client): void {
    this.send();
    this.add(client);
    this.send();
  }

  wait(errand: Own<Errand>): Errand | null {
    this.send();
    this.collect(true);
    this.port.send([errand]);
    const all = this.port.receive();
    return all === null ? null : all.pop()!;
  }

  collect(waits: boolean = false): void {
    while (this.clients.length > this.unsent.length) {
      if (!waits) this.port.expect();
      const all = waits ? this.port.receive() : this.port.poll();
      if (all === null) return;
      this.sent--;
      this.lastReport = ++reports;
      for (const client of this.clients.splice(0, all.length)) {
        const errand = all.shift()!;
        const goesAgain = errand.tries && errand.op === Op.Write;
        learnFrom(errand);
        errand.tries &&= !goesAgain;
        client.errand = errand;
        this.load -= client.weight;
        client.weight = 0;
        if (goesAgain) {
          waiting.push(client);
          continue;
        }
        expectNoMore(client);
        soon(client, client.owner);
      }
    }
  }
}

const runners: Runner[] = [];
/** These only compute, and not for long. */
const hosts: Runner[] = [];
/** What is for them, while no more threads may work */
const held: [Runner, Client][] = [];
/** And what is for any of them */
const loose: Client[] = [];
/** How much has been added since it was shared out */
let looseBytes = 0;
let most = MOST;
let mostHosts = MOST;
let hasAsked = false;
let waiting: Client[] = [];
/** What is long, while there is as much of it under way as there are processors */
const queued: Client[] = [];
let longOnes = 0;
let next = 0;

function forgetForsaken(): void {
  for (const client of waiting.slice(next).concat(loose)) {
    if (client.owner?.isStopped !== true) continue;
    callOff(client.take());
    expectNoMore(client);
  }
  waiting = waiting.slice(next).filter(client => client.errand !== null);
  next = 0;
}

function doWithoutThreads(): void {
  "use gate";
  while (next < waiting.length) {
    const client = waiting[next++], errand = client.take();
    expectNoMore(client);
    if (errand !== null) runHere(errand, client);
  }
}

/** Whether there are any to be had */
function mayHaveThreads(): boolean {
  if (isAlone || pretence.isOn || whenItRings(collecting) < 0) return false;
  if (hasAsked) return true;
  hasAsked = true;
  try {
    const asked = Number(getenv("UV_THREADPOOL_SIZE"));
    if (asked >= 2 && asked < MOST) most = asked | 0;
  } catch {}
  mostHosts = mostThreads() > 1 ? Math.min(mostThreads(), most) : most;
  return true;
}

function mayCompute(): boolean {
  return most === MOST || runners.concat(hosts).filter(r => r.clients.length > 0).length < most;
}

/** In shares that get smaller, so that they finish together */
function shareOut(): void {
  looseBytes = 0;
  for (const depth of [1, 2] as const) {
    for (const h of hosts) {
      if (h.sent >= depth || loose.length === 0 || (h.sent === 0 && !mayCompute())) continue;
      for (const client of loose.splice(0, Math.min(Math.trunc(loose.length / (3 * hosts.length)) + 1, BATCH))) h.add(client);
      h.send();
    }
  }
}

/** More lines than processors get in each other's way. */
function wantsThread(): boolean {
  if (next >= waiting.length) return false;
  return waiting[next].weight === 0 || runners.reduce<int>((lines, r) => lines + (r.isLine ? 1 : 0), 0) < Math.min(mostHosts, MOST_LINES);
}

/** The system tends to wake this thread where the first to report has been at work, and to wake that one there again, in its way. */
function lastToRest(): Runner | null {
  let best: Runner | null = null;
  for (const r of runners) if (r.clients.length === 0 && (best === null || r.lastReport > best.lastReport)) best = r;
  return best;
}

function handOut(): void {
  if (loop.owners !== null) forgetForsaken();
  while (held.length > 0 && mayCompute()) {
    const [host, client] = held.shift()!;
    host.give(client);
  }
  if (loose.length > 0) shareOut();
  for (let r = lastToRest(); r !== null && wantsThread(); r = lastToRest()) r.give(waiting[next++]);
  while (runners.length < most && wantsThread()) {
    const r = new Runner();
    if (r.hasNoThread) {
      if (runners.length === 0) doWithoutThreads();
      break;
    }
    runners.push(r);
    r.give(waiting[next++]);
  }
  for (const r of runners) {
    while (next < waiting.length && r.isLine && r.load < LONG_LINE) waiting[next].weight > 0 ? r.add(waiting[next++]) : r.give(waiting[next++]);
    r.send();
  }
  if (next < waiting.length && next < 1024) return;
  waiting = waiting.slice(next);
  next = 0;
}

class Collecting extends Task {
  run(): void {
    "use alone";
    for (const r of runners) r.collect();
    for (const h of hosts) h.collect();
    if (next < waiting.length || held.length + loose.length > 0) handOut();
  }
}
const collecting = new Collecting();

export function isQuiet(): boolean {
  return loop.errands === 0;
}

export function hasOnlyIdleThreads(others: int): boolean {
  return loop.errands === 0 && countIsolates() === runners.length + hosts.length + others && hosts.every(h => h.guests === 0);
}

let isAlone = false;

/** In a copy of the process, which does not have them. */
export function goWithoutRunners(): void {
  isAlone = true;
}

/** Not while they are at work */
export function dismissRunners(): boolean {
  if (loop.errands > 0 || hosts.some(h => h.guests > 0)) return false;
  for (const r of runners.splice(0).concat(hosts.splice(0))) r.dismiss();
  return true;
}

/** The client hears of it in a later turn of the loop. */
export function report(errand: Own<Errand>, client: Client): void {
  client.errand = errand;
  soon(client, client.owner);
}

export function runHere(errand: Own<Errand>, client: Client): void {
  "use alone";
  perform(errand);
  report(errand, client);
}

/** How many errands are away, by the number that they use */
const users = new Map<i32, int>();
let last: Client[] = [];

export function isInUse(fd: i32): boolean {
  return users.has(fd);
}

function expect(errand: Own<Errand>, client: Client, fd: i32 = errand.fd): void {
  client.fd = fd;
  if (fd >= 0) users.set(fd, (users.get(fd) ?? 0) + 1);
  client.errand = errand;
  client.keep.set(true);
  loop.errands++;
}

function expectNoMore(client: Client): void {
  const fd = client.fd, left = (users.get(fd) ?? 0) - 1;
  client.keep.set(false);
  loop.errands--;
  if (client.isLong) queued.length > 0 ? waiting.push(queued.shift()!) : longOnes--;
  client.isLong = false;
  if (left > 0) users.set(fd, left);
  if (left !== 0) return;
  users.delete(fd);
  if (last.length === 0) return;
  waiting.push(...last.filter(each => each.errand?.fd === fd));
  last = last.filter(each => each.errand?.fd !== fd);
}

/** When the others are back that use its number. They have to be sure to come back. */
export function runLast(errand: Own<Errand>, client: Client): void {
  expect(errand, client, -1);
  last.push(client);
}

export function runElsewhere(errand: Own<Errand>, client: Client): void {
  "use alone";
  if (!mayHaveThreads()) return runHere(errand, client);
  expect(errand, client);
  waiting.push(client);
  if (runners.length === most && lastToRest() === null) for (const r of runners) if (r.hasNews) r.collect();
  handOut();
}

export function computeAtLength(errand: Own<Errand>, client: Client): void {
  "use alone";
  if (!mayHaveThreads()) return runHere(errand, client);
  expect(errand, client);
  client.isLong = true;
  if (longOnes === mostHosts) return void queued.push(client);
  longOnes++;
  waiting.push(client);
  handOut();
}

/** The more often one has been missed, the less it takes. */
let worthAThread = 4 * BATCH;

function findLine(): Runner | null {
  let best: Runner | null = null, lines = 0, enough = worthAThread;
  for (const r of runners) {
    if ((r.load >= BATCH || !r.isLine) && r.hasNews) r.collect();
    if (r.clients.length === 0) enough = BATCH;
    if (!r.isLine) continue;
    lines++;
    if (best === null || Math.trunc(r.load / BATCH) < Math.trunc(best.load / BATCH)) best = r;
  }
  if (best === null || next < waiting.length) return null;
  return best.load < (lines < Math.min(mostHosts, MOST_LINES) ? enough : LONG_LINE) ? best : null;
}

class Sending extends Task {
  isDue = false;

  run(): void {
    this.isDue = false;
    if (worthAThread > BATCH && runners.some(r => r.load > BATCH)) worthAThread -= BATCH >> 1;
    for (const r of runners) r.send();
    for (const h of hosts) h.send();
    if (loose.length > 0) handOut();
  }
}
const sending = new Sending();

function sendSoon(): void {
  if (!sending.isDue) soon(sending, null);
  sending.isDue = true;
}

/** Behind its like, which is quicker than to wake a thread. What `mayLinger` goes with others, at the end of the turn at the latest. */
export function runBriefly(errand: Own<Errand>, client: Client, mayLinger: boolean = false): void {
  const line = mayHaveThreads() ? findLine() : null;
  client.weight = errand.op === Op.Copy ? 6 : errand.op <= Op.WriteFile ? 3 : 1;
  if (errand.op === Op.List) client.weight = errand.how === 0 ? Math.min(3 + (files.listed >> 3), BATCH) : BATCH;
  if (errand.op === Op.Write) client.weight = 2 + (errand.count >> 14);
  if (errand.op === Op.WriteFile && (errand.how & 0o1000) !== 0) client.weight += 3;
  if (errand.op === Op.WriteFile) client.weight += Math.min(Math.max(errand.to - errand.from, errand.text.length) >> 14, BATCH);
  if (errand.op <= Op.ReadPart) client.weight += Math.min(files.usual >> 14, BATCH);
  if (line === null) return runElsewhere(errand, client);
  expect(errand, client);
  if (!mayLinger) return line.give(client);
  line.add(client);
  sendSoon();
}

/** The one that has least to do */
export function findHost(): Runner | null {
  if (!mayHaveThreads()) return null;
  let best: Runner | null = null;
  for (const h of hosts) if (best === null || h.guests + h.clients.length < best.guests + best.clients.length) best = h;
  if (best !== null && (best.guests + best.clients.length === 0 || hosts.length === mostHosts)) return best;
  const made = new Runner();
  if (made.hasNoThread) return best;
  hosts.push(made);
  return made;
}

export function runAt(host: Runner, errand: Own<Errand>, client: Client): void {
  expect(errand, client);
  if (held.length > 0 || !mayCompute()) held.push([host, client]);
  else if (host.sent === 0) host.give(client);
  else host.add(client), sendSoon();
}

function sizeOf(errand: Errand): int {
  let size = errand.bytes.length + errand.to - errand.from;
  if (errand.job !== null) for (const part of errand.job.parts) size += part.length;
  return size;
}

export function compute(errand: Own<Errand>, client: Client): void {
  const host = hosts.find(h => h.sent === 0) ?? findHost();
  if (host === null) return runHere(errand, client);
  if (host.sent === 0 && mayHaveThreads()) return runAt(host, errand, client);
  looseBytes += sizeOf(errand) + (WORTH_A_LOOK >> 4);
  expect(errand, client);
  loose.push(client);
  sendSoon();
  if (looseBytes < WORTH_A_LOOK) return;
  for (const h of hosts) if (h.hasNews) h.collect();
  shareOut();
}

export function waitAt(host: Runner, errand: Own<Errand>): Errand | null {
  const done = host.wait(errand);
  handOut();
  return done;
}
