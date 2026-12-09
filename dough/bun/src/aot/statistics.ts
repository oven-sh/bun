"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, isAsciiDigit, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, orNull, orderOf } from "../../rust/core.ts";
import { Formatter, displayed, shownFloat64 } from "../../rust/formatting.ts";
import { saturatingAddU64, saturatingMulU64, saturatingSubU64 } from "../../rust/integers.ts";
import { ToRef } from "../../rust/pointers.ts";
import { nanoseconds } from "../../rust/system.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, filled, only, pinned, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Relaxed, catchUp, int, letters, u64, wrapU64 } from "dough";
import { USE_MIMALLOC } from "../bun-alloc/index.ts";
import { Step, setStepOfBuild } from "../bun-core/current-work.ts";
import { BUN_JSC_LOGAOTPHASETIMES } from "../bun-core/env-var.ts";
import { COUNTS, FILE_STEP_ALL, type InstructionCounter, fileStepName } from "../bun-core/file-steps.ts";
import { ThrownParseIntError, parseInt } from "../bun-core/fmt.ts";
import { startTime } from "../bun-core/global.ts";
import { Destination, printTo } from "../bun-core/output.ts";
import { split } from "../bun-core/string/immutable.ts";
import { fdCwd } from "../bun-core/util.ts";
import { STAGE_ALL, STATISTIC_ID_COUNT, Stage, StatisticId, stageName, stageTime } from "../codegen/aot-schema-interface.ts";
import { i32TryFromTryFrom, i32TryFromWide, usizeTryFromTryFrom, usizeTryFromWide } from "../common/answers.ts";
import { flush } from "../model/core/output.ts";
import { DURATION_ZERO, type Duration } from "../model/core/time.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import { miProcessInfo } from "../model/mimalloc-sys/mimalloc.ts";
import type { Instant } from "../model/std/time.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import { iterate } from "../sys/index.ts";
import { GuardedBy2 } from "../threading/guarded.ts";

const FILE_STEPS_COUNTS_AT_HAND: Inline<Lasting<Lasting<u64[]>[]>, 14> = COUNTS.slice();

export class Statistics implements Value {
  constructor(public values: Lasting<u64[]>) {}

  moved(): Statistics {
    return new Statistics(this.values);
  }

  static default(): Pinned<Statistics> {
    "use inline";
    return new Statistics(vecOf(filled(STATISTIC_ID_COUNT, 0n)).all());
  }

  get(this: Pinned<Statistics>, id: StatisticId): u64 {
    return this.values[id];
  }

  count(this: Pinned<Statistics>, id: StatisticId, amount: u64): void {
    "use inline";
    if (id !== StatisticId.None) this.values[id] = saturatingAddU64(this.values[id], amount);
  }

  addTime(this: Pinned<Statistics>, stage: Stage, time: Duration): void {
    const wide = new Wide(time, 0n);
    const nanoseconds = !new Wide(0xffffffffffffffffn, 0n).isBelow(wide) ? wide.low : 0xffffffffffffffffn;
    this.count(stageTime(stage), nanoseconds);
  }
}

export class StageClock implements Value {
  constructor(
    readonly times: Inline<Lasting<u64[]>, 16>,
    public running: [Stage, Instant] | null,
    public cpuAtStart: Duration,
    public kernelTimeAtStart: Duration,
    public instructionsAtStart: Instructions | null,
  ) {}

  moved(): StageClock {
    return new StageClock(this.times.slice(), this.running, this.cpuAtStart, this.kernelTimeAtStart, this.instructionsAtStart);
  }

  static new(): Pinned<StageClock> {
    "use inline";
    return new StageClock(
      /* times */ new Array<u64>(16).fill(DURATION_ZERO),
      /* running */ null,
      /* cpuAtStart */ DURATION_ZERO,
      /* kernelTimeAtStart */ DURATION_ZERO,
      /* instructionsAtStart */ null,
    );
  }

  start(this: Pinned<StageClock>, stage: Stage): void {
    if (this.running !== null) {
      this.stop();
    } else if (logsStages()) {
      logTimeOutsideStages(`in front of ${stageName(stage)}`);
    }
    this.running = [stage, nanoseconds(true)];
    if (logsStages()) {
      const info = processInfo();
      this.cpuAtStart = info.cpu;
      this.kernelTimeAtStart = info.inKernel;
      this.instructionsAtStart = soFar();
    }
    let step: Step | null;
    switch (stage) {
      case Stage.Load:
        step = Step.Load;
        break;
      case Stage.BindModules:
        step = Step.BindModules;
        break;
      case Stage.Check:
        step = Step.Check;
        break;
      case Stage.Lower:
        step = Step.Lower;
        break;
      case Stage.LinkAndEmit:
        step = Step.LinkAndEmit;
        break;
      default:
        step = null;
    }
    setStepOfBuild(step);
  }

  stop(this: Pinned<StageClock>): void {
    const old = this.running;
    this.running = null;
    if (old !== null) {
      const [stage, started] = old;
      const wall = saturatingSubU64(nanoseconds(true), started);
      this.times[stage] = wrapU64(this.times[stage] + wall);
      setStepOfBuild(null);
      if (logsStages()) {
        logFileSteps(stage);
        const info = processInfo();
        const cpu = saturatingSubU64(info.cpu, this.cpuAtStart);
        const inKernel = saturatingSubU64(info.inKernel, this.kernelTimeAtStart);
        const how = Formatter.with(1879048224, null, 6);
        const how2 = Formatter.with(1879048224, null, 6);
        const how3 = Formatter.with(1879048224, null, 6);
        printTo(
          Destination.Stderr,
          `AOT phase times: front end | ${stageName(stage)} | wall ${how.number(shownFloat64((Number(wall) / 1000000000) * 1000, how.precision))} ms | cpu ${how2.number(shownFloat64((Number(cpu) / 1000000000) * 1000, how2.precision))} ms | in the kernel ${how3.number(shownFloat64((Number(inKernel) / 1000000000) * 1000, how3.precision))} ms | resident ${int(u64(info.resident) >> 20n)} MB | peak ${int(u64(info.peak) >> 20n)} MB${displayed(new InstructionsSince(this.instructionsAtStart, soFar()))}\n`,
        );
        flush();
        const next = beginStep();
        using made = END_OF_LAST_LINE.lock();
        made.unsynchronizedValue = next;
      }
    }
  }

  timeOf(this: Pinned<StageClock>, stage: Stage): Duration {
    return this.times[stage];
  }

  addTo(this: Pinned<StageClock>, statistics: Pinned<Statistics>): void {
    "use inline";
    this.stop();
    for (const stage of STAGE_ALL) statistics.addTime(stage, this.timeOf(stage));
  }
}

class ProcessInfo implements Value {
  constructor(
    readonly cpu: Duration,
    readonly inKernel: Duration,
    readonly resident: usize,
    readonly peak: usize,
  ) {}

  static default(): ProcessInfo {
    return new ProcessInfo(/* cpu */ 0n, /* inKernel */ 0n, /* resident */ 0, /* peak */ 0);
  }
}

function processInfo(): ProcessInfo {
  const user: Gc<Ref<usize>> = new Ref<usize>(0);
  const system: Gc<Ref<usize>> = new Ref<usize>(0);
  const resident: Gc<Ref<usize>> = new Ref<usize>(0);
  const peak: Gc<Ref<usize>> = new Ref<usize>(0);
  if (!USE_MIMALLOC) return ProcessInfo.default();
  miProcessInfo(
    null,
    new ToRef<usize>(user),
    new ToRef<usize>(system),
    new ToRef<usize>(resident),
    new ToRef<usize>(peak),
    null,
    null,
    null,
  );
  return new ProcessInfo(
    /* cpu */ saturatingMulU64(u64(user.value + system.value), 0xf4240n),
    /* inKernel */ saturatingMulU64(u64(system.value), 0xf4240n),
    resident.value,
    ownPeak() ?? peak.value,
  );
}

function ownPeak(): usize | null {
  const status = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), letters("/proc/self/status")), ThrownSysErrorError);
  if (!(status instanceof ThrownSysErrorError)) {
    const lines = split(status.bytes(), letters("\n"));
    let line: Bytes | null = null;
    for (let next = lines.iteratorNext(); next !== null; next = lines.iteratorNext()) {
      if (startsWithText(next, "VmHWM:")) {
        line = next;
        break;
      }
    }
    if (line === null) return null;
    const digits = pinned(new Buf());
    for (const item of line) {
      if (!isAsciiDigit(item)) continue;
      digits.push(item);
    }
    const kilobytes: usize | null = orNull(
      () => parseInt<usize>(digits.bytes(), 10, usizeTryFromTryFrom, usizeTryFromWide),
      ThrownParseIntError,
    );
    if (kilobytes === null) return null;
    return kilobytes * 0x400;
  }
  return null;
}

export function logsStages(): boolean {
  return BUN_JSC_LOGAOTPHASETIMES.get() === true;
}

class Instructions implements Value {
  constructor(
    readonly withChildProcesses: u64,
    readonly ofThisProcess: u64 | null,
  ) {}
}

const INHERIT: u64 = 2n; // 1n << 1

const INHERIT_IN_THREADS_ALONE: u64 = 0x800000000n; // 1n << 35

function openCounters(inherit: u64): Vec<InstructionCounter> {
  const result = caught(() => Dir.open(letters("/proc/self/task")), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return new Vec<i32>();
  using folder = result;
  const entries = iterate(folder.fd);
  const counters = pinned(new Vec<i32>());
  for (;;) {
    const entry = caught(() => entries.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    const thread: i32 | null = orNull(() => parseInt<i32>(entry.name, 10, i32TryFromTryFrom, i32TryFromWide), ThrownParseIntError);
    const counter: InstructionCounter | null | undefined = thread !== null ? null : undefined;
    if (counter !== undefined && counter !== null) counters.push(counter);
    else if (counter !== undefined && counter === null && counters.length === 0) break;
  }
  return counters.moved();
}

function soFar(): Instructions | null {
  makeOnce(COUNTERS, 0, () => [pinned(openCounters(INHERIT)), pinned(openCounters(INHERIT | INHERIT_IN_THREADS_ALONE))]);
  catchUp();
  const [withChildProcesses, ofThisProcess] = COUNTERS[0]!;
  const sum = instructionsSumOf(withChildProcesses.all());
  if (sum === null) return null;
  return new Instructions(sum, instructionsSumOf(ofThisProcess.all()));
}

const COUNTERS: Lasting<([Pinned<Vec<i32>>, Pinned<Vec<i32>>] | null)[]> = only<[Pinned<Vec<i32>>, Pinned<Vec<i32>>] | null>(null);

function instructionsSumOf(counters: Lasting<InstructionCounter[]>): u64 | null {
  "use inline";
  if (counters.length === 0) return null;
  const sum: u64 = 0n;
  for (const counter of counters) {
  }
  return sum;
}

class InstructionsSince implements Value {
  constructor(
    readonly first: Instructions | null,
    readonly second: Instructions | null,
  ) {}

  fmt(f: Formatter): true | null {
    const { first: start, second: end } = this;
    if (!(start !== null && end !== null)) return true;
    const millions = (start: u64, end: u64): number => Number(saturatingSubU64(end, start)) / 1000000;
    const how = Formatter.with(1879048224, null, 6);
    f.add(` | instructions ${how.number(shownFloat64(millions(start.withChildProcesses, end.withChildProcesses), how.precision))} M`);
    const start2 = start.ofThisProcess;
    const end2 = end.ofThisProcess;
    if (start2 !== null && end2 !== null) {
      const how = Formatter.with(1879048224, null, 6);
      f.add(` | of this process alone ${how.number(shownFloat64(millions(start2, end2), how.precision))} M`);
      return true;
    }
    return true;
  }
}

function logFileSteps(stage: Stage): void {
  for (const item of FILE_STEP_ALL) {
    const item2 = FILE_STEPS_COUNTS_AT_HAND[item];
    const step = fileStepName(item);
    const instructions = Relaxed.exchange(item2, 0, 0n);
    const times = Relaxed.exchange(item2, 1, 0n);
    if (times === 0n) continue;
    const how = Formatter.with(1879048224, null, 6);
    printTo(
      Destination.Stderr,
      `AOT steps of files: ${stageName(stage)} | ${step} | ${times} times | instructions ${how.number(shownFloat64(Number(instructions) / 1000000, how.precision))} M\n`,
    );
  }
}

export class StepClock implements Value {
  constructor(
    readonly stage: Stage,
    public began: [Instant, Duration, Instructions | null] | null,
  ) {}

  static new(stage: Stage): Pinned<StepClock> {
    "use inline";
    return new StepClock(stage, logsStages() ? beginStep() : null);
  }

  logs(this: Pinned<StepClock>): boolean {
    return this.began !== null;
  }

  end(this: Pinned<StepClock>, step: string): void {
    const began2 = this.began;
    if (began2 === null) return;
    const [began, cpuAtStart, instructionsAtStart] = began2;
    const wall = saturatingSubU64(nanoseconds(true), began);
    const info = processInfo();
    const how = Formatter.with(1879048224, null, 6);
    const how2 = Formatter.with(1879048224, null, 6);
    printTo(
      Destination.Stderr,
      `AOT phase times: front end | ${stageName(this.stage)}: ${step} | wall ${how.number(shownFloat64((Number(wall) / 1000000000) * 1000, how.precision))} ms | cpu ${how2.number(shownFloat64((Number(saturatingSubU64(info.cpu, cpuAtStart)) / 1000000000) * 1000, how2.precision))} ms | resident ${int(u64(info.resident) >> 20n)} MB | peak ${int(u64(info.peak) >> 20n)} MB${displayed(new InstructionsSince(instructionsAtStart, soFar()))}\n`,
    );
    flush();
    this.began = beginStep();
  }

  endWith(this: Pinned<StepClock>, nameStep: () => string): void {
    "use inline";
    if (this.logs()) this.end(nameStep());
  }
}

function beginStep(): [Instant, Duration, Instructions | null] {
  "use inline";
  const cpu = processInfo().cpu;
  const instructions = soFar();
  return [nanoseconds(true), cpu, instructions];
}

const END_OF_LAST_LINE: Pinned<GuardedBy2<[Instant, Duration, Instructions | null] | null>> = GuardedBy2.new<
  [Instant, Duration, Instructions | null] | null
>(null);

function timeSinceProcessBegan(): Duration {
  const began = startTime();
  if (began.isZero()) return DURATION_ZERO;
  const nanoseconds = nanoTimestamp().saturatingSub(began);
  return !nanoseconds.isLess(new Wide(0n, 0n)) && !new Wide(0xffffffffffffffffn, 0n).isLess(nanoseconds) ? nanoseconds.low : 0n;
}

export function logTimeOutsideStages(name: string): void {
  if (!logsStages()) return;
  const info = processInfo();
  const instructions = soFar();
  const now = nanoseconds(true);
  const sinceProcessBegan = timeSinceProcessBegan();
  const made = END_OF_LAST_LINE.lock();
  let wall: u64;
  let cpuAtStart: u64;
  let instructionsAtStart: Instructions | null;
  try {
    const unsynchronizedValue = made.unsynchronizedValue;
    if (unsynchronizedValue !== null) {
      const [ended, cpuByThen, instructionsByThen] = unsynchronizedValue;
      wall = saturatingSubU64(now, ended);
      cpuAtStart = cpuByThen;
      instructionsAtStart = instructionsByThen;
    } else {
      wall = sinceProcessBegan;
      cpuAtStart = DURATION_ZERO;
      instructionsAtStart = null;
    }
  } finally {
    made.drop();
  }
  const how = Formatter.with(1879048224, null, 6);
  const how2 = Formatter.with(1879048224, null, 6);
  const formatter = new Formatter();
  new InstructionsSince(instructionsAtStart, instructions).fmt(formatter);
  const how3 = Formatter.with(1879048224, null, 6);
  printTo(
    Destination.Stderr,
    `AOT phase times: front end | ${name} | wall ${how.number(shownFloat64((Number(wall) / 1000000000) * 1000, how.precision))} ms | cpu ${how2.number(shownFloat64((Number(saturatingSubU64(info.cpu, cpuAtStart)) / 1000000000) * 1000, how2.precision))} ms | resident ${int(u64(info.resident) >> 20n)} MB | peak ${int(u64(info.peak) >> 20n)} MB${formatter.text} | since the process began ${how3.number(shownFloat64((Number(sinceProcessBegan) / 1000000000) * 1000, how3.precision))} ms\n`,
  );
  flush();
  const next = info.cpu;
  using made2 = END_OF_LAST_LINE.lock();
  made2.unsynchronizedValue = [now, next, instructions];
}

const END_OF_LAST_PART: Pinned<GuardedBy2<[Instant, Duration, Instructions | null] | null>> = GuardedBy2.new<
  [Instant, Duration, Instructions | null] | null
>(null);

export function logPartOutsideStages(name: string): void {
  if (!logsStages()) return;
  const info = processInfo();
  const instructions = soFar();
  const now = nanoseconds(true);
  let kept: Pinned<GuardedBy2<[Instant, Duration, Instructions | null] | null>> | null = null;
  let kept2: Pinned<GuardedBy2<[Instant, Duration, Instructions | null] | null>> | null = null;
  let ends: [[Instant, Duration, Instructions | null] | null, [Instant, Duration, Instructions | null] | null];
  try {
    const made = END_OF_LAST_LINE.lock();
    kept = made;
    const unsynchronizedValue = made.unsynchronizedValue;
    const made2 = END_OF_LAST_PART.lock();
    kept2 = made2;
    ends = [unsynchronizedValue, made2.unsynchronizedValue];
  } finally {
    if (kept2 !== null) kept2.drop();
    if (kept !== null) kept.drop();
  }
  let best: [u64, u64, Instructions | null] | null = null;
  let top: u64 | null = null;
  for (const item of [ends[0], ends[1]] as const) {
    if (item === null) continue;
    const ended = item[0];
    if (top === null || orderOf(ended, top) >= 0) {
      best = item;
      top = ended;
    }
  }
  if (best === null) return;
  const [ended, cpuByThen, instructionsByThen] = best;
  const how = Formatter.with(1879048224, null, 6);
  const how2 = Formatter.with(1879048224, null, 6);
  printTo(
    Destination.Stderr,
    `AOT phase times: front end | ${name} | wall ${how.number(shownFloat64((Number(saturatingSubU64(now, ended)) / 1000000000) * 1000, how.precision))} ms | cpu ${how2.number(shownFloat64((Number(saturatingSubU64(info.cpu, cpuByThen)) / 1000000000) * 1000, how2.precision))} ms | resident ${int(u64(info.resident) >> 20n)} MB | peak ${int(u64(info.peak) >> 20n)} MB${displayed(new InstructionsSince(instructionsByThen, instructions))}\n`,
  );
  flush();
  const next = info.cpu;
  using made = END_OF_LAST_PART.lock();
  made.unsynchronizedValue = [now, next, instructions];
}
