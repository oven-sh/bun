"use dough";
// Notes what is running, after every millisecond of work. js/profiles.js puts it into words.
import * as E from "../index.ts";
import { JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { expose } from "./system.ts";

const DEEPEST = 1024;
const MOST = 1 << 24;

/** The number of a pair in `all`, from 1 */
function numberOf(first: number, second: number, numbers: Map<number, u32>, all: number[]): u32 {
  const key = first * 268435456 + second;
  let n = numbers.get(key);
  if (n === undefined) numbers.set(key, (n = all.push(first, second) >>> 1));
  return n;
}

class Sampler extends E.Watch {
  private readonly began: number = performance.now();
  private readonly wallClock: number = Date.now();
  private readonly functions: E.Closure[] = [];
  private readonly ofCode = new Map<E.Code, u32>();
  /** Which function, and which instruction */
  private readonly places: number[] = [];
  private readonly ofPlace = new Map<number, u32>();
  /** The stack below, or 0, and the place on top of it */
  private readonly stacks: number[] = [];
  private readonly ofStack = new Map<number, u32>();
  /** The time and the stack */
  private readonly samples: number[] = [];

  isUp(): boolean {
    if (this.samples.length + this.stacks.length > MOST) return false;
    const running: u32[] = [];
    E.eachFrame((fn, pc) => {
      let n = this.ofCode.get(fn.code);
      if (n === undefined) this.ofCode.set(fn.code, (n = (this.functions.push(fn) - 1) >>> 0));
      return running.push(numberOf(n, pc, this.ofPlace, this.places)) < DEEPEST;
    });
    let stack = 0;
    for (let i = running.length - 1; i >= 0; i--) stack = numberOf(stack, running[i], this.ofStack, this.stacks);
    this.samples.push((this.wallClock + performance.now() - this.began) * 1000, stack);
    return false;
  }

  /** Times are in microseconds since 1970. */
  report(): JS {
    const scripts = new Map<E.Source, u32>();
    const functions = this.functions.map<JS>(fn => {
      const { source, start, end, isArrow, isProgram } = fn.code;
      if (!scripts.has(source)) scripts.set(source, (scripts.size + 1) >>> 0);
      const toParameters = isArrow || isProgram ? 0 : Math.max(source.slice(start, Math.min(end, start + 200)).indexOf("("), 0);
      const { path, line, column } = E.placeOf(source, start + toParameters);
      const whole = fn.code.role === E.Role.Module ? "(module)" : "(program)";
      const name = isProgram || fn.code.isEval ? whole : new E.Site(fn, 0, false, 0, false).name;
      if (source.isNative) return E.arrayOf([name, "", 0, 0, 0, false, false]);
      const isAsync = fn.code.isResumable && !isProgram && source.slice(start, Math.min(end, start + 5)) === "async";
      return E.arrayOf([name, path, scripts.get(source), line, column, isAsync, fn.code.general !== E.interpret]);
    });
    const places: JS[] = [];
    for (let i = 0; i < this.places.length; i += 2) {
      const code = this.functions[this.places[i] >>> 0].code;
      const { line, column } = E.placeOf(code.source, E.sourcePosition(code, this.places[i + 1] >>> 0));
      places.push(E.arrayOf([this.places[i], this.places[i + 1], line, column]));
    }
    const list = (all: number[]): JS => E.arrayOf(all.map<JS>(n => n));
    return E.arrayOf([this.wallClock * 1000, E.arrayOf(functions), list(this.samples), list(this.stacks), E.arrayOf(places)]);
  }
}

let sampler: Sampler | null = null;

/** It goes around the other watches. */
function start(): void {
  if (sampler !== null) return;
  if (!E.ending.isExpected) E.discardAll();
  E.ending.isExpected = true;
  sampler = new Sampler();
  let outermost = E.ending.watch;
  if (outermost === null) return E.beginWatch(sampler);
  while (outermost.around !== null) outermost = outermost.around;
  outermost.around = sampler;
}

function stop(): JS {
  const stopped = sampler;
  if (stopped === null) return undefined;
  sampler = null;
  if (E.ending.watch === stopped) E.endWatch(stopped);
  for (let w = E.ending.watch; w !== null; w = w.around) if (w.around === stopped) w.around = null;
  return stopped.report();
}

let writer: JS = undefined;

export function writeProfiles(): void {
  const write = writer;
  writer = undefined;
  if (write !== undefined) E.attempt(() => void E.call0(write, undefined), () => {});
}

export function exposeProfiler(b: JSObject): void {
  expose(b, "writeProfilesWith", 1, (self, args) => void (writer = args.at(0)));
  expose(b, "writeProfiles", 0, () => void writeProfiles());
  expose(b, "startSampling", 0, () => void start());
  expose(b, "stopSampling", 0, stop);
  expose(b, "isSampling", 0, () => sampler !== null);
  expose(b, "timesWoven", 1, (self, args) => {
    const fn = args.at(0);
    return fn instanceof E.Closure ? (fn.code.lessons?.times ?? 0) + 0 : args.length > 0 ? 0 : undefined;
  });
}
