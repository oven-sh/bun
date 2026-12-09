"use dough";
import { collectGarbage, detached, getenv, sys } from "dough";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { Lines, serveLines } from "../bun/net/lines.ts";
import { lap, resetLaps, tellLaps } from "../compiler/clock.ts";
import { Fn, SLOTS } from "../compiler/ir.ts";
import { Piece } from "../compiler/pieces.ts";
import { Program } from "../compiler/program.ts";
import { Form, TINY } from "../compiler/specialize.ts";
import { makeAccessors, makeFiller, makeTable } from "../compiler/tables.ts";
import { byCode, byId, compileMadeUp, gone, Guest, ignoringErrors, isCrowded, LARGE, layouts, Legend, made } from "./aot.ts";
import { bitFor, calls, fitting, lieAbout, madeUpAmong, noted, readProfile, readSymbols, refused, relied, start, tables, typeHeld, unwatched, watched } from "./aot.ts";
import { load, processorsInAll } from "./aot-load.ts";
import { alertTranslator, alone, Batch, bury, Client, divide, hasTranslator, lineUp, NOT_YET, Past, Plan, sumOf, tells, Tools, translate, Tuning } from "./aot-batches.ts";
import { finder } from "./aot-finder.ts";
import { Site, upTo } from "./aot-fitting.ts";
import { Family, Layout } from "./aot-layouts.ts";
import { admission } from "./aot-admission.ts";
import * as E from "./index.ts";

const DEEPEST = 8;

function isCalled(g: Guest): boolean {
  return g.hasRun() && !g.isModule() && g.calls >= 3;
}

/** Serves a program while it runs. What has been given a number keeps it. */
export class Session {
  private readonly clients = new Map<int, Client>();
  private readonly legend = new Legend("", true);
  private clock = 0;
  private readonly scale: number;
  private readonly abandoned = new Set<int>();

  constructor(
    private directory: string,
    private program: Lines,
    /** For tests: unless it is 0, little is made at a time, whether it is worth it or not, and if it is odd, from false profiles. */
    private readonly trial: int,
    private tuning: Tuning,
  ) {
    this.scale = trial === 0 ? 1 : 0;
    this.isOnTrial = trial % 4 === 1;
  }

  /** The program has good code of its own. Only its scout gets the copies, until it is known whether they are better. */
  private isOnTrial: boolean;
  private plans: Plan[] = [];
  private names = 0;
  private launched = 0;
  /** How often the program has been asked for news, and how often when it wrote the last. */
  private asked = 0;
  private answered = 0;
  private hasNews = false;
  private readonly news: string[] = [];

  /** What has been planned again is kept for the programs to come. */
  stay(path: string, t: Tools): void {
    if (this.trial > 0) return this.serve(t);
    detached(0, () => this.serve(t));
    this.program.close();
    admission.giveUp();
    const serve = (from: Lines): void => {
      const [directory, ...more] = admission.admit(from.next(true) ?? "", from).split("\t");
      if (directory === "") return;
      this.directory = directory;
      this.program = from;
      this.tuning = new Tuning(more.find(each => each.startsWith("--tune="))?.slice(7) ?? "");
      load.forget();
      this.mayScout = true;
      E.recallOutlines(this.outlines());
      this.serve(t);
    };
    using other = Lines.to(path);
    if (other !== null) process.exit(0);
    E.remove(path);
    collectGarbage();
    serveLines(path, -1, serve, (1000 * Number(getenv("DOUGH_STAY") ?? 60)) | 0);
    E.remove(path);
    process.exit(0);
  }

  /** Where the program keeps them. */
  outlines(): string {
    return this.directory.slice(0, this.directory.lastIndexOf(".")) + ".outlines";
  }

  awaitRoom(isUrgent: boolean): void {
    if (this.trial > 0) return;
    if (this.mayScout && !this.isBetweenScouts && !admission.admitsScout()) this.doWithoutScout();
    load.awaitRoom(this.program, this.tuning.brevity, isUrgent, () => this.doWithoutScout());
  }

  private mayScout = true;
  private isBetweenScouts = false;
  private servesFrom: number = 0;

  private doWithoutScout(): void {
    if (this.mayScout) this.say("alone ");
    this.mayScout = false;
    admission.dismissScout();
  }

  serve(t: Tools): void {
    finder.catchUp();
    fitting.isLate = true;
    if (tells) console.error(`serves from ${performance.now().toFixed(0)}`);
    this.busySince = this.servesFrom = performance.now();
    this.processors = processorsInAll();
    this.most = Math.min(t.workers.count, Math.max(this.processors - 1, 1));
    this.awaitRoom(true);
    if (tells && load.isFull) console.error(`full at ${performance.now().toFixed(0)}`);
    if (!load.isFull) alertTranslator();
    this.goOn(t);
  }

  /** The time of the turn, for all that is decided. */
  private now: number = 0;

  private listen(): string[] {
    const lines: string[] = [];
    if (this.queue.length === 0) for (let line = this.program.next(false); line !== null; line = this.program.next(false)) lines.push(line);
    return lines;
  }

  private lookAtBatches(waits: boolean): string {
    return this.underWay().map(b => b.look(waits)).join("");
  }

  private pathOf(news: string): string {
    return this.directory + "/" + news.slice(5) + ".profile";
  }

  private goOn(t: Tools): void {
    for (let lines = this.listen(); !this.program.isClosed; lines = this.listen()) {
      this.now = performance.now();
      if (this.trial === 0) this.noteLoad();
      if (this.trial === 0 && !this.deliver(this.lookAtBatches(false), null)) break;
      for (const line of lines) this.hear(line, t);
      if (this.hasNews && this.launch(t)) continue;
      const isUndecided = this.trial === 0 && (this.isListening() || fitting.waiting.size > 0 || fitting.mayLearn || this.plans.some(plan => !plan.isSent));
      const isCurious = isUndecided || (this.trial === 0 && this.isHeldUp && this.wasBrief);
      const age = this.now - this.readAt;
      if (load.isFull ? age >= 10 * this.tuning.pulse : this.idle(t) > 0 || (isCurious && age >= this.tuning.pulse)) this.askForNews();
      this.hasNews = isUndecided;
      this.rest(isUndecided || (isCurious && this.isHeldUp));
    }
    for (const b of this.underWay()) b.stop();
    if (getenv("DOUGH_KEEP") !== undefined) process.exit(0);
    renameSync(this.directory, this.directory + ".gone");
    start("/bin/rm", ["-rf", this.directory + ".gone"], []);
    process.exit(0);
  }

  /** If no processor is idle, there is one batch at a time, which takes its share, for what has cost the program more than that will. */
  private noteLoad(): void {
    if (load.scouts === 0 && !this.isBetweenScouts && this.now - this.servesFrom > 2000) this.doWithoutScout();
    load.workers = this.running();
    if (!load.measure()) return;
    if (tells) console.error(`${load.isFull ? "full" : "free"} at ${this.now.toFixed(0)}`);
    this.hasNews = true;
    load.claimShare();
    if (load.isFull) this.doWithoutScout();
    if (load.isFull) this.callOff(this.plans, () => true);
  }

  private paysFor(c: Client): boolean {
    return !load.isFull || c.owed >= this.tuning.price * this.cost(c);
  }

  /** The program needs a processor too. */
  private most = 1;
  private processors = 1;

  private rest(isShort: boolean): void {
    const listens = this.queue.length === 0;
    const words = this.underWay().flatMap(b => [this.trial === 0 ? b.number : -1, 1]);
    const awaited = new Int32Array([this.program.number, listens ? 1 : 0, ...words]);
    if (!this.program.isClosed) sys.pollNumbers(awaited, isShort ? this.tuning.pulse | 0 : load.isFull || words.length > 0 || (this.mayScout && !this.isBetweenScouts && this.trial === 0) ? 250 : -1);
    if (!listens && awaited[1] !== 0) this.program.close();
  }

  private say(line: string): void {
    this.program.send(line);
  }

  private underWay(): Batch[] {
    return this.plans.flatMap(plan => plan.batches.slice());
  }

  private workers(t: Tools): int {
    if (load.isFull) return 1;
    return this.tuning.workers > 0 ? this.tuning.workers | 0 : Math.min(this.most, Math.max(this.processors - 1 - load.scouts, 1), load.room) | 0;
  }

  private idle(t: Tools): int {
    return this.workers(t) - this.running();
  }

  private running(): int {
    return this.underWay().filter(b => b.following === 0 && !b.isOver && !b.isStopped && (b.delivery === 0 || b.clients.length > 0)).length;
  }

  private hear(line: string, t: Tools): void {
    if (line.startsWith("file ")) return finder.open(line.slice(5));
    if (line.startsWith("code ")) return void finder.find(line.slice(5));
    if (line === "scout" || line === "anew") load.scouts = Number(line === "scout") | 0;
    if (line === "scout" || line === "anew") this.isBetweenScouts = line === "anew";
    if (line === "anew") admission.dismissScout();
    if (line === "scout" && this.trial === 0 && !(this.mayScout && admission.admitsScout())) this.doWithoutScout();
    if (line === "trial" || line === "tried" || line === "anew") this.isOnTrial = line === "trial";
    if (line === "tried") this.hasNews = this.hasChanged = true;
    if (["rest", "watch", "scout"].includes(line)) this.isHeard = line !== "rest";
    if (["rest", "watch", "scout", "trial", "tried"].includes(line)) return;
    if (line.startsWith("broken ")) return this.hearOfBroken(line);
    if (line === "anew") return this.clients.forEach(c => c.keepWhatWasSaid());
    const name = line.slice(5);
    const began = performance.now();
    this.answered = this.asked;
    this.isOnTrial &&= this.trial === 0 || this.answered < 5;
    this.read(this.pathOf(line));
    this.hasNews = this.trial === 0;
    if (tells && performance.now() - began > 10) console.error(`news ${name}: ${(performance.now() - began).toFixed(0)} ms`);
    const held = this.trial > 0 && this.launch(t) && this.trial % 3 === 0 ? (this.underWay().at(-1) ?? null) : null;
    if (this.trial > 0 && !this.deliver(this.lookAtBatches(true), held)) return this.program.close();
    this.isHeldUp = true;
    if (this.trial > 0) this.askForNews();
  }

  /** The program is ahead of its scout. */
  private hearOfBroken(line: string): void {
    this.clock++;
    this.noteBroken(line.split(" ").slice(1).map<int>(n => Number(n) | 0));
    this.hasNews = this.trial === 0;
  }

  private noteBroken(promises: int[]): void {
    for (const promise of promises) gone.add(promise);
    for (const promise of promises) this.reliers.get(promise)?.forEach(each => void (each.newsAt = this.clock));
  }

  /** The program writes no more until it is told to. */
  private isHeldUp = false;

  private askForNews(): void {
    if (!this.isHeldUp) return;
    this.say("read ");
    this.asked++;
    this.isHeldUp = false;
  }

  /** Plans in their order, copies as they come, except for those that are `held`. False if something is missing that all else needs. */
  private deliver(ends: string, held: Batch | null): boolean {
    this.underWay().forEach((b, i) => void (b.hasJustEnded(ends[i]) && (this.hasNews = this.trial === 0)));
    bury();
    const lines: string[] = [];
    const late: string[] = [];
    let isNearEnd = false;
    for (const plan of this.plans) {
      const isDone = (b: Batch): boolean => b.isOver && b !== held;
      const isFirst = plan.addsStages && !plan.isSent;
      if (isFirst && plan.batches[0].hasFailed) return false;
      if (plan.isHeld && !plan.isSent && (plan.missing > 0 || !plan.batches.every(isDone))) break;
      const lacking = plan.isHeld && !plan.isSent ? plan.batches.findIndex(b => b.hasFailed || b.isStopped) : -1;
      for (const b of lacking < 0 ? [] : plan.batches.slice(lacking + 1)) if (!b.hasFailed) b.hasFailed = b.isCalledOff = true;
      const to = plan.isSent && this.trial > 0 ? late : lines;
      if (!plan.isSent && !plan.addsStages) to.push("plan " + plan.name);
      plan.batches.filter(isDone).forEach((b, i) => {
        for (const c of b.clients) if (c.madeIn === b.delivery) c.copiesSentAt = this.asked;
        const left = b.clients.filter(c => b.hasFailed && c.madeIn === b.delivery);
        for (const c of left) c.isUrgent = b.isCalledOff || (++c.failures === 1 && b.clients.length > 1);
        if (b.hasFailed && !b.isStopped && tells) console.error("failed: " + b.name + " " + b.clients.map(c => byId.get(c.id)!.code.name).join());
        if (b.hasFailed || b.isStopped) return;
        for (const c of b.clients) c.isServed = true;
        for (const c of b.clients) c.servedAt = Math.min(c.servedAt, this.now);
        for (const c of b.clients) c.owed = 0;
        if (b.delivery === 0) return void to.push("others " + b.name);
        to.push("load " + b.name);
        isNearEnd ||= b.following <= this.tuning.ahead;
        if (isFirst && i === 0) to.push("plan " + plan.name);
        to.push("copies " + b.name);
        for (const line of readFileSync(b.name + ".report", "utf8").split("\n")) this.learn(line, b.delivery);
      });
      if (!plan.isSent) for (const c of plan.renewed) if (--c.plansUnderWay === 0) c.needsSentAt = this.asked;
      plan.isSent = true;
      const left = plan.batches.filter(b => !isDone(b));
      plan.batches.length = 0;
      plan.batches.push(...left);
    }
    this.plans = this.plans.filter(plan => !plan.isSent || plan.batches.length + plan.missing > 0);
    lines.push(...late);
    if (lines.length > 0) this.say(lines.join("\n"));
    if (isNearEnd && this.trial === 0) this.askForNews();
    return true;
  }

  // ── reading ──

  private client(id: int): Client {
    if (!this.clients.has(id)) this.clients.set(id, new Client(id));
    return this.clients.get(id)!;
  }

  private readonly owners = new Map<string, int>();
  private editions = 0;

  private newGuest(c: Client, code: E.Code, fingerprint: string): Guest {
    const g = new Guest(code);
    g.id = c.id;
    g.edition = ++this.editions;
    g.fingerprint = fingerprint;
    byId.get(c.id)?.sites.forEach((site, pc) => void g.sites.set(pc, site));
    c.fresh?.sites.forEach((site, pc) => void g.sites.set(pc, site));
    byId.get(c.id)?.passOnTo(g);
    if (byId.get(c.id)?.isPlanned !== true) this.prefer(g);
    for (const past of this.past) this.recall(g, past.about(fingerprint), past.legend);
    for (const lines of c.earlier) this.recall(g, lines, this.legend);
    return (c.fresh = g);
  }

  private recall(g: Guest, lines: string[], legend: Legend): void {
    const guests = new Map<string, Guest>([[g.fingerprint, g]]);
    readSymbols(lines, guests);
    readProfile(lines, guests, false, legend);
  }

  private past: Past[] = [];

  /** The program has loaded an addition that has been planned for these. */
  inherit(all: Guest[], hasCopies: (g: Guest) => boolean, contents: string[], past: Own<Past[]>): void {
    this.past = past;
    this.clock++;
    for (const g of all) this.legend.guests.set(g.id, g);
    for (const g of all) this.owners.set(g.fingerprint, g.id);
    for (const g of all) {
      const c = this.client(g.id);
      this.counted.set(g.id, this.usesIn(g));
      g.hasCopy = hasCopies(g);
      c.isGuessed = g.isForeseen;
      c.isGood = g.hasCopy && !c.isGuessed;
      g.fn = null;
      c.madeAt = g.hasCopy ? this.clock : 0;
      c.hasEntry = c.isServed = g.hasCopy;
      c.canBeEntered = g.reentries().length > 0;
      c.slot = g.direct;
      c.convention = g.convention();
      c.signature = g.signature.slice();
      if (g.direct !== null) this.callees.set(g.direct.slot, c);
      if (g.direct !== null) this.filled.add(g.direct.slot);
      this.noteChanges(g);
    }
    for (const line of contents) this.learn(line, 0);
    for (const f of layouts.all()) for (const l of f.inOrder) l.staysLoose = l.stage === 0 && (l.parent !== null || f.ancestry !== this.ofLiterals);
    layouts.news();
  }

  /** What copies assign to without telling. */
  private noteChanges(g: Guest): void {
    for (const [pc, v] of g.code.at.changes) if (!watched.has(v) && g.wasExecuted(pc)) unwatched.add(v);
  }

  /** To be planned once more, from the same profile. */
  private refresh(c: Client): void {
    if (c.fresh !== null) return;
    const old = byId.get(c.id)!;
    this.recall(this.newGuest(c, old.code, old.fingerprint), alone(c.lines, c.details), this.legend);
  }

  private read(path: string): void {
    this.clock++;
    this.news.push(path);
    const text = readFileSync(path, "utf8"), lines = text.split("\n");
    this.wasBrief = text.length < this.tuning.brief;
    for (const line of madeUpAmong(lines)) ignoringErrors(() => void compileMadeUp(line));
    const guests = new Map<string, Guest>();
    for (let i = 0; lines[i] !== ""; i += 7) {
      const [id, fingerprint] = [parseInt(lines[i]) | 0, lines[i].slice(lines[i].indexOf(" ") + 1)];
      const code = finder.find(fingerprint);
      if (code === undefined || (this.owners.get(fingerprint) ?? id) !== id) {
        lines[i] = id + " ";
        continue;
      }
      this.owners.set(fingerprint, id);
      const c = this.client(id);
      c.lines = lines.slice(i, i + 7);
      c.details = [];
      guests.set(fingerprint, this.newGuest(c, code, fingerprint));
    }
    readSymbols(lines, guests);
    readProfile(lines, guests, true, this.legend);
    if (this.trial % 2 === 1) for (const g of guests.values()) lieAbout(g, this.trial + this.clock);
    for (const g of guests.values()) this.noteUses(g);
    this.hasChanged ||= guests.size > 0;
    const passed = this.now - this.readAt;
    const fades = this.isHeard ? 0.5 ** (passed / 500) : 1;
    this.readAt = this.now;
    this.firstReadAt ||= this.readAt;
    for (const c of this.clients.values()) c.work *= fades;
    for (const line of lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP))) {
      const all = line.split(" ").map(n => Number(n));
      const c = this.clients.get(all.length > 1 ? all[1] | 0 : 0);
      if (line[0] === "B") this.noteBroken(all.slice(1).map<int>(n => n | 0));
      if (line[0] === "h") this.noteChange(this.legend.layouts.get(all[1] | 0));
      if (line[0] === "b") for (const n of all.slice(4)) this.noteChange(this.legend.layouts.get(n | 0));
      if (line[0] === "L") for (const n of all.slice(1)) if (this.legend.layouts.get(n | 0)?.isFitted === true) this.loosened.add(this.legend.layouts.get(n | 0)!);
      if (line[0] === "y") this.noteBegun(this.legend.layouts.get(all[1] | 0)!.family, passed);
      if (c === undefined || !"wOUkg".includes(line[0])) continue;
      if (line[0] === "k" || line[0] === "g") c.details.push(line);
      if (line[0] === "w") c.work += c.copiesSentAt < this.answered ? all[2] : this.willMiss(c, all[2]);
      if (line[0] === "w") c.owed += all[2];
      if (line[0] === "w") c.activeAt = this.now;
      if (line[0] === "w") this.hasChanged ||= fitting.hasDormant() && [...this.latest(c).sites.values()].some(site => site.isDormant && site.isLiteral);
      if (line[0] === "w" && all[3] !== 0) c.newsAt = this.clock;
      if (line[0] === "w") c.looks = all[4] | 0;
      if (line[0] === "O") for (let i = 2; i + 1 < all.length; i += 2) this.noteScopes(byId.get(c.id)!.code, all[i] | 0, all[i + 1] | 0);
      if (line[0] !== "U" || c.needsSentAt >= this.answered) continue;
      refused.add(byId.get(c.id)!.nameOfNeed(all[2] | 0));
      c.isLost = true;
    }
  }

  /** How much of what the interpreter has done lately it will still have to do when the copies are there that are under way. */
  private willMiss(c: Client, work: number): number {
    const [now, then] = [c.fresh, byId.get(c.id)!];
    if (now === null || c.failures > 0 || this.tuning.bail === 0) return 0;
    const times = now.code.starts.reduce<number>((most, pc) => (then.wasExecuted(pc) ? most : Math.max(most, now.counts[pc])), 0);
    const lost = Math.min(times * (this.tuning.bail + Math.min((now.share * now.whole) / (2 * now.counts[0] + 1), 1e4)), work);
    c.isOvertaken ||= 4 * lost >= work && lost > 0;
    return c.isOvertaken ? lost : 0;
  }

  /** Or else the program only tells what it has seen before. */
  private isHeard = true;
  private wasBrief = false;
  private readAt: number = 0;
  private firstReadAt: number = 0;
  /** By promise: those whose copies have counted on it. */
  private readonly reliers = new Map<int, Gc<Set<Client>>>();

  private noteScopes(code: E.Code, pc: int, count: int): void {
    const info = E.scopeAt(code, pc);
    if (info !== null) made.set(info, Math.max(made.get(info) ?? 0, count));
  }

  private prefer(g: Guest): void {
    byId.set(g.id, g);
    byCode.set(g.code, g);
  }

  private readonly modules = new Map<string, int>();

  /** The lines for modules of which more functions have run. */
  newIn(used: string[]): string[] {
    const found = used.filter(line => line.split("\0").length > (this.modules.get(line.split("\0")[0]) ?? 0));
    for (const line of found) this.modules.set(line.split("\0")[0], line.split("\0").length);
    return found;
  }

  // ── fitting ──

  /** By family, or by the first property of a literal. */
  private readonly changedAt = new Map<Layout, number>();
  private readonly knownSince = new Map<Layout, number>();
  private readonly counted = new Map<int, Gc<Map<Layout, number>>>();
  private readonly loosened = new Set<Layout | null>();
  private lookedAt: number = 0;
  /** By the clock: what is copied with care should know of all that can be fitted. */
  private fitLookedAt = 0;
  private hastyAt = 0;
  /** When the program was told to look at all that it runs */
  private wonderedAt: number = -Infinity;
  private askedThen = 0;
  private othersAt: number = 0;
  private busySince: number = 0;
  private hasChanged = false;

  private groupOf(l: Layout): Layout {
    return upTo(l, l.family.ancestry === this.ofLiterals ? 1 : 0);
  }

  private readonly ofLiterals: string = E.ancestryOf(E.realm.objectShape, new Set<string>());

  private noteChange(l: Layout | undefined): void {
    if (l === undefined) return;
    this.hasChanged = true;
    this.changedAt.set(this.groupOf(l), this.now);
    if (!this.knownSince.has(this.groupOf(l))) this.knownSince.set(this.groupOf(l), this.now);
  }

  /** Since the news before */
  private noteBegun(f: Family, passed: number): void {
    if ((10 * f.lately) / passed < f.begun / this.now) return;
    this.hasChanged ||= f.isDormant;
    f.hasWoken ||= f.activeAt !== 0 && this.now - passed - f.activeAt > this.tuning.dormant;
    f.activeAt = this.now;
  }

  /** To fit what has all been made already would do harm only. */
  private findDormant(all: Client[]): void {
    const { dormant } = this.tuning;
    for (const f of layouts.all()) f.isDormant = !f.hasWoken && this.readAt - f.activeAt > dormant;
    for (const c of all) for (const site of this.latest(c).sites.values()) site.isDormant = Math.min(this.readAt, c.servedAt) - c.activeAt > dormant;
  }

  private usesIn(g: Guest): Gc<Map<Layout, number>> {
    const uses: Gc<Map<Layout, number>> = new Map<Layout, number>();
    for (const [pc, seen] of g.accesses) for (const a of seen) if (a.layout !== null && !g.makes(pc)) uses.set(a.layout, (uses.get(a.layout) ?? 0) + g.times(pc));
    return uses;
  }

  /** In place of what an earlier profile has said. */
  private noteUses(g: Guest): void {
    this.counted.get(g.id)?.forEach((times, l) => void (l.uses -= times));
    const uses = this.usesIn(g);
    for (const [l, times] of uses) l.uses += times;
    for (const [pc, site] of g.sites) if (pc >= 0) site.count = g.counts[pc];
    this.counted.set(g.id, uses);
  }

  /** All of it is copied in one go. */
  private isSmall(): boolean {
    return [...this.clients.values()].reduce<number>((sum, c) => sum + (isCalled(this.latest(c)) ? this.latest(c).weight() : 0), 0) <= this.tuning.small;
  }

  /** First copies that are under way would be called off. That is all right if little has been done so far, or if little is left. */
  private canTurnBack(): boolean {
    const coming = this.underWay().filter(b => b.delivery > 0 && !b.isOver && !b.isStopped);
    const first = (some: Batch[]): Client[] => some.flatMap(b => b.clients.filter(c => !c.isServed && c.madeIn === b.delivery));
    const weight = (some: Client[]): number => some.reduce<number>((sum, c) => sum + this.latest(c).weight(), 0);
    const left = weight(first(coming)), halfDone = weight(first(coming.filter(b => b.hasBegun))) / 2;
    const there = weight([...this.clients.values()].filter(c => c.isServed));
    return !first(coming).some(c => c.wasPutOff) && (there + halfDone < this.tuning.early * (left - halfDone) || left <= this.tuning.late * there);
  }

  /** The functions that have to be planned again. */
  private fit(t: Tools, plan: string[], isCalm: boolean): Client[] {
    if (this.isOnTrial) return [];
    const now = this.now;
    const mayAdd = isCalm || ((this.idle(t) > 0 || this.plans.every(each => each.isSent)) && this.isSmall() && this.canTurnBack()) || now - this.busySince > this.tuning.calm;
    if (!this.hasRunEnough([...this.clients.values()].filter(c => c.madeAt !== 0))) return [];
    if (mayAdd) this.busySince = now;
    if (this.loosened.size + fitting.waiting.size === 0 && !fitting.mayLearn && !this.hasChanged && this.fitLookedAt > this.hastyAt) return [];
    if ((!mayAdd || this.fitLookedAt > this.hastyAt) && now - this.lookedAt < this.scale * this.tuning.pulse) return [];
    this.lookedAt = now;
    this.hasChanged &&= !mayAdd;
    if (mayAdd) this.fitLookedAt = this.clock;
    if (!mayAdd && fitting.byStage.length === 0) return [];
    const all = [...this.clients.values()];
    fitting.least = this.scale * this.tuning.leastUses;
    const wonders = mayAdd && this.wonderedAt < 0 && all.length > 0 && this.isSmall();
    if (wonders) this.say("look ");
    if (wonders) this.wonderedAt = now;
    if (wonders) this.askedThen = this.asked;
    fitting.mayLearn = now - this.wonderedAt < this.scale * this.tuning.curious;
    if (mayAdd && this.trial === 0) this.findDormant(all);
    const ago = (times: Map<Layout, number>, l: Layout): number => {
      if (!times.has(this.groupOf(l))) this.noteChange(l);
      return now - Math.min(times.get(this.groupOf(l))!, now);
    };
    const quiet = Math.min(this.tuning.quiet, this.tuning.quietPart * (now - this.firstReadAt));
    const isSettled = (l: Layout): boolean => ago(this.changedAt, l) >= this.scale * quiet || ago(this.knownSince, l) > this.tuning.patience * this.tuning.quiet;
    const isMade = (f: Family): boolean => this.trial > 0 || f.activeAt === 0 || f.hasWoken || f.activeAt >= this.readAt || f.ancestry === this.ofLiterals;
    const isRipe = (l: Layout, isRare: boolean): boolean =>
      (l.parent === null && l.family.ancestry === this.ofLiterals) || (isSettled(l) && isMade(l.family) && (!isRare || ago(this.knownSince, l) > this.scale * 1.2 * E.LONG_LIFE));
    const before = new Map<Site, boolean>(all.flatMap(c => [...this.latest(c).sites.values()]).map(site => [site, site.isFitted]));
    const accesses = all.filter(() => mayAdd).map(c => this.latest(c)).flatMap(g => [...g.accesses].filter(([pc]) => !g.makes(pc)).map(([, seen]) => seen));
    const added = !mayAdd || (fitting.mayLearn && this.answered <= this.askedThen) ? [] : fitting.plan(t.p, layouts, accesses, typeHeld, isRipe);
    if (added.length > 0 && this.tuning.tellsStages !== 0) console.error(fitting.describe(t.p.stages!));
    fitting.review();
    const changed = new Set<Layout | null>(added);
    if (added.length > 0) {
      fitting.giveBits(t.p.stages!, false, name => bitFor(name) | 0);
      makeAccessors(t.p, t.named("newFitted"), t.named("writeFitted"), t.named("advanceFitted"), t.named("filledFitted"), E.MOST_FILLED);
    }
    for (const l of fitting.loosen()) this.loosened.add(l);
    this.loosened.delete(null);
    for (const c of all.filter(each => this.latest(each).dealsWith(this.loosened))) {
      this.refresh(c);
      c.newsAt = this.clock;
    }
    this.loosened.clear();
    const makers = all.filter(c => [...this.latest(c).sites.values()].some(site => site.isFitted !== before.get(site)));
    for (const g of makers.map(c => this.latest(c))) plan.push("b" + [g.id, ...[...g.sites.keys()].flatMap(pc => [pc, g.birthAt(pc)])].join());
    return [...new Set<Client>([...makers, ...all.filter(c => added.length > 0 && this.latest(c).dealsWith(changed))])];
  }

  // ── choosing ──

  private latest(c: Client): Guest {
    return c.fresh ?? byId.get(c.id)!;
  }

  private isStale(c: Client): boolean {
    return c.newsAt > c.madeAt || [...c.includes].some(id => this.client(id).newsAt > c.madeAt) || [...c.calls].some(slot => this.abandoned.has(slot));
  }

  /** With what it is likely to include. */
  private cost(c: Client): number {
    const g = this.latest(c), isBoth = isCalled(g) && g.reentries().length > 0 && this.isToBeEntered(c, g);
    const copies = (isBoth && (c.isGood || !this.runsLong(g)) ? 2 : 1) + Number(g.needsBoth());
    return copies * g.weightWithCallees(id => this.latest(this.client(id)), c.isGood ? 5 : 3, c.isGood ? 1 : this.tuning.haste);
  }

  private isWanted(c: Client): boolean {
    const g = this.latest(c);
    const isPressing = (c.isLost || c.isUrgent) && c.madeAt !== 0;
    if (!isPressing && c.work < this.scale * this.tuning.leastGain * g.weight()) return false;
    if (c.failures > 1 || (c.copiesSentAt >= this.answered && !c.isOvertaken) || g.isHuge() || (!isCalled(g) && g.reentries().length === 0)) return false;
    if (!this.paysFor(c)) return false;
    if (isPressing) return true;
    c.lingers ||= c.madeAt !== 0 && !c.canBeEntered && g.reentries().length > 0 && c.work >= 10 * this.tuning.leastGain * g.weight();
    return c.madeAt === 0 || (c.lingers && !c.canBeEntered) || (isCalled(g) && !c.hasEntry) || this.isStale(c);
  }

  private choose(budget: number, isStrict: boolean = false): Set<Client> {
    const wanted = [...this.clients.values()].filter(each => this.isWanted(each));
    const gain = (c: Client): number => (c.isLost || c.isUrgent ? 1e300 : c.work / this.latest(c).weight());
    const gains = new Map<Client, number>(wanted.map(c => [c, gain(c)]));
    const chosen = new Set<Client>();
    let left = budget;
    for (const c of wanted.sort((a, b) => gains.get(b)! - gains.get(a)!)) {
      if (left <= 0) break;
      if (c.failures > 0 && chosen.size > 0) continue;
      if (c.failures > 0) left = 0;
      chosen.add(c);
      left -= this.cost(c);
    }
    const goesAlong = (c: Client): boolean => c.madeAt === 0 && !chosen.has(c) && isCalled(this.latest(c)) && !this.latest(c).isHuge();
    if (chosen.size > 0 && (left > 0 || !isStrict) && !load.isFull && this.isSmall()) for (const c of [...this.clients.values()].filter(goesAlong)) chosen.add(c);
    return chosen;
  }

  private isListening(): boolean {
    return this.isOnTrial && this.launched === 0 && this.now - this.readAt < this.tuning.calm;
  }

  /** What has done nearly all of the work */
  private chooseAll(): Set<Client> {
    const done = (c: Client): number => this.latest(c).share * this.latest(c).whole;
    const all = [...this.clients.values()].filter(c => done(c) > 0).sort((a, b) => done(b) / this.latest(b).weight() - done(a) / this.latest(a).weight());
    const chosen = new Set<Client>(), isSmall = this.isSmall();
    let left = this.tuning.cover * all.reduce<number>((sum, c) => sum + done(c), 0);
    for (const c of all) {
      if (left <= 0 && !isSmall) break;
      left -= done(c);
      if (!this.latest(c).isHuge() && (isCalled(this.latest(c)) || this.latest(c).reentries().length > 0)) chosen.add(c);
    }
    return chosen;
  }

  /** To pay for better copies */
  private hasRunEnough(some: Client[]): boolean {
    const sum = (of: (g: Guest) => number): number => some.reduce<number>((all, c) => all + of(this.latest(c)), 0);
    return !load.isFull || sum(g => g.share * g.whole) >= 20 * this.tuning.price * sum(g => g.weight());
  }

  private isDense(c: Client): boolean {
    return !this.isOnTrial && this.latest(c).share >= this.scale * this.tuning.leastShare * this.latest(c).weight();
  }

  /** Those with the largest share for their size, of those whose copies have been made in a hurry. */
  private chooseTheBest(budget: number): Set<Client> {
    const best = new Set<Client>();
    const density = (c: Client): number => this.latest(c).share / this.latest(c).weight();
    const knowsBetter = (c: Client): boolean => !c.isGuessed || c.looks >= this.scale * this.tuning.leastLooks * this.latest(c).weight();
    const near = (c: Client): Client[] => (fitting.waiting.size === 0 ? [] : this.involved(new Set<Client>([c])));
    const waits = (c: Client): boolean => near(c).some(each => this.latest(each).dealsWith(fitting.waiting));
    const isDue = (c: Client): boolean => !c.isGood && c.madeAt !== 0 && c.copiesSentAt < this.answered && this.isDense(c) && knowsBetter(c) && !waits(c) && this.hasRunEnough([c]);
    let left = budget;
    for (const c of [...this.clients.values()].filter(isDue).sort((a, b) => density(b) - density(a))) {
      if (left <= 0) break;
      best.add(c);
      c.isGood = true;
      left -= this.cost(c);
    }
    return best;
  }

  /** With those whose code may get into their copies, and those that are called from there. */
  private involved(chosen: Set<Client>): Client[] {
    const all = new Set<Client>([...chosen, ...[...this.clients.values()].filter(c => c.isLost)]);
    let edge = [...chosen];
    for (let depth = 1; depth <= DEEPEST && edge.length > 0; depth++) {
      const next = edge.flatMap(c => this.latest(c).acquaintances()).filter(id => byId.has(id)).map(id => this.client(id));
      edge = [...new Set<Client>(next)].filter(c => !all.has(c) && !this.latest(c).isHuge());
      for (const c of edge) all.add(c);
      edge = edge.filter(c => this.latest(c).weight() <= (depth < 5 ? LARGE : TINY));
    }
    return [...all];
  }

  // ── making ──

  private plan(all: Guest[], p: Program): void {
    for (const g of all) this.prefer(g);
    for (const g of all) g.isPlanned = true;
    for (const g of all) g.findListings();
    for (const g of all) g.tellFitted();
    for (const g of all) g.findKnown();
    for (const f of layouts.all()) f.enterClaims();
    layouts.number(false);
    for (const g of all) g.makePlans(p.stages);
    for (const g of all) g.findCrowds();
    for (const f of layouts.all()) f.enterClaims();
    for (const g of all) g.makePlans(p.stages);
    layouts.conclude();
    for (const g of all) if (g.needs.length > 0) g.numberNeeds(String(g.edition));
    tables.clear();
  }

  /** Whether the slot is new. */
  private findSlot(c: Client, g: Guest, t: Tools): boolean {
    g.hasCopy = c.madeAt !== 0;
    const isCallable = g.hasRun() && g.takesValues();
    for (let i = 0; isCallable && i <= g.field("passed"); i++) g.signature.push(i > 0 || g.field("usesThis") !== 0 ? g.typeGiven(t.p, i) : t.p.types.any);
    const isSame = c.slot !== null && isCallable && c.convention === g.convention() && g.signature.every((type, i) => type === c.signature[i]);
    if (!isSame && c.slot !== null) this.abandoned.add(c.slot.slot);
    if (!isSame && c.slot !== null) for (const each of this.clients.values()) each.isGood &&= !each.calls.has(c.slot.slot);
    if (!isSame) c.slot = isCallable ? t.copies.slot(t.template.typesFor(g, true)) : null;
    if (!isSame && isCallable) this.callees.set(c.slot!.slot, c);
    c.convention = g.convention();
    c.signature = g.signature.slice();
    g.direct = c.slot;
    return !isSame && isCallable;
  }

  /** By slot. */
  private readonly callees = new Map<int, Client>();
  private readonly filled = new Set<int>();

  private fill(g: Guest, isStub: boolean, b: Batch, t: Tools): int {
    const filling = t.copies.filling(g.direct!, "direct " + g.code.name, true);
    t.make(g, filling.fn, Form.Direct, null, isStub);
    return b.fills.push(filling) - 1;
  }

  /** The interpreter loses little if it begins each call. */
  private runsLong(g: Guest): boolean {
    const isLong = this.trial === 0 ? g.share * g.whole >= this.tuning.veryLong * g.counts[0] : (g.id + this.trial) % 4 === 0;
    return isLong && !g.code.isResumable && !g.needsCutting() && g.reentries().length > 0;
  }

  private isToBeEntered(c: Client, g: Guest): boolean {
    const least = this.scale * this.tuning.longRun * (c.isGood ? this.tuning.longer : 1);
    return c.lingers || g.needsCutting() || !isCalled(g) || g.share * g.whole >= least * g.counts[0];
  }

  /** See `Arrival`. */
  private copy(c: Client, b: Batch, t: Tools): int[] {
    const g = byId.get(c.id)!;
    c.canBeEntered = this.isToBeEntered(c, g);
    const add = (name: string, form: Form, piece: Piece | null): int => b.entries.push(t.make(g, t.copies.add(name + g.code.name), form, piece, false)) - 1;
    if (c.isOnlyEntered) return [-1, add("again ", Form.Reentry, null), -1, -1, -1];
    if (!g.needsCutting()) {
      const entry = !isCalled(g) ? -1 : add("js ", g.direct !== null && !g.needsBoth() ? Form.Wrapper : Form.Whole, null);
      const resumed = isCalled(g) && g.code.isResumable ? add("resumed ", Form.Resumed, null) : -1;
      return [entry, !c.canBeEntered || g.reentries().length === 0 ? -1 : add("again ", Form.Reentry, null), resumed, g.direct === null ? -1 : this.fill(g, false, b, t), -1];
    }
    const entry = isCalled(g) && !g.code.isResumable ? add("js ", Form.Whole, new Piece(0, 0)) : -1;
    const pieces = t.piecesOf(g);
    const first = b.entries.length;
    for (const piece of pieces) {
      if (piece.entries.length > 0) add("piece ", Form.Reentry, piece);
      else b.entries.push(t.p.constant(t.p.types.nul, 0, ""));
    }
    return [entry, -1, -1, -1, first, ...pieces.map(piece => piece.from)];
  }

  private learn(line: string, delivery: int): void {
    const [id, includes, calls, promises] = line.split(" ").map<Gc<int[]>>(list => list.split(",").map<int>(n => Number(n) | 0));
    const c = this.clients.get(id[0]);
    for (const slot of calls) this.filled.add(slot);
    if (c === undefined || c.madeIn !== delivery) return;
    for (const slot of calls) c.calls.add(slot);
    for (const each of includes) c.includes.add(each);
    for (const promise of promises) {
      if (!this.reliers.has(promise)) this.reliers.set(promise, new Set<Client>());
      this.reliers.get(promise)!.add(c);
      if (gone.has(promise)) c.newsAt = this.clock;
    }
    c.isUrgent ||= includes.some(each => this.client(each).fittedAt > c.madeAt);
  }

  /** In a copy of the process. See `Batch.look`. */
  private finish(t: Tools, b: Batch): string {
    if (!t.workers.canGoOn) return "x";
    const times = [performance.now()];
    resetLaps();
    const made = t.carryOut(b.jobs, Math.max(b.delivery, 1));
    times.push(performance.now());
    const called = new Set<int>(noted.flatMap(line => line.split(" ")[2].split(",").map<int>(n => Number(n) | 0)));
    for (const it of b.fills) b.filledBefore.add(it.slot.slot);
    for (const slot of called) if (slot !== 0 && !this.filled.has(slot) && !b.filledBefore.has(slot)) this.fill(byId.get(this.callees.get(slot)!.id)!, true, b, t);
    const stubs = t.carryOut(t.pending(), Math.max(b.delivery, 1));
    times.push(performance.now());
    if (b.delivery > 0) {
      writeFileSync(b.name + ".report", noted.join("\n") || "0 0 0 0");
      writeFileSync(b.name + ".copies", [b.delivery + " " + [...calls.keys()].join(), ...b.places, ...[...relied.values()].map(line => "r" + line)].join("\n"));
      makeTable(t.p, t.named("nativeEntry"), b.entries);
      makeFiller(t.p, t.named("fillSlot"), b.fills);
    }
    if (!t.workers.writeAll(b.name, [...made, ...stubs], hasTranslator())) return "-";
    times.push(performance.now());
    const isTranslated = translate(b.name, b.isHasty, b.isFirm && b.following === 0);
    times.push(performance.now());
    lap("cc");
    tellLaps();
    if (tells) console.error(`  ${b.delivery}: ${stubs.length} stubs, from ${times[0].toFixed(0)}: ${times.slice(1).map((ms, i) => (ms - times[i]).toFixed(0)).join()} ms`);
    if (tells && b.following > 0 && !t.workers.canGoOn) console.error("failed to go on: " + b.name);
    for (const slot of called) this.filled.add(slot);
    noted.length = 0;
    calls.clear();
    relied.clear();
    t.p.instead = new Map<Fn, Fn>();
    return isTranslated ? "+" : "-";
  }

  /** See `queue`. */
  private share(chosen: Client[], isAllAtOnce: boolean, t: Tools): Gc<Gc<Client[]>[]>[] {
    const costs = new Map<Client, number>(chosen.map(c => [c, this.cost(c)]));
    const { lead, growth, part, budget, bulk } = this.tuning;
    const idle = Math.max(this.idle(t) + (this.isSmall() ? this.running() : 0), 1);
    if (!isAllAtOnce && load.isFull) return divide(costs, 1, part);
    if (!isAllAtOnce) return lineUp(costs, idle, this.trial === 0 ? lead : 20, growth);
    const most = Math.max(this.workers(t), Math.min(4 * this.most, Math.round(sumOf(costs) / (this.isOnTrial ? bulk * budget : budget)) | 0));
    return divide(costs, most, this.trial === 0 ? part : 100);
  }

  private order(t: Tools, part: Client[], delivery: int): Batch {
    const isHasty = this.tuning.rough === 2 || (this.tuning.rough === 1 && delivery > 0 && part.every(c => !c.isGood));
    const b = new Batch(this.directory + "/" + ++this.names, delivery, part.slice(), isHasty);
    b.isFirm = load.isFull || (this.trial > 0 && delivery % 3 === 0);
    for (const c of part) c.madeIn = delivery;
    b.places = part.map(c => "c" + [c.id, byId.get(c.id)!.needsAreMet, ...this.copy(c, b, t)].join());
    b.jobs = t.pending();
    return b;
  }

  private begin(t: Tools, plan: Plan, all: Batch[]): void {
    Batch.begin(all, b => this.finish(t, b));
    plan.batches.push(...all);
    t.p.instead = new Map<Fn, Fn>();
  }

  /**
   * What is left to do of the last plan, from the end, each by a process.
   * Until it has begun there is no new plan, and news have to wait: it may only know what the plan knows.
   */
  private queue: Gc<Gc<Client[]>[]>[] = [];

  private beginNext(t: Tools): void {
    const plan = this.plans[this.plans.length - 1];
    plan.missing--;
    const all = this.queue.pop()!.map(part => this.order(t, part, ++this.launched));
    for (const it of plan.isHeld ? plan.batches.flatMap(b => b.fills.slice()) : []) for (const b of all) b.filledBefore.add(it.slot.slot);
    this.begin(t, plan, all);
  }

  /** Copies that would be out of date when they come. Of those that have to be ordered again, the ones that cannot wait. */
  private callOff(plans: Plan[], isOutdated: (c: Client) => boolean): Set<Client> {
    const again = new Set<Client>();
    const all = plans.flatMap(plan => plan.batches.filter(b => b.delivery > 0 && !b.isStopped));
    for (const left of all.filter(b => b.following === 0).map(last => last.chain.filter(b => all.includes(b)))) {
      const clients = left.flatMap(b => b.clients.filter(c => c.madeIn === b.delivery));
      if (!clients.some(isOutdated)) continue;
      for (const b of left) b.stop();
      for (const c of clients) {
        c.madeIn = 0;
        c.copiesSentAt = c.isServed ? this.asked : -1;
        c.isUrgent = c.isServed;
        if (c.isServed) again.add(c);
        else c.madeAt = 0;
        c.wasPutOff ||= !c.isServed;
        c.work += c.workThen;
      }
    }
    return again;
  }

  /** What is running goes on with the copies and the objects that there are, so that the new copies are called by way of other slots. */
  private addCallers(some: Client[]): void {
    const callers = new Map<int, Gc<Client[]>>();
    for (const c of this.clients.values()) {
      for (const slot of c.failures === 0 ? [...c.calls] : []) {
        if (!callers.has(slot)) callers.set(slot, []);
        callers.get(slot)!.push(c);
      }
    }
    const all = new Set<Client>(some);
    for (const c of all) callers.get(c.slot?.slot ?? -1)?.forEach(caller => void all.add(caller));
    some.push(...[...all].slice(some.length));
  }

  /** Of a function whose copies are being made. */
  private mayInclude(c: Client, depth: int): boolean {
    return c.fittedAt === this.clock || (depth > 0 && byId.get(c.id)!.acquaintances().some(id => byId.has(id) && byId.get(id)!.weight() <= LARGE && this.mayInclude(this.client(id), depth - 1)));
  }

  private reasonFor(c: Client): string {
    if (c.madeAt === 0) return "new";
    if ([...c.includes].some(id => this.client(id).fittedAt > c.madeAt)) return "fitted";
    if (c.isUrgent) return "urgent";
    if (c.newsAt > c.madeAt) return "news";
    if ([...c.calls].some(slot => this.abandoned.has(slot))) return "slot";
    return this.isStale(c) ? "callee" : "better";
  }

  private tellWhyNot(): boolean {
    const most = tells ? [...this.clients.values()].sort((a, b) => b.work - a.work).slice(0, 4) : [];
    const why = (c: Client): string => (c.copiesSentAt >= this.answered ? "under way" : this.isWanted(c) ? "wanted" : c.madeAt === 0 ? "new" : "made");
    if (tells && most.some(c => c.work > 1e5)) console.error(`idle at ${performance.now().toFixed(0)}: ` + most.map(c => [this.latest(c).code.name || c.id, c.work.toFixed(0), this.latest(c).weight(), why(c)].join(" ")).join());
    return false;
  }

  /** Whether there has been something to do. */
  private launch(t: Tools): boolean {
    const goesOn = this.queue.length > 0 && this.idle(t) > 0;
    if (goesOn) this.beginNext(t);
    if (goesOn || this.queue.length > 0) return goesOn;
    if (isCrowded() || this.launched + 32 * this.most > E.MOST_DELIVERIES || t.p.slotted.length > SLOTS - 4096) return false;
    const cannotWait = (c: Client): boolean => c.work >= this.tuning.pressing && this.isWanted(c);
    const isPressed = this.trial === 0 && !load.isFull && this.idle(t) <= 0 && this.idle(t) > -this.tuning.extra && [...this.clients.values()].some(cannotWait);
    const hasRoom = this.trial > 0 || this.idle(t) > 0 || isPressed;
    const isWorthIt = (some: Set<Client>): boolean => [...some].reduce<number>((sum, c) => sum + (c.isUrgent || c.isLost ? Infinity : c.work), 0) >= this.scale * (this.underWay().length === 0 ? this.tuning.someWork : this.tuning.leastWork);
    const hasWork = this.trial === 0 && isWorthIt(this.choose(this.tuning.budget));
    if (this.news.length > 0 && hasRoom && !isPressed && (!hasWork || this.now - this.othersAt > this.tuning.others)) {
      t.others(this.news.splice(0), this.names + 1, Math.max(this.scale * this.tuning.uses, 0.5));
      this.othersAt = this.now;
    }
    if (t.p.instead!.size > 0) {
      const none = new Plan("", [], false, false);
      none.isSent = true;
      this.plans.push(none);
      this.begin(t, none, [this.order(t, [], 0)]);
      if (this.trial === 0) return true;
    }
    const began = performance.now();
    this.clock++;
    const more: string[] = [];
    const affected = this.fit(t, more, !hasWork && (this.trial > 0 || this.underWay().length === 0));
    if (!hasRoom && more.length + t.p.instead!.size === 0) return false;
    for (const c of affected) this.refresh(c);
    for (const c of affected) c.newsAt = c.fittedAt = this.clock;
    const meets = (c: Client): boolean => (c.copiesSentAt === NOT_YET ? this.mayInclude(c, 2) : [...c.includes].some(id => this.client(id).fittedAt === this.clock));
    const addsStages = t.p.instead!.size > 0, isWhole = this.isListening();
    if (isWhole && this.readAt - this.firstReadAt < this.scale * this.tuning.patient) return false;
    const again = addsStages ? this.callOff(this.plans.filter(plan => plan.isSent), meets) : new Set<Client>();
    const urgent: Client[] = affected.length === 0 ? [] : [...this.clients.values()].filter(c => c.madeAt !== 0 && c.failures === 0 && (again.has(c) || meets(c)));
    for (const c of urgent) c.isGood ||= this.isDense(c);
    if (addsStages) this.addCallers(urgent);
    if (addsStages) for (const c of urgent) this.refresh(c);
    if (addsStages) for (const c of urgent) c.convention = "";
    const budget = (this.trial === 0 ? this.tuning.budget * (addsStages ? this.tuning.wave : Math.max(this.idle(t), 1)) : 50 * this.trial) - urgent.reduce<number>((sum, c) => sum + this.cost(c), 0);
    const chosen = isWhole ? this.chooseAll() : this.choose(budget, addsStages);
    if (!isWorthIt(chosen) && more.length === 0 && !addsStages) chosen.clear();
    if (isPressed) for (const c of [...chosen]) if (!cannotWait(c)) chosen.delete(c);
    const best = (chosen.size + urgent.length === 0 && this.fitLookedAt > this.hastyAt) || this.trial > 0 ? this.chooseTheBest(budget) : new Set<Client>();
    for (const c of [...urgent, ...best]) chosen.add(c);
    if (this.trial === 0 && fitting.byStage.length > 0 && fitting.waiting.size === 0) for (const c of chosen) c.isGood ||= c.isServed && this.isDense(c);
    if (this.trial === 0) for (const c of chosen) c.isGood &&= !(c.isUrgent || c.isLost) || this.cost(c) <= this.tuning.part;
    if (addsStages) for (const c of chosen) c.isGood &&= this.trial % 2 === 1;
    const involved = this.involved(chosen);
    for (const c of involved) if (byId.get(c.id)!.isOutdated()) this.refresh(c);
    const renewed = involved.filter(c => c.fresh !== null);
    this.plan(renewed.map(c => c.fresh!), t.p);
    for (const c of renewed) if ((this.findSlot(c, c.fresh!, t) || c.isLost) && c.madeAt !== 0) c.isUrgent = true;
    for (const c of renewed) if (c.isUrgent && c.failures === 0 && addsStages) chosen.add(c);
    for (const c of renewed) c.fresh = null;
    for (const c of renewed) c.isLost = false;
    if (chosen.size + renewed.length + more.length === 0 && !addsStages) return this.tellWhyNot();
    for (const c of involved) this.noteChanges(byId.get(c.id)!);
    for (const c of chosen) byId.get(c.id)!.hasCopy = true;
    const haste = this.trial > 0 ? 1e6 : this.isOnTrial ? this.tuning.hasteOnTrial : this.isSmall() ? 10 * this.tuning.haste : this.tuning.haste;
    for (const c of chosen) byId.get(c.id)!.haste = c.isGood ? 1 : haste;
    for (const c of chosen) byId.get(c.id)!.patience = this.trial > 0 ? 30 * (this.clock % 4) : c.isGood ? this.tuning.longGood : this.tuning.long;
    for (const c of chosen) byId.get(c.id)!.isLenient = this.trial === 0 ? this.tuning.lenient !== 0 : this.clock % 3 === 0;
    const reasons = tells ? [...chosen].map(c => this.reasonFor(c)) : [];
    if ([...chosen].some(c => c.madeAt === 0)) this.hastyAt = this.clock;
    const plan = new Plan(this.directory + "/" + ++this.names, renewed.slice(), addsStages, addsStages || isWhole);
    const needs = renewed.map(c => byId.get(c.id)!).map(g => "f" + g.id + "," + g.needsAreMet + " " + g.needs.join("\0"));
    for (const c of renewed) c.needsSentAt = NOT_YET;
    for (const c of renewed) c.plansUnderWay++;
    this.plans.push(plan);
    const planned = performance.now();
    t.workers.prepare();
    this.queue = this.share([...urgent, ...chosen], plan.isHeld, t);
    if (addsStages) this.queue.push([[]]);
    plan.missing = this.queue.length;
    if (addsStages) more.push("s" + fitting.byStage.length + "," + plan.missing);
    const text = [[...layouts.fickle].join("\0"), ...layouts.news().map(line => "y" + line), ...more, ...needs].join("\n");
    writeFileSync(plan.name + ".plan", text);
    for (const c of chosen) {
      c.madeAt = this.clock;
      c.copiesSentAt = NOT_YET;
      c.workThen = c.work;
      c.work = 0;
      c.isUrgent = c.isGuessed = c.isOvertaken = false;
      c.hasEntry = isCalled(byId.get(c.id)!);
      c.isOnlyEntered = !c.isGood && this.runsLong(byId.get(c.id)!);
      c.includes = new Set<int>();
      c.calls = new Set<int>();
    }
    if (addsStages || (isPressed && this.queue.length > 0)) this.beginNext(t);
    if (addsStages) t.workers.takeStagesAsKnown();
    while (this.queue.length > 0 && (this.trial > 0 || this.idle(t) > 0)) this.beginNext(t);
    const units = [...chosen].reduce<number>((sum, c) => sum + byId.get(c.id)!.weight(), 0);
    const times = `at ${began.toFixed(0)}: ${(planned - began).toFixed(0)},${(performance.now() - planned).toFixed(0)} ms`;
    if (tells) console.error(`up to ${this.launched}: ${chosen.size} functions, ${[...new Set<string>(reasons)].map(why => reasons.filter(each => each === why).length + " " + why).join(" ")}, ${units} units, ${renewed.length} planned, ${fitting.byStage.length} stages, ${times}`);
    return true;
  }
}
