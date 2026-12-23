// monitorEventLoopDelay of node:perf_hooks. The results are those of src/histogram/lib.rs.

const { OURS, amended, codedError, hide, withOwnProperties } = require("./interfaces");

/** Of the slot that has this many nanoseconds. */
function widthAt(value) {
  let width = 512;
  while (value >= 2048 * width) width *= 2;
  return width;
}
const highestOf = slot => slot + widthAt(slot) - 1;
const middleOf = slot => slot + widthAt(slot) / 2;

/** It has the members of the engine's histogram, which takes its place for good once that is needed. */
class Delays {
  /** By the lowest value of each slot. */
  #counts = new Map();
  #resolution;
  #timer;
  #last;
  count = 0;
  exceeds = 0;
  exceedsBigInt = 0n;
  constructor(resolution) {
    this.#resolution = resolution;
  }
  handOver() {
    const real = $leaveToEngine("node:perf_hooks.monitorEventLoopDelay", { resolution: this.#resolution });
    amended(real, [...this.#counts].flat());
    if (this.disable()) real.enable();
    return real;
  }
  #sample() {
    const delay = Math.round(-1e6 * (this.#last - (this.#last = $prelude.clock(1))));
    if (!(delay >= 0)) return;
    const slot = delay - (delay % widthAt(delay));
    this.#counts.set(slot, (this.#counts.get(slot) ?? 0) + 1);
    this.count++;
  }
  enable() {
    if (this.#timer) return false;
    this.#last = undefined;
    this.#timer = $prelude.afterInBackground(() => this.#sample(), this.#resolution, true);
    return true;
  }
  disable() {
    return !!this.#timer && !(this.#timer = clearInterval(this.#timer));
  }
  reset() {
    this.#counts.clear();
    [this.count, this.#last] = [0, undefined];
  }
  #slots() {
    return [...this.#counts].sort(([a], [b]) => a - b);
  }
  #average(f) {
    return this.#slots().reduce((sum, [slot, count]) => sum + f(middleOf(slot)) * count, 0) / this.count;
  }
  get min() {
    return Math.min(2 ** 63, ...this.#counts.keys());
  }
  get max() {
    return this.count && highestOf(Math.max(...this.#counts.keys()));
  }
  get mean() {
    return this.#average(delay => delay);
  }
  get stddev() {
    const { mean } = this;
    return Math.sqrt(this.#average(delay => (delay - mean) * (delay - mean)));
  }
  percentile(share) {
    let left = Math.floor((share / 100) * this.count + 0.5);
    return this.count && highestOf(this.#slots().find(([, count]) => (left -= count) <= 0)[0]);
  }
  get percentiles() {
    const found = new Map();
    let [target, step, seen] = [0, 50, 0];
    for (const [slot, count] of this.#slots())
      for (seen += count; target <= (100 * seen) / this.count && target < 100; target += step, step /= 2) {
        found.set(target, target ? highestOf(slot) : slot);
        if (seen === this.count) break;
      }
    return found.set(100, this.max);
  }
  get countBigInt() {
    return BigInt(this.count);
  }
  get minBigInt() {
    return this.count ? BigInt(this.min) : 0x7fffffffffffffffn;
  }
  get maxBigInt() {
    return BigInt(this.max);
  }
  percentileBigInt(share) {
    return BigInt(this.percentile(share));
  }
  get percentilesBigInt() {
    return new Map([...this.percentiles].map(([share, delay]) => [share, BigInt(delay)]));
  }
  toJSON() {
    const { count, min, max, mean, exceeds, stddev, percentiles } = this;
    return { count, min, max, mean, exceeds, stddev, percentiles: Object.fromEntries(percentiles) };
  }
}

let delaysOf, realPrototype;
class Histogram {
  #delays;
  #real;
  constructor(...args) {
    if (args[0] !== OURS) throw codedError(TypeError, "ERR_ILLEGAL_CONSTRUCTOR", "Illegal constructor");
    this.#delays = args[1];
    $prelude.crossesAs(this, this.#makeReal);
  }
  #makeReal() {
    return withOwnProperties((this.#real ??= this.#delays.handOver()), this);
  }
  static {
    delaysOf = o => $isObject(o) && #delays in o && !o.#real && o.#delays;
  }
}
class ELDHistogram extends Histogram {
  [Symbol.dispose]() {
    this.disable();
  }
}
function realMember(key, o) {
  realPrototype ??= Object.getPrototypeOf($leaveToEngine("node:perf_hooks.monitorEventLoopDelay"));
  return $prelude.engine("reflect", "get", realPrototype, key, o);
}
const isShare = x => typeof x === "number" && x > 0 && x <= 100;
function addMembers({ prototype }, keys) {
  for (const key of keys.split(/\s+/)) {
    const method = Object.getOwnPropertyDescriptor(Delays.prototype, key)?.value;
    const { get, [key]: value } = {
      get() {
        const delays = delaysOf(this);
        return delays ? delays[key] : realMember(key, this);
      },
      [key](share) {
        const delays = (!method.length || isShare(share)) && delaysOf(this);
        return delays ? delays[key](share) : $prelude.engine("call", realMember(key, this), this, share);
      },
    };
    if (method) hide(prototype, key, Object.defineProperty(value, "length", { value: method.length }));
    else Object.defineProperty(prototype, key, { get, configurable: true });
  }
}
addMembers(
  Histogram,
  `count countBigInt min minBigInt max maxBigInt mean exceeds exceedsBigInt stddev percentile percentileBigInt percentiles
  percentilesBigInt reset toJSON`,
);
addMembers(ELDHistogram, "enable disable");
$provide("node:perf_hooks.monitorEventLoopDelay", function monitorEventLoopDelay(options = {}) {
  if (typeof options !== "object" || !options || Array.isArray(options) || $prelude.engineLeads())
    return $leaveToEngine("node:perf_hooks.monitorEventLoopDelay", options);
  const { resolution = 10 } = options;
  return Number.isInteger(resolution) && resolution > 0 && resolution < 2 ** 31
    ? new ELDHistogram(OURS, new Delays(resolution))
    : $leaveToEngine("node:perf_hooks.monitorEventLoopDelay", { resolution });
});
