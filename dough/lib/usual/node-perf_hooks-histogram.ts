// Values are counted in ranges that keep a number of significant digits.
import { $isOutOfRange } from "./coded.ts";
import { $inspected } from "./inspecting.ts";
import { $Timeout, clearTimeout, setInterval } from "./timers.ts";

const MOST = 9007199254740991;

function bitsOf(n: number): number {
  return n.toString(2).length;
}

function whole<T>(given: T, name: string, least: number, most: number): number {
  const n = Number(given);
  if (!Number.isInteger(n)) $isOutOfRange(name, "an integer", n);
  if (n < least || n > most) $isOutOfRange(name, ">= " + least + " && <= " + most, n);
  return n;
}

export class RecordableHistogram {
  readonly #unit: number;
  readonly #half: number;
  readonly #highest: number;
  readonly #counts = new Map<number, number>();
  #count: number = 0;
  #exceeds: number = 0;
  #least: number = Infinity;
  #most: number = 0;
  protected $before: number = NaN;

  constructor(lowest: number, highest: number, figures: number) {
    this.#highest = highest;
    this.#unit = bitsOf(lowest) - 1;
    this.#half = bitsOf(2 * 10 ** figures - 1) - 1;
  }

  private $hasMore(): void {}

  #sizeAt(value: number): number {
    return 2 ** (this.#unit + Math.max(bitsOf(value) - this.#unit - this.#half - 1, 0));
  }

  #lowestLike(value: number): number {
    return value - (value % this.#sizeAt(value));
  }

  #highestLike(value: number): number {
    return this.#lowestLike(value) + this.#sizeAt(value) - 1;
  }

  #values(): number[] {
    return [...this.#counts.keys()].toSorted((a, b) => a - b);
  }

  #sum(of: (middle: number, times: number) => number): number {
    return this.#values().reduce((sum: number, value) => sum + of(value + Math.floor(this.#sizeAt(value) / 2), this.#counts.get(value)!), 0);
  }

  #note(value: number, times: number): void {
    if (value > this.#highest) return void (this.#exceeds += times);
    const place = this.#lowestLike(value);
    this.#counts.set(place, (this.#counts.get(place) ?? 0) + times);
    this.#count += times;
    if (value !== 0) this.#least = Math.min(this.#least, value);
    this.#most = Math.max(this.#most, value);
  }

  get count(): number {
    return this.#count;
  }

  get min(): number {
    return this.#counts.has(0) ? 0 : this.#count === 0 ? 2 ** 63 : this.#lowestLike(this.#least);
  }

  get max(): number {
    return this.#most === 0 ? 0 : this.#highestLike(this.#most);
  }

  get mean(): number {
    return this.#sum((middle, times) => times * middle) / this.#count;
  }

  get stddev(): number {
    const { mean } = this;
    return Math.sqrt(this.#sum((middle, times) => (middle - mean) * (middle - mean) * times) / this.#count);
  }

  get exceeds(): number {
    return this.#exceeds;
  }

  get countBigInt(): bigint {
    return BigInt(this.count);
  }

  get minBigInt(): bigint {
    return this.min === 2 ** 63 ? BigInt("9223372036854775807") : BigInt(this.min);
  }

  get maxBigInt(): bigint {
    return BigInt(this.max);
  }

  get exceedsBigInt(): bigint {
    return BigInt(this.exceeds);
  }

  get percentiles(): Map<number, number> {
    const all = new Map<number, number>();
    let sum: number = 0, level: number = 0;
    for (const value of this.#values()) {
      sum += this.#counts.get(value)!;
      while (level <= (100 * sum) / this.#count) {
        all.set(level, this.#highestLike(value));
        level += 100 / 2 ** (Math.trunc(Math.log2(100 / (100 - level))) + 1);
        if (sum === this.#count) break;
      }
    }
    all.set(100, this.#count === 0 ? 0 : this.#highestLike(this.#most));
    return all;
  }

  get percentilesBigInt(): Map<number, bigint> {
    const all = new Map<number, bigint>();
    for (const [level, value] of this.percentiles) all.set(level, BigInt(value));
    return all;
  }

  percentile(percentile: number): number {
    if (!(percentile > 0 && percentile <= 100)) $isOutOfRange("percentile", "> 0 && <= 100", percentile);
    const wanted = Math.max(Math.trunc((percentile / 100) * this.#count + 0.5), 1);
    let sum: number = 0;
    for (const value of this.#values()) if ((sum += this.#counts.get(value)!) >= wanted) return this.#highestLike(value);
    return 0;
  }

  percentileBigInt(percentile: number): bigint {
    return BigInt(this.percentile(percentile));
  }

  reset(): void {
    this.#counts.clear();
    this.#count = this.#exceeds = this.#most = 0;
    this.#least = Infinity;
    this.$before = NaN;
  }

  record<T>(value: T): void {
    if (typeof value === "bigint") check(Number(value) >= 1 && Number(value) <= MOST);
    this.#note(whole(value, "val", 1, MOST), 1);
  }

  recordDelta(): void {
    const now = Math.round(performance.now() * 1e6);
    if (this.$before === this.$before) this.#note(now - this.$before, 1);
    this.$before = now;
  }

  add(other: RecordableHistogram): void {
    for (const value of other.#values()) this.#note(value, other.#counts.get(value)!);
  }

  toJSON(): $Shared<$Record<unknown>> {
    const all: $Shared<$Record<unknown>> = new $Record<unknown>(), percentiles: $Shared<$Record<number>> = new $Record<number>();
    [this.count, this.min, this.max, this.mean, this.exceeds, this.stddev].forEach((value, i) => all.$set(["count", "min", "max", "mean", "exceeds", "stddev"][i], value));
    for (const [level, value] of this.percentiles) percentiles.$set(String(level), value);
    all.$set("percentiles", percentiles);
    return all;
  }

  $show(p): void {
    p.out.add($inspected(this, p.hasColors));
  }

  $inspected(p, level: int): string {
    const { min, max, mean, exceeds, stddev, count, percentiles } = this;
    return p.indented("Histogram " + p.anew().value({ min, max, mean, exceeds, stddev, count, percentiles }));
  }

  get [Symbol.toStringTag](): string {
    return "RecordableHistogram";
  }
}

export class IntervalHistogram extends RecordableHistogram {
  #timer: $Timeout | undefined = undefined;

  constructor(private readonly $resolution: number) {
    super(1, MOST, 3);
  }

  $calledAs(): string {
    return "ELDHistogram";
  }

  enable(): boolean {
    if (this.#timer !== undefined) return false;
    this.recordDelta();
    this.#timer = setInterval(() => this.recordDelta(), this.$resolution).unref();
    return true;
  }

  disable(): boolean {
    if (this.#timer === undefined) return false;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.$before = NaN;
    return true;
  }
}

function option(options, name) {
  if ($isDynamic(options)) $leaveClosed("What is asked of this histogram is not known");
  return options != null && name in options ? options[name] : undefined;
}

export function createHistogram(options?): RecordableHistogram {
  const lowest = whole(option(options, "lowest") ?? 1, "options.lowest", 1, MOST);
  return new RecordableHistogram(lowest, whole(option(options, "highest") ?? MOST, "options.highest", 2 * lowest, MOST), whole(option(options, "figures") ?? 3, "options.figures", 1, 5));
}

export function monitorEventLoopDelay(options?): IntervalHistogram {
  return new IntervalHistogram(whole(option(options, "resolution") ?? 10, "options.resolution", 1, MOST));
}
