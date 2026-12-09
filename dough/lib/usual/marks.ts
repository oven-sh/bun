import { DOMException } from "./abort.ts";
import { $inspected } from "./inspecting.ts";

export class PerformanceEntry {
  constructor(
    readonly name: string,
    readonly entryType: string,
    readonly startTime: number,
    readonly duration: number,
    readonly detail: unknown,
  ) {}

  toJSON(): $Placed<{ name: string; entryType: string; startTime: number; duration: number; detail: unknown }> {
    const { name, entryType, startTime, duration, detail } = this;
    return { name, entryType, startTime, duration, detail };
  }

  $show(p): void {
    p.out.add((this.entryType === "mark" ? "PerformanceMark " : "PerformanceMeasure ") + $inspected(this.toJSON()));
  }

  $inspected(p, level: int): string {
    return (this.entryType === "mark" ? "PerformanceMark " : "PerformanceMeasure ") + $inspected(this.toJSON());
  }

  private $hasMore(): void {}
}

export class PerformanceMark extends PerformanceEntry {
  constructor(name: string, options?) {
    const at: number = option(options, "startTime") ?? performance.now();
    if (at < 0) throw new TypeError("Type error");
    super(name, "mark", at, 0, structuredClone(option(options, "detail") ?? null));
  }
}

export class PerformanceMeasure extends PerformanceEntry {}

let entries: PerformanceEntry[] = [];
let origin = NaN;
let observer: ((entry: PerformanceEntry) => void) | null = null;

export function $observeEntries(f: Own<(entry: PerformanceEntry) => void>): void {
  observer = f;
}

export function $$observeEntries(f: unknown): void {
  $observeEntries(entry => void $call1(f, undefined, entry));
}

function noted<T extends PerformanceEntry>(made: T): T {
  entries.push(made);
  observer?.(made);
  return made;
}

function option(options, name) {
  return options !== undefined && typeof options !== "string" && name in options ? options[name] : undefined;
}

function timeOf(mark: string | number): number {
  if (typeof mark === "number") return mark;
  const found = entries.findLast(it => it.entryType === "mark" && it.name === mark);
  if (found === undefined) throw new DOMException("No mark named '" + mark + "' exists", "SyntaxError");
  return found.startTime;
}

function inOrder(keep: (it: PerformanceEntry) => boolean): PerformanceEntry[] {
  const all = entries.filter(keep);
  all.sort((a, b) => a.startTime - b.startTime);
  return all;
}

function clear(type: string, name: string | undefined): void {
  entries = entries.filter(it => it.entryType !== type || (name !== undefined && it.name !== name));
}

export abstract class performance$marks {
  static get timeOrigin(): number {
    return (origin = origin === origin ? origin : Date.now() - performance.now());
  }

  static mark(name: string, options?): PerformanceMark {
    return noted(new PerformanceMark(name, options));
  }

  static measure(name: string, from?, to?: string): PerformanceMeasure {
    const start: string | number | undefined = typeof from === "string" ? from : option(from, "start"), end: string | number | undefined = to ?? option(from, "end"), duration: number | undefined = option(from, "duration");
    const last = end !== undefined ? timeOf(end) : start !== undefined && duration !== undefined ? timeOf(start) + duration : performance.now();
    const first = start !== undefined ? timeOf(start) : duration !== undefined ? last - duration : 0;
    return noted(new PerformanceMeasure(name, "measure", first, last - first, structuredClone(option(from, "detail") ?? null)));
  }

  static getEntries(): PerformanceEntry[] {
    return inOrder(it => true);
  }

  static eventLoopUtilization(): $Placed<{ idle: number; active: number; utilization: number }> {
    return { idle: 0, active: 0, utilization: 0 };
  }

  static clearResourceTimings(): void {}

  static setResourceTimingBufferSize(size: number): void {}

  static getEntriesByType(type: string): PerformanceEntry[] {
    return inOrder(it => it.entryType === type);
  }

  static getEntriesByName(name: string, type?: string): PerformanceEntry[] {
    return inOrder(it => it.name === name && (type === undefined || it.entryType === type));
  }

  static clearMarks(name?: string): void {
    clear("mark", name);
  }

  static clearMeasures(name?: string): void {
    clear("measure", name);
  }
}
