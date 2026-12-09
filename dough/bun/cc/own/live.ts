// The first time: C is compiled quickly, and what is hot once more while it runs. That is done by a process of its own. See live.c.txt.
import { apart, atomicAdd, atomicExchange, atomicLoad, compareExchange, getenv, int, latin1 } from "dough";
import { load32, load64, store32, store64, sys, u64 } from "dough";
import { type Bytes, bytesOf, isSame } from "../../rust/bytes.ts";
import {
  AREAS,
  areaOf,
  BSS,
  CODE,
  Compiler,
  compilerCompileToRun,
  compilerCounterRanOut,
  compilerFirstCall,
  compilerHandIn,
  compilerHasWork,
  compilerLeaveWork,
  compilerTakeWork,
  compilerWork,
  CONSTANTS,
  DATA,
  G_DEFINED,
  Export,
  Interrupted,
  linkGlobal,
  Machine,
  newOptions,
  SLOTS,
  SOON,
  Source,
  STUBS,
  ThrownDiagnostic,
  ValueType,
  WORDS,
} from "../all.ts";
import { Settings } from "../opt/pipeline.ts";
import { Optimizer } from "../opt/program.ts";
import { NAME_OF_ANSWER } from "../opt/wide.ts";
import { World } from "../opt/world.ts";
import { Buf } from "./buf.ts";
import { AT_DESCRIPTION, AT_FORMER, AT_NUMBER, AT_ROOM_TO_START, BYTES_IN_COMMON, Common, VARIABLE } from "./common.ts";
import { optimizerFor } from "./driver.ts";
import { Host, Region, textOf, utf8Of } from "./host.ts";
import text from "./live.c.txt" with { type: "text" };
import { HERE } from "./machine.ts";
import { askedOf, complaintOf, heed, isMain, lineOf, Made, Notes, OF_ENGINE, prepare, withStack } from "./module.ts";

const enum At {
  FirstCall = 0,
  CounterRanOut = 8,
  Wide = 16,
  Bell = 64,
  Sleeps = 128,
  News = 132,
  Wanted = 136,
  Turn = 140,
  Spins = 144,
  Awaited = 148,
  Sleepers = 192,
  Compiler = 256,
  Tops = 320,
  Filled = 340,
  Constructors = 344,
  Destructors = 348,
  Void = 352,
  Summoned = 356,
  Imported = 360,
  Files = 384,
  EndsOfAreas = 448,
  Boxes = 4 << 10,
  /** The address of the list of variables, the list of arguments */
  Command = 8 << 10,
  Text = 16 << 10,
  Lists = 64 << 10,
  Outcomes = 256 << 10,
  /** How many, and these */
  Answers = 640 << 10,
  Ways = 768 << 10,
  EndOfControl = 1 << 20,
}
const enum Box {
  State = 0,
  Wish = 4,
  Number = 8,
  Place = 12,
  Left = 16,
  Asked = 20,
  Answered = 24,
  Question = 28,
  Target = 32,
  Result = 40,
  Answer = 48,
  Size = 64,
}
const enum Way {
  Target = 16,
  Size = 48,
}
const enum State {
  Taken = 1,
  Posted,
  /** It cannot be taken back any more. */
  Seen,
  Done,
  Wrong,
}
const enum Wish {
  Begun,
  Called,
  /** To answer questions */
  Attends,
  HotAndWaits,
  Hot,
}
const enum Question {
  Address,
  Library,
  Room,
}
const BOXES = 64;
/** A bit of the word behind a counter. Below it is the number of a way, above it that of a turn. */
const TOLD = 1 << 13;
const TURNS = 1 << 18;
const OF_NO_LIBRARY = 64;
const PRIVATE = [DATA, DATA + 1, DATA + 2, BSS, WORDS];
/** For tables of labels, of which each compilation has its own */
const SPARE = 1 << 20;
const LANES = 3;
const BYTES_OF_LANE = 160 << 20;
const BYTES_OF_OUTCOME = 1 << 17;
/** So often nothing has happened for some milliseconds */
const IDLE = 100;
/** To make a copy holds up a program that calls what it has not called yet. It waits for a pause of so many milliseconds, but no longer than that. */
const PAUSE = 1;
const PATIENCE = 15;
/** What is compiled ahead may not have these errors. */
const WAYS_OUT = ["undefined ", "unsupported", "there is not enough memory", "the program is too large"];
const NEVER = 0x7ffffff0n;
const WORDS_FOR_OPTIMIZER = ["-O2", "-fno-strict-aliasing"];
const OF_LIBRARY =
  "at_quick_exit pthread_atfork pthread_create pthread_exit thrd_create thrd_exit __dso_handle sigaction signal __sysv_signal";
/** After these it may do harm to start a process. */
const OF_JAILS = ["prctl", "seccomp_load", "setns", "syscall", "unshare"];
/** What these are given is due when a library is closed. */
const OF_ENDS = ["atexit", "at_quick_exit", "on_exit", "pthread_atfork", "__cxa_atexit", "__dso_handle"];
const HELPERS =
  "setjmp longjmp shift128 divide128 int128_to_double int128_to_float long_double_to_int128 double_to_int128 lock unlock float_from_half " +
  "half_from_long_double half_from_double machine_has";

export function textOfLauncher(): string {
  const shared = [
    [0, At.EndOfControl, 3],
    [At.EndOfControl, AREAS[DATA], 1],
    [AREAS[STUBS], AREAS[STUBS + 1], 5],
    [AREAS[SLOTS], AREAS[SLOTS + 1], 3],
    [AREAS[CODE], BYTES_IN_COMMON, 5],
  ];
  const helpers = [...OF_LIBRARY.split(" "), ...HELPERS.split(" ").map(it => "__bun_cc_" + it)];
  const numbers: [string, int][] = [
    ["WIDE", At.Wide],
    ["BELL", At.Bell],
    ["SLEEPS", At.Sleeps],
    ["NEWS", At.News],
    ["WANTED", At.Wanted],
    ["TURN", At.Turn],
    ["SPINS", At.Spins],
    ["AWAITED", At.Awaited],
    ["SLEEPERS", At.Sleepers],
    ["COMPILER", At.Compiler],
    ["TOPS", At.Tops],
    ["FILLED", At.Filled],
    ["CONSTRUCTORS", At.Constructors],
    ["DESTRUCTORS", At.Destructors],
    ["VOID", At.Void],
    ["BOXES", At.Boxes],
    ["TEXT", At.Text],
    ["LISTS", At.Lists],
    ["TAKEN", State.Taken],
    ["POSTED", State.Posted],
    ["DONE", State.Done],
    ["WRONG", State.Wrong],
    ["BEGUN", Wish.Begun],
    ["CALLED", Wish.Called],
    ["HOT", Wish.Hot],
    ["ATTENDS", Wish.Attends],
    ["HOT_AND_WAITS", Wish.HotAndWaits],
    ["WAYS", At.Ways],
    ["TOLD", TOLD],
    ["ADDRESS", Question.Address],
    ["LIBRARY", Question.Library],
    ["ROOM", Question.Room],
    ["COUNT_OF_BOXES", BOXES],
    ["SOON", int(SOON)],
    ["SUMMONED", At.Summoned],
    ["IMPORTED", At.Imported],
    ["FILES", At.Files],
    ["COMMAND", At.Command],
    ["ROOM_TO_START", AT_ROOM_TO_START],
    ["FORMER", AT_FORMER],
    ["NUMBER", AT_NUMBER],
  ];
  return [
    ...numbers.map(([name, value]) => `#define AT_${name} ${value}`),
    `#define AT_VARIABLE "${VARIABLE}="`,
    `#define AT_SHARED ${shared.map(it => `{${it.join()}}`).join()}`,
    `#define AT_PRIVATE ${PRIVATE.map(it => AREAS[it]).join()}`,
    `#define AT_ENDS_OF_PRIVATE ${PRIVATE.map(it => AREAS[it + 1]).join()}`,
    `#define AT_HELPERS(each) ${helpers.map(it => `each(${it})`).join(" ")}`,
    text,
  ].join("\n");
}

class Gone extends Error {}

class Talk {
  hasBegun = false;
  /** Whose wish is being seen to, or 0 */
  serving: u32 = 0;
  /** In a copy of the process */
  isMute = false;
  /** What the process that runs the program has compiled is compiled again, so as to go on from there. */
  repeats = false;
  /** The process that goes on is started by the program. */
  summons = false;
  isUnfit = false;
  private asked: u32 = 0;
  private answered: u32 = 0;

  constructor(readonly common: Common) {}

  get bytes(): View<Uint8Array> {
    return this.common.bytes;
  }

  look(at: u32): u32 {
    return int(atomicLoad(this.bytes, at, 2) & 0xffffffffn);
  }

  put(at: u32, value: u32): void {
    atomicExchange(this.bytes, at, 2, u64(value));
  }

  tell(): void {
    atomicAdd(this.bytes, At.News, 2, 1n);
    if (this.look(At.Sleepers) !== 0) this.common.wake(At.News);
  }

  ring(): void {
    atomicAdd(this.bytes, At.Bell, 2, 1n);
    if (this.look(At.Sleeps) !== 0) this.common.wake(At.Bell);
  }

  /** False if the time is up */
  listen(rung: u32, ms: int): boolean {
    for (let turns = 0; turns < (this.common.processors > 1 ? 50000 : 0); turns++) if (this.look(At.Bell) !== rung) return true;
    this.put(At.Sleeps, 1);
    this.common.wait(At.Bell, rung, ms);
    this.put(At.Sleeps, 0);
    if (this.look(At.Bell) !== rung) return true;
    if (this.common.isAlone(this.hasBegun)) throw new Gone();
    return false;
  }

  /** The next box behind that one in which there is such a wish or one before it, or 0 */
  posted(behind: u32, last: Wish): u32 {
    for (let i = 1; i <= BOXES; i++) {
      const box = At.Boxes + ((behind + i * Box.Size) & (BOXES * Box.Size - 1));
      if (this.look(box + Box.State) < State.Posted || this.look(box + Box.Wish) > last) continue;
      if (compareExchange(this.bytes, box + Box.State, 2, u64(State.Posted), u64(State.Seen)) > u64(State.Seen)) continue;
      if (this.look(box + Box.State) !== State.Seen) continue;
      this.hasBegun = true;
      return box;
    }
    return 0;
  }

  write(words: string): void {
    const all = utf8Of(words).subarray(0, At.Lists - At.Text - 1);
    this.bytes.set(all, At.Text);
    this.bytes[At.Text + all.length] = 0;
  }

  ask(question: Question, words: string): u64 {
    if (this.isMute) return 0n;
    const note = At.Answers + ++this.answered * 8;
    if (this.repeats) return this.answered <= this.look(At.Answers) ? load64(this.bytes, note) : 0n;
    this.write(words);
    const here = this.common.answer(question);
    if (here !== null && note >= At.Ways) return 0n;
    if (here !== null) return (store64(this.bytes, note, here), this.put(At.Answers, this.answered), here);
    for (let box = this.serving, isPut = false; ;) {
      const rung = this.look(At.Bell);
      box ||= this.posted(0, Wish.HotAndWaits);
      this.put(At.Wanted, box === 0 ? 1 : 0);
      if (box !== 0 && !isPut) {
        store32(this.bytes, box + Box.Question, question);
        this.put(box + Box.Asked, ++this.asked);
        this.tell();
        isPut = true;
      }
      if (box !== 0 && this.look(box + Box.Answered) === this.asked) {
        const answer = load64(this.bytes, box + Box.Answer);
        if (box === this.serving) return answer;
        this.put(box + Box.State, State.Posted);
        this.tell();
        return answer;
      }
      if (this.listen(rung, 100) || box === 0) continue;
      // It may have been stopped or killed.
      this.put(At.Wanted, 1);
      const other = this.posted(box, Wish.HotAndWaits);
      isPut = other === box;
      box = other;
    }
  }
}

class LiveHost extends Host {
  private readonly numbers: u8[] = [];

  constructor(
    private readonly talk: Talk,
    private readonly closes: boolean,
  ) {
    super();
  }

  override symbol(name: Bytes): u64 {
    const word = latin1(name);
    const isUnfit =
      OF_ENGINE.some(it => word.startsWith(it)) ||
      (this.talk.summons && OF_JAILS.includes(word)) ||
      (this.closes && OF_ENDS.includes(word));
    if (isUnfit) return ((this.talk.isUnfit = true), 0n);
    const definer = this.numbers.length === 0 ? null : this.libraries.definerOf(word);
    const number = definer === null ? OF_NO_LIBRARY : this.numbers[this.libraries.all.indexOf(definer)];
    return this.talk.ask(Question.Address, String.fromCharCode(number) + word);
  }

  override linkWith(library: Bytes, directories: Bytes[]): boolean {
    const isFound = super.linkWith(library, directories);
    while (this.numbers.length < this.libraries.all.length) {
      const number = this.talk.ask(Question.Library, this.libraries.all[this.numbers.length].path);
      this.numbers.push(number === 0n ? OF_NO_LIBRARY : int(number & 63n));
    }
    return isFound;
  }
}

class LiveRegion extends Region {
  /** Pages that would be zeros otherwise, from and to */
  readonly filled: u32[] = [];
  /** By area */
  readonly ends: u32[] = AREAS.map((_, area): u32 => (area === CODE ? BYTES_IN_COMMON - LANES * BYTES_OF_LANE : AREAS[area + 1]));
  /** For tasks */
  private readonly constants: Buf[] = [new Buf(), new Buf()];
  hasGrown = false;
  runs = false;
  isSpoiled = false;

  /** That has run out, with what it has held then, and from now on where it starts */
  counter: u32 = 0;
  left: u32 = 0;

  private readonly written: [u32, Bytes][] = [];

  constructor(
    private readonly talk: Talk,
    readonly isImported: boolean,
  ) {
    super();
  }

  base(): u64 {
    return this.talk.common.base;
  }

  provide(part: [u32, u32]): boolean {
    return !this.isSpoiled && part[1] <= this.ends[areaOf(part[0])];
  }

  read(at: u32, into: Bytes): void {
    if (at === this.counter) store32(into, 0, this.left);
    else into.set(this.talk.bytes.subarray(at, at + into.length));
  }

  byteAt(at: u32): u8 {
    const copy = this.constants[areaOf(at)];
    const from = at - AREAS[areaOf(at)];
    return from >= 0 && from < copy.length ? copy.room[from] : 0;
  }

  write(at: u32, bytes: Bytes): void {
    if (bytes.length === 0) return;
    if (!this.talk.repeats) this.talk.bytes.set(bytes, at);
    else if (!PRIVATE.includes(areaOf(at)) && areaOf(at) !== SLOTS) this.written.push([at, bytes.slice()]);
    if (areaOf(at) <= CONSTANTS && at >= AREAS[0]) this.keep(areaOf(at), at - AREAS[areaOf(at)], bytes);
    if (areaOf(at) !== BSS && areaOf(at) !== WORDS) return;
    this.filled.push(at - (at & 4095), at + bytes.length + (-(at + bytes.length) & 4095));
    this.isSpoiled ||= this.runs;
  }

  private keep(area: usize, from: u32, bytes: Bytes): void {
    const copy = this.constants[area];
    if (from + bytes.length > copy.length) copy.resize(from + bytes.length, 0);
    copy.room.set(bytes, from);
  }

  store(at: u32, word: u64): void {
    if (at === this.counter) this.talk.put(at, (this.left = int(word & 0xffffffffn)));
    else if (!this.talk.repeats) atomicExchange(this.talk.bytes, at, 3, word);
  }

  canGrow(): boolean {
    return (this.hasGrown = !this.isImported && this.talk.ask(Question.Room, "") !== 0n);
  }

  /** It has come out as the first time. */
  isRepeated(ends: u32[]): boolean {
    const isThere = (k: int): boolean => {
      const [at, bytes] = this.written[k];
      const isWrittenOver = this.written.some((it, n) => n > k && it[0] < at + bytes.length && at < it[0] + it[1].length);
      return isWrittenOver || isSame(bytes, this.talk.bytes.subarray(at, at + bytes.length));
    };
    return ends.every((end, area) => end === this.talk.look(At.EndsOfAreas + area * 4)) && this.written.every((_, k) => isThere(k));
  }
}

/** A part of the room for code, and the copy of the process that writes there */
class Lane {
  pid: i32 = 0;
  nothing: u32[] = [];

  constructor(
    public from: u32,
    readonly end: u32,
    /** How many words, plus one, and these */
    readonly outcome: u32,
  ) {}
}

class Service {
  private readonly lanes: Lane[] = [];
  private readonly settings = new Settings();
  private world: World | null = null;
  private wrong = "";
  private ways: u32 = 0;
  private calledAt: number = 0;
  private wantedAt: number = 0;

  constructor(
    private readonly talk: Talk,
    private readonly region: LiveRegion,
    private readonly compiler: Compiler,
  ) {
    const lanes = Math.min(talk.common.processors - 1, LANES);
    for (let i = 0, from = region.ends[CODE]; i < lanes; i++, from += BYTES_OF_LANE)
      this.lanes.push(new Lane(from, from + BYTES_OF_LANE, At.Outcomes + i * BYTES_OF_OUTCOME));
  }

  private attempt(action: () => void): void {
    try {
      if (this.wrong === "") action();
      if (this.region.isSpoiled) this.wrong ||= "wrong 0 0 \n\nthere is not enough memory for the program";
    } catch (e) {
      if (!(e instanceof ThrownDiagnostic)) throw e;
      this.wrong = complaintOf(e).join("\n");
    }
  }

  private takeWork(): Gc<u32[]> {
    const nothing = compilerTakeWork(this.compiler);
    if (this.world === null) optimizerFor(WORDS_FOR_OPTIMIZER, this.compiler.tu.g.options, null, this.settings);
    if (this.talk.common.processors <= 2 || this.region.hasGrown) this.settings.little = Infinity;
    const { setsErrno, knowsLibrary, tellsApart } = this.settings;
    (this.world ??= new World(this.compiler.tu.g.link, setsErrno, knowsLibrary, tellsApart)).catchUp();
    return nothing;
  }

  private optimize(from: u32): Gc<u32[]> {
    return compilerWork(this.compiler, new Optimizer(this.settings, null, this.world), from);
  }

  private workAlone(): void {
    this.handIn(this.takeWork().length > 0 ? this.optimize(0) : []);
  }

  private handIn(outcome: u32[]): void {
    compilerHandIn(this.compiler, outcome);
    this.talk.put(At.Turn, (this.talk.look(At.Turn) % (TURNS - 1)) + 1);
  }

  private heat(box: u32, isAwaited: boolean): void {
    const { bytes } = this.talk;
    const [counter, target] = [load32(bytes, box + Box.Number), load64(bytes, box + Box.Target)];
    const at = new Interrupted(counter, load32(bytes, box + Box.Place), target, 0n, false);
    let code: u64 = 0n;
    this.region.counter = counter;
    this.region.left = load32(bytes, box + Box.Left);
    this.attempt(() => {
      code = compilerCounterRanOut(this.compiler, at);
      if (!isAwaited || !compilerHasWork(this.compiler)) return;
      while (compilerHasWork(this.compiler)) this.workAlone();
      at.waits = false;
      code = compilerCounterRanOut(this.compiler, at);
    });
    let latest = this.talk.look(counter + 4) % TOLD;
    const way = At.Ways + (this.ways + 1) * Way.Size;
    if (this.wrong !== "" || way + Way.Size > At.EndOfControl) this.region.store(counter, NEVER);
    else if (at.resumeAt !== 0n) {
      [at.place, latest, this.region.left].forEach((it, i) => store32(bytes, way + i * 4, it));
      [target, at.target, at.resumeAt, code].forEach((it, i) => store64(bytes, way + Way.Target + i * 8, it));
      latest = ++this.ways;
    }
    this.region.counter = 0;
    this.talk.put(counter + 4, latest + (at.waits ? this.talk.look(At.Turn) * 2 * TOLD : 0));
  }

  private answer(box: u32): void {
    const wish = this.talk.look(box + Box.Wish);
    if (wish === Wish.Hot) return (this.heat(box, false), this.talk.put(box + Box.State, 0));
    const mayBeWrong = wish <= Wish.Called;
    this.talk.serving = box;
    if (wish === Wish.HotAndWaits) this.heat(box, true);
    if (wish === Wish.Called)
      this.attempt(() => store64(this.talk.bytes, box + Box.Result, compilerFirstCall(this.compiler, this.talk.look(box + Box.Number))));
    this.talk.serving = 0;
    if (mayBeWrong) this.calledAt = performance.now();
    if (mayBeWrong && this.wrong !== "") this.talk.write(VARIABLE + "=" + this.wrong);
    this.talk.put(box + Box.State, mayBeWrong && this.wrong !== "" ? State.Wrong : State.Done);
    this.talk.tell();
  }

  private begin(lane: Lane): void {
    lane.nothing = this.takeWork().slice();
    if (lane.nothing.length === 0) return this.handIn([]);
    this.talk.put(lane.outcome, 0);
    lane.pid = apart(60, () => {
      this.talk.isMute = true;
      this.region.ends.fill(0);
      this.region.ends[CODE] = lane.end;
      this.attempt(() => {
        const outcome = this.optimize(lane.from);
        if (outcome.length * 4 + 4 > BYTES_OF_OUTCOME) return;
        outcome.forEach((word, i) => store32(this.talk.bytes, lane.outcome + 4 + i * 4, word));
        this.talk.put(lane.outcome, outcome.length + 1);
      });
      if (this.talk.look(lane.outcome) === 0) this.talk.put(lane.outcome, 1);
      this.talk.ring();
    });
    compilerLeaveWork(this.compiler);
    if (lane.pid < 0) this.talk.put(lane.outcome, 1);
  }

  private finish(lane: Lane, count: int): void {
    const outcome: u32[] = [];
    for (let i = 1; i < count; i++) outcome.push(load32(this.talk.bytes, lane.outcome + i * 4));
    lane.from = outcome.at(-1) ?? lane.from;
    lane.pid = 0;
    this.handIn(count > 1 ? outcome : lane.nothing);
  }

  private bury(): void {
    const [status, usage] = [new Int32Array(1), new BigInt64Array(18)];
    for (let pid = sys.waitForNumber(-1, status, 1, usage); pid > 0; pid = sys.waitForNumber(-1, status, 1, usage))
      for (const lane of this.lanes) if (lane.pid === pid && this.talk.look(lane.outcome) === 0) this.talk.put(lane.outcome, 1);
  }

  /** Copies do it if the program may have to wait for what it has not called yet. */
  private seeToWork(): boolean {
    if (this.region.hasGrown) return this.seeToLanes();
    if (this.wrong !== "" || !compilerHasWork(this.compiler)) return false;
    this.attempt(() => this.workAlone());
    return true;
  }

  private isDue(): boolean {
    const now = performance.now();
    this.wantedAt ||= now;
    if (now - this.calledAt < PAUSE && now - this.wantedAt < PATIENCE) return false;
    this.wantedAt = 0;
    return true;
  }

  private seeToLanes(): boolean {
    let did = false;
    for (const lane of this.lanes) {
      const count = lane.pid === 0 ? 0 : this.talk.look(lane.outcome);
      if (count > 0) this.attempt(() => this.finish(lane, count));
      const isWanted = lane.pid === 0 && this.wrong === "" && compilerHasWork(this.compiler) && this.isDue();
      if (isWanted) this.attempt(() => this.begin(lane));
      did ||= (count > 0 && this.wrong === "") || isWanted;
    }
    return did;
  }

  run(compileAhead: () => void): void {
    let idle = 0;
    try {
      for (let box = 0; ;) {
        const rung = this.talk.look(At.Bell);
        const next = this.talk.posted(box, Wish.Hot);
        if (next !== 0) this.answer((box = next));
        if (next !== 0 || this.seeToWork() || this.talk.listen(rung, this.wantedAt > 0 ? PAUSE : idle < IDLE ? 5 : 500)) continue;
        this.bury();
        if (++idle === IDLE) apart(0, compileAhead);
      }
    } catch (e) {
      if (!(e instanceof Gone)) throw e;
    }
    for (const lane of this.lanes) if (lane.pid > 0) sys.kill(lane.pid, 9);
    if (idle < IDLE) compileAhead();
  }
}

const usesNapi = ({ signature }: Export): boolean =>
  [signature.result, ...signature.parameters].some(it => it === ValueType.NapiEnv || it === ValueType.NapiValue);

function describe(talk: Talk, region: LiveRegion, compiler: Compiler): boolean {
  const { constructors, destructors, exports } = compiler.interface_;
  const main = exports.find(isMain);
  const link = compiler.tu.g.link;
  if ((main === undefined) !== region.isImported || exports.some(usesNapi) || (region.isImported && link.threadLocals.length > 0))
    return false;
  if (region.isSpoiled || talk.isUnfit) return false;
  const lists = [...region.filled.map(it => u64(it)), main?.address ?? 0n, ...constructors, ...destructors];
  if (lists.length * 8 > AT_ROOM_TO_START - At.Lists || (talk.repeats && !region.isRepeated(link.top))) return false;
  talk.repeats = false;
  link.top.forEach((end, area) => store32(talk.bytes, At.EndsOfAreas + area * 4, end));
  lists.forEach((word, i) => store64(talk.bytes, At.Lists + i * 8, word));
  store32(talk.bytes, At.Filled, region.filled.length >> 1);
  store32(talk.bytes, At.Constructors, constructors.length);
  store32(talk.bytes, At.Destructors, destructors.length);
  store32(talk.bytes, At.Void, main?.signature.result === ValueType.Void ? 1 : 0);
  PRIVATE.forEach((area, i) => {
    if (!region.hasGrown) region.ends[area] = link.top[area] + (area < STUBS ? SPARE : 0);
    store32(talk.bytes, At.Tops + i * 4, region.ends[area]);
  });
  const answer = link.syms[linkGlobal(link, bytesOf(NAME_OF_ANSWER), false)];
  if ((answer.fl & G_DEFINED) === 0) [answer.addr, answer.size] = [link.base + u64(At.Wide), 1];
  answer.fl |= G_DEFINED;
  region.runs = true;
  return true;
}

const optimizesAfter = (): int => parseInt(getenv("BUN_DEBUG_C_OPTIMIZE_AFTER") ?? "") | 0;
const isAwaited = (common: Common): boolean => common.processors === 1 || optimizesAfter() > 0;

/** A text says what is wrong. If it is empty, the program has to be compiled ahead. */
function compile(path: string, request: string, talk: Talk, region: LiveRegion, witness: Notes | null): Compiler | string {
  const [options, host] = [newOptions(HERE), new LiveHost(talk, request !== "")];
  if (optimizesAfter() > 0) options.optimizesAfter = optimizesAfter();
  options.offers = region.isImported;
  host.witness = witness;
  try {
    const more = heed(request, options);
    prepare(options, host, WORDS_FOR_OPTIMIZER);
    const machine = new Machine(region, At.FirstCall, At.CounterRanOut, !isAwaited(talk.common));
    const compiler = compilerCompileToRun(host, options, machine, [new Source(utf8Of(path), null), ...more]);
    const it = compiler.interface_;
    if (request !== "") it.exports.length = 0;
    for (const each of askedOf(compiler.tu.g.link, path, request)) it.exports.push(each);
    return (request === "" || it.destructors.length === 0) && describe(talk, region, compiler) ? compiler : "";
  } catch (e) {
    if (e instanceof Gone) return "";
    if (!(e instanceof ThrownDiagnostic)) throw e;
    return host.mayBeOfSkipping(e) || WAYS_OUT.some(it => e.error.message.startsWith(it)) ? "" : complaintOf(e).join("\n");
  }
}

/** It returns when the program has ended. What is imported has been compiled by the process that runs it. */
export function serveProgram(path: string, request: string, isImported: boolean, common: Common, compileAhead: () => void): void {
  const talk = new Talk(common);
  const region = new LiveRegion(talk, isImported);
  talk.hasBegun = talk.repeats = isImported;
  talk.put(At.Spins, common.processors > 1 ? 5000 : 0);
  talk.put(At.Awaited, isAwaited(common) ? 1 : 0);
  talk.put(At.Summoned, 1);
  talk.put(At.Turn, 1);
  common.hold(At.Compiler);
  const compiler = isImported && common.isAlone(true) ? "" : withStack(() => compile(path, request, talk, region, null));
  if (compiler instanceof Compiler) return withStack(() => new Service(talk, region, compiler).run(compileAhead));
  if (isImported) return compileAhead();
  talk.write(compiler === "" ? "" : VARIABLE + "=" + compiler);
  talk.put(At.Compiler, 1 << 30);
  talk.tell();
}

function writeCommand(talk: Talk, words: string[], variables: string[]): boolean {
  const all = [...words, ...variables].map(it => utf8Of(it + "\0"));
  let at = At.Command + (all.length + 3) * 8;
  if (all.reduce<number>((sum, it) => sum + it.length, at) > At.Text) return false;
  store64(talk.bytes, At.Command, talk.common.base + u64(At.Command + (words.length + 2) * 8));
  all.forEach((it, i) => {
    store64(talk.bytes, At.Command + (i + (i < words.length ? 1 : 2)) * 8, talk.common.base + u64(at));
    talk.bytes.set(it, at);
    at += it.length;
  });
  return (talk.summons = true);
}

/** In the process that runs it. `words` start the one that goes on. `file` is the description. Null if it has to be compiled ahead */
export function compileToImport(
  path: string,
  request: string,
  key: string,
  common: Common,
  words: string[],
  variables: string[],
): Made | null {
  const [talk, notes] = [new Talk(common), new Notes(true)];
  const region = new LiveRegion(talk, true);
  if (isAwaited(common) || !writeCommand(talk, words, variables)) return null;
  talk.put(At.Turn, 1);
  const compiler = withStack(() => compile(path, request, talk, region, notes));
  if (compiler === "" || notes.lines.has("once")) return null;
  if (!(compiler instanceof Compiler)) return new Made(null, [...notes.lines, compiler].join("\n"));
  const lines = compiler.interface_.exports.map(it => lineOf(it, int(it.address - common.base)));
  const description = utf8Of([key, ...lines, "", ...notes.lines].join("\n"));
  if (AT_DESCRIPTION + 4 + description.length > At.Outcomes) return null;
  store32(talk.bytes, AT_DESCRIPTION, description.length);
  talk.bytes.set(description, AT_DESCRIPTION + 4);
  return new Made(description, "");
}
