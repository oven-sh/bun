"use dough";
import { apart, Descriptor, endAfterWork, getenv, isArm64, sha128, simd256, socketPair, sys } from "dough";
import { closeSync, existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { Lines, listenAt, standBack } from "../bun/net/lines.ts";
import { respectedClaim } from "../bun/net/processors.ts";
import { Filling, Fn, Var } from "../compiler/ir.ts";
import { Piece } from "../compiler/pieces.ts";
import { Job, Workers } from "../compiler/pipeline.ts";
import { Program } from "../compiler/program.ts";
import { Form } from "../compiler/specialize.ts";
import { Template } from "../compiler/template.ts";
import { Type } from "../compiler/types.ts";
import { Copies } from "../compiler/verify-copy.ts";
import { finishAddition, Guest, Legend, start } from "./aot.ts";
import { compilers } from "./host/translated.ts";
import { processorsInAll } from "./aot-load.ts";
import * as E from "./index.ts";

/** A C compiler that is quick. */
export const tells = getenv("DOUGH_TELL") !== undefined;

/** The program may say `DOUGH_TUNE=name=value,...`. */
export class Tuning {
  /** In units of code, for each process. */
  readonly budget: number;
  /** How many instructions the interpreter has to have run for each unit, and for all that is ordered. */
  readonly leastGain: number;
  readonly leastWork: number;
  /** The same, while no process has anything to do. */
  readonly someWork: number;
  /** In units: what has been called of a small program. */
  readonly small: number;
  /** See `Guest`. It is for the first copies. Then the least share of all instructions for each unit of what is then copied with care. */
  readonly haste: number;
  readonly leastShare: number;
  /** For each unit, to know better than what has been guessed. */
  readonly leastLooks: number;
  readonly lenient: number;
  /** See `Specializer.patience`. */
  readonly long: number;
  readonly longGood: number;
  /** Whether the C compiler hurries as well: 0 never, 1 with the first copies, 2 always. */
  readonly rough: number;
  /** It pays to be able to enter the loops of a function that runs so many instructions each time. */
  readonly longRun: number;
  /** So many times as many if it is copied with care, which takes longer. */
  readonly longer: number;
  /** After so many milliseconds without more of them, the objects that have been made are all that there are for now. */
  readonly dormant: number;
  /** See `isOnTrial`. For how many milliseconds to listen first, how much of what has been run gets a copy then, in batches of so many times the budget, and in what haste. */
  readonly patient: number;
  readonly cover: number;
  readonly bulk: number;
  readonly hasteOnTrial: number;
  /** See `canTurnBack`. */
  readonly early: number;
  readonly late: number;
  /** So many times the budget may come with new stages. */
  readonly wave: number;
  /** Then a program is not listened to for so many milliseconds. */
  readonly brevity: number;
  /** What it takes to compile a unit, in instructions of the interpreter. It counts when no processor is idle. */
  readonly price: number;
  /** How long new stages wait for news of the functions that make the objects, in milliseconds. */
  readonly curious: number;
  /** From there on the first copies are only for that. */
  readonly veryLong: number;
  /** News of less than so many bytes are asked for at each pulse. */
  readonly brief: number;
  /** What it costs to hand over, in instructions. */
  readonly bail: number;
  /** For a function with so much work there are up to so many processes more. */
  readonly pressing: number;
  readonly extra: number;
  /** Objects are fitted if they are used so often, and nothing new has been heard of them for so many milliseconds, or so many times that have gone by. */
  readonly leastUses: number;
  readonly quiet: number;
  readonly patience: number;
  /** Of the time since the first news. */
  readonly quietPart: number;
  /** Milliseconds between looks in the meantime. */
  readonly pulse: number;
  /** How long regular expressions and WebAssembly wait at most. */
  readonly others: number;
  /** Objects are fitted when there is nothing else to do, or after so many milliseconds. */
  readonly calm: number;
  readonly workers: number;
  /** The first of the additions that a process makes, in units, and how much larger the next one is. */
  readonly lead: number;
  readonly growth: number;
  /** News are asked for when a process has so many left to make. */
  readonly ahead: number;
  /** How often a regular expression has to be used. */
  readonly uses: number;
  /** In units: less is not worth a process. */
  readonly part: number;
  readonly tellsStages: number;

  constructor(text: string) {
    const said = new Map<string, number>(text.split(",").map(each => [each.split("=")[0], Number(each.split("=").at(1))]));
    this.budget = said.get("budget") ?? 2400;
    this.rough = said.get("rough") ?? 1;
    this.leastGain = said.get("leastGain") ?? 20;
    this.leastWork = said.get("leastWork") ?? 3e5;
    this.someWork = said.get("someWork") ?? 3e5;
    this.small = said.get("small") ?? 6000;
    this.quietPart = said.get("quietPart") ?? 0.5;
    this.haste = said.get("haste") ?? 40;
    this.leastShare = said.get("leastShare") ?? 1e-6;
    this.leastLooks = said.get("leastLooks") ?? 3;
    this.lenient = said.get("lenient") ?? 0;
    this.long = said.get("long") ?? 300;
    this.longGood = said.get("longGood") ?? 900;
    this.longRun = said.get("longRun") ?? 1e5;
    this.longer = said.get("longer") ?? 100;
    this.veryLong = said.get("veryLong") ?? 3e5;
    this.brief = said.get("brief") ?? 60000;
    this.bail = said.get("bail") ?? 200;
    this.pressing = said.get("pressing") ?? 1e6;
    this.extra = said.get("extra") ?? 2;
    this.curious = said.get("curious") ?? 150;
    this.price = said.get("price") ?? 20000;
    this.brevity = said.get("brevity") ?? 400;
    this.wave = said.get("wave") ?? 2;
    this.early = said.get("early") ?? 1;
    this.late = said.get("late") ?? 0.2;
    this.patient = said.get("patient") ?? 40;
    this.cover = said.get("cover") ?? 0.98;
    this.bulk = said.get("bulk") ?? 8;
    this.hasteOnTrial = said.get("hasteOnTrial") ?? 4000;
    this.dormant = said.get("dormant") ?? 60;
    this.leastUses = said.get("leastUses") ?? 20000;
    this.quiet = said.get("quiet") ?? 100;
    this.patience = said.get("patience") ?? 5;
    this.pulse = said.get("pulse") ?? 30;
    this.calm = said.get("calm") ?? 3000;
    this.others = said.get("others") ?? 500;
    this.tellsStages = said.get("stages") ?? 0;
    this.workers = said.get("workers") ?? 0;
    this.lead = said.get("lead") ?? 400;
    this.growth = said.get("growth") ?? 2;
    this.ahead = said.get("ahead") ?? 1;
    this.uses = said.get("uses") ?? 3000;
    this.part = said.get("part") ?? 500;
  }
}

export class Tools {
  constructor(
    readonly p: Program,
    readonly copies: Copies,
    readonly template: Template,
    readonly workers: Workers,
    readonly named: (name: string) => Fn,
    readonly make: (guest: Guest, fn: Fn, form: Form, piece: Piece | null, isStub: boolean) => Var,
    readonly piecesOf: (guest: Guest) => Piece[],
    /** Regular expressions and WebAssembly */
    readonly others: (profiles: string[], order: int, uses: number) => void,
    /** What `make` and `others` have put off */
    readonly pending: () => Job[],
    readonly carryOut: (jobs: Job[], delivery: int) => Fn[],
  ) {}
}

/** A profile of an earlier run. */
export class Past {
  private readonly places = new Map<string, int>();
  private readonly symbols = new Map<int, Gc<string[]>>();

  constructor(
    private readonly lines: Gc<string[]>,
    readonly legend: Legend,
  ) {
    for (let i = 0; lines[i] !== ""; i += 7) this.places.set(lines[i].slice(lines[i].indexOf(" ") + 1), i);
    for (const line of lines.slice(lines.lastIndexOf(E.FITTING) + 1, lines.lastIndexOf(E.MADE_UP)).filter(each => each[0] === "k")) {
      const serial = parseInt(line.slice(2)) | 0;
      if (!this.symbols.has(serial)) this.symbols.set(serial, []);
      this.symbols.get(serial)!.push(line);
    }
  }

  /** A profile of that function alone. */
  about(fingerprint: string): string[] {
    const at = this.places.get(fingerprint);
    return at === undefined ? alone([], []) : alone(this.lines.slice(at, at + 7), this.symbols.get(parseInt(this.lines[at]) | 0)?.slice() ?? []);
  }
}

export function alone(lines: string[], details: string[]): string[] {
  return [...lines, "", "0", E.MODULES_USED, E.FITTING, ...details, E.MADE_UP];
}

/** What is known of a function from one order to the next. */
export class Client {
  /** What other processes have said, which have run the program in turns. */
  readonly earlier: Gc<string[]>[] = [];
  private kept = "";

  keepWhatWasSaid(): void {
    const said = this.lines.join("\n");
    if (said !== this.kept) this.earlier.push(alone(this.lines, this.details));
    this.kept = said;
  }

  /** What the program has said of it last. */
  lines: string[] = [];
  details: string[] = [];
  /** With that profile, until it is needed. */
  fresh: Guest | null = null;
  /** What the interpreter has done for it lately. */
  work: number = 0;
  /** Since it has last been sent copies */
  owed: number = 0;
  /** When copies were ordered last */
  workThen: number = 0;
  /** The program has copies of it. */
  isServed = false;
  /** Its first copy has been called off. */
  wasPutOff = false;
  /** When it was last heard of, and when its first copy came, in milliseconds */
  activeAt: number = 0;
  servedAt: number = Infinity;
  /** By the clock of the session. */
  newsAt = 0;
  madeAt = 0;
  fittedAt = 0;
  /** The delivery that has its latest copies. */
  madeIn = 0;
  /** How often the program had been asked for news when it was sent its copies and its needs. */
  copiesSentAt = -1;
  needsSentAt = -1;
  plansUnderWay = 0;
  /** Its copies do not know of objects that they will meet. */
  isUrgent = false;
  /** Of processes that had to do with it. The next one has it alone. */
  failures = 0;
  isLost = false;
  /** The copies that are under way do not know of what it mostly does by now. */
  isOvertaken = false;
  hasEntry = false;
  isOnlyEntered = false;
  /** There is a copy for its loops, or the interpreter has much to do for want of one. */
  canBeEntered = false;
  lingers = false;
  /** Its copies have been made with care. */
  isGood = false;
  /** They have been made from guesses. Then how many of its instructions have been looked at. */
  isGuessed = false;
  looks = 0;
  /** The functions whose code is in its copies, and the slots that these call. */
  includes = new Set<int>();
  calls = new Set<int>();
  slot: Fn | null = null;
  convention = "";
  signature: Type[] = [];

  constructor(readonly id: int) {}
}

export function sumOf(costs: Map<Client, number>): number {
  return [...costs.values()].reduce<number>((sum, cost) => sum + cost, 0);
}

/** About as much for each process, the most for the last. */
export function divide(costs: Map<Client, number>, most: int, size: number): Gc<Gc<Client[]>[]>[] {
  const cost = (line: Gc<Client[]>[]): number => line[0].reduce<number>((sum, c) => sum + costs.get(c)!, 0);
  const lines: Gc<Gc<Client[]>[]>[] = [];
  for (let i = Math.min(Math.max(Math.min(most, Math.round(sumOf(costs) / size) | 0), 1), costs.size); i > 0; i--) lines.push([[]]);
  for (const c of [...costs.keys()].sort((a, b) => costs.get(b)! - costs.get(a)!)) lines.sort((a, b) => cost(a) - cost(b))[0][0].push(c);
  lines.sort((a, b) => cost(a) - cost(b));
  return lines;
}

/** What comes first does not wait for the rest. The first line is the last in the list. */
export function lineUp(costs: Map<Client, number>, most: int, lead: number, growth: number): Gc<Gc<Client[]>[]>[] {
  const count = Math.min(most, Math.ceil(sumOf(costs) / lead) | 0, costs.size);
  const lines: Gc<Gc<Client[]>[]>[] = [];
  const loads = new Float64Array(count), ends = new Float64Array(count);
  for (const [c, cost] of costs) {
    const at = loads.indexOf(Math.min(...loads));
    if (at === lines.length) lines.push([]);
    if (loads[at] >= ends[at]) ends[at] = loads[at] + lead * growth ** (lines[at].push([]) - 1);
    lines[at].at(-1)!.push(c);
    loads[at] += cost;
  }
  lines.reverse();
  return lines;
}

/** -1 if it goes on, 0 if it has ended well. */
export function endOf(pid: i32, waits: boolean, usage: BigInt64Array): int {
  const opened = pid < 0 ? pid : sys.openProcess(pid);
  if (typeof opened === "number") return 1;
  using process = opened;
  const info = new Int32Array(32);
  if (sys.waitFor(3, process, info, waits ? 4 : 5, usage) >= 0 && info[4] === 0) return -1;
  return info[2] === 1 && info[6] === 0 ? 0 : 1;
}

let leaving: Batch[] = [];

/** It takes the system a while to clear up after a process. */
export function bury(): void {
  leaving = leaving.slice().filter(b => {
    const usage = new BigInt64Array(18);
    if (b.endOfProcess(usage) < 0) return true;
    const [user, system] = [0, 2].map(i => Number(usage[i]) * 1000 + Math.round(Number(usage[i + 1]) / 1000));
    if (tells) console.error(`  ${b.name.slice(b.name.lastIndexOf("/") + 1)} took ${user} + ${system} ms, ${usage[8]} faults`);
    return false;
  });
}

const MOST_SECONDS = 20;

/** An addition, which a copy of the process makes. */
export class Batch {
  hasFailed = false;
  /** It has not been tried. */
  isCalledOff = false;
  isOver = false;
  /** It does not give way to the programs. */
  isFirm = false;
  /** How many more that copy makes */
  following = 0;
  private after: Batch | null = null;
  private pid: i32 = -1;
  private word: Lines | null = null;
  readonly entries: Var[] = [];
  readonly fills: Filling[] = [];
  /** By what is loaded before it */
  readonly filledBefore = new Set<int>();
  places: string[] = [];
  jobs: Job[] = [];

  constructor(
    readonly name: string,
    /** 0: it has no copies of functions. */
    readonly delivery: int,
    readonly clients: Client[],
    readonly isHasty: boolean,
  ) {}

  /** One after the other. `make` says how it has ended, as `look` does. */
  static begin(all: Batch[], make: (b: Batch) => string): void {
    const ends = socketPair(1);
    if (typeof ends === "number") throw new Error("There are no more descriptors");
    const [one, other] = ends;
    const here = new Lines(one), to = new Lines(other);
    const makeAll = (): void => {
      if (!all[0].isFirm) standBack();
      endAfterWork(MOST_SECONDS);
      for (const b of all) {
        const end = make(b);
        to.send(end);
        if (end !== "+") break;
      }
    };
    all.forEach((b, i) => {
      b.after = i === 0 ? null : all[i - 1];
      b.following = all.length - 1 - i;
      b.word = here;
    });
    const pid = apart(0, makeAll);
    to.close();
    for (const b of all) b.pid = pid;
  }

  get hasBegun(): boolean {
    return this.after?.isOver !== false;
  }

  /** To wait for. */
  get number(): i32 {
    return this.word?.number ?? -1;
  }

  private wasHeard = false;

  /** `+` if it has just ended well, `-` if not well, `x` if it has been called off */
  look(waits: boolean): string {
    if (this.wasHeard || this.after?.wasHeard === false) return ".";
    const end = this.word!.next(waits);
    if (end === null && !this.word!.isClosed) return ".";
    this.wasHeard = true;
    if (this.following === 0) this.word!.close();
    if (this.following === 0) leaving.push(this);
    return end ?? "-";
  }

  hasJustEnded(looks: string): boolean {
    if (looks === ".") return false;
    this.isOver = true;
    this.hasFailed = looks !== "+";
    this.isCalledOff = looks === "x" || this.after?.hasFailed === true;
    return true;
  }

  /** Of the last one */
  get chain(): Batch[] {
    return [...(this.after?.chain ?? []), this];
  }

  isStopped = false;

  stop(): void {
    this.isStopped = true;
    if (this.pid > 0 && !this.wasHeard) sys.kill(this.pid, 9);
  }

  /** -1 as long as it is there */
  endOfProcess(usage: BigInt64Array): int {
    return endOf(this.pid, false, usage);
  }
}

/** What the copies count on that have been ordered at the same time. */
export class Plan {
  readonly batches: Batch[] = [];
  isSent = false;
  /** How many have not begun. */
  missing = 0;

  constructor(
    readonly name: string,
    readonly renewed: Client[],
    readonly addsStages: boolean,
    /** It takes effect together with all its copies. */
    readonly isHeld: boolean,
  ) {}
}

export const NOT_YET = 1 << 30;

let translator = "";
const lifeline: Lines[] = [];

/** The command for bun/cc, if there is one. */
function ownCompiler(): string[] {
  const named = getenv("DOUGH_CC");
  return named !== undefined ? [named] : compilers.has("cc") ? ["/proc/self/exe", "cc"] : [];
}

export function flagsForAdditions(): string[] {
  const modern = isArm64() ? [] : simd256() === null ? ["-mno-avx2"] : "-mavx2 -mfma -mbmi -mbmi2 -mlzcnt -mmovbe".split(" ");
  // The processors that mind where a jump lies are older than these instructions.
  const jumps = sha128() === null ? [] : ["-mno-branches-within-32B-boundaries"];
  return ["-O2", "-w", "-fno-math-errno", "-fvisibility=hidden", "-shared", "-Wl,-z,private-names", ...modern, ...jumps];
}

/** bun/cc as a part of this program, which has read what all additions begin with */
export abstract class Translator {
  abstract serve(listener: Descriptor, lifeline: i32, lessons: string, sign: string, copies: int): void;
  /** Once in a process. It returns what is wrong. */
  abstract finish(rest: string, out: string, isQuick: boolean): string;
}

export const translators: ((flags: string[], beginning: string) => Translator)[] = [];
let inside: Translator | null = null;

/** An image is only used by a processor like the one that has made it. */
export function putTranslatorInImage(beginning: string): void {
  inside = translators.at(0)?.(flagsForAdditions(), beginning) ?? null;
}

/** What there is to learn about an image may have come with it. See tools/ahead.sh. */
function lessonsFor(beside: string): string {
  const image = getenv("DOUGH_IMAGE");
  const since = (path: string): number => statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  return (image !== undefined && since(image + ".warm") >= since(image) ? image : beside) + ".warm";
}

function serveInCopy(by: Translator, listener: Descriptor, ours: Lines, theirs: i32, lessons: string): void {
  const serve = (): void => {
    ours.close();
    closeSync(0);
    by.serve(listener, theirs, lessons, translator + ".awake", Math.min(Math.max(processorsInAll() >> 1, 3), 8));
  };
  apart(0, serve);
}

/** It stays, and reads only once what all additions begin with. */
export function startTranslator(beside: string, beginning: string): void {
  const cc = ownCompiler(), ends = cc.length === 0 ? -1 : socketPair(1);
  if (typeof ends === "number") return;
  const [one, other] = ends;
  using theirs = new Lines(one);
  const ours = new Lines(other);
  lifeline.push(ours);
  translator = beside + ".cc";
  for (const left of [translator, translator + ".awake"]) if (existsSync(left)) unlinkSync(left);
  if (inside !== null && getenv("DOUGH_CC") === undefined) {
    using listener = listenAt(translator);
    if (listener !== null) serveInCopy(inside, listener, ours, theirs.number, lessonsFor(beside));
    return;
  }
  writeFileSync(beside + ".h", beginning);
  const args = [...cc.slice(1), ...flagsForAdditions(), "--ahead=" + beside + ".h", "--serve=" + translator];
  start(cc[0], args, ["DOUGH_THREADS=0", "DOUGH_GC_NURSERY=67108864"], theirs.number);
}

export function hasTranslator(): boolean {
  return translator !== "";
}

/** It will be needed soon. */
export function alertTranslator(): void {
  if (hasTranslator() && !existsSync(translator + ".awake")) Lines.to(translator)?.close();
}

export function translate(name: string, isHasty: boolean, isLast: boolean): boolean {
  if (isLast && inside !== null && getenv("DOUGH_CC") === undefined) return inside.finish(name + ".0.c", name + ".so", isHasty) === "";
  if (!hasTranslator()) return endOf(finishAddition([name, "", "", "alone"]), true, new BigInt64Array(18)) === 0;
  using to = Lines.to(translator);
  to?.send(name + ".0.c\t" + name + ".so\t-O" + (isHasty ? 1 : 2) + "\t" + respectedClaim());
  const wrong = to?.next(true) ?? "The C compiler does not answer";
  if (wrong !== "") console.error(wrong);
  return wrong === "";
}
