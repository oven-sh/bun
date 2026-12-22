// monitorEventLoopDelay of node:perf_hooks.

/** In nanoseconds, with three significant digits. */
class ELDHistogram {
  #counts = new Map();
  #timer;
  #resolution;
  constructor(resolution) {
    this.#resolution = resolution;
    $prelude.crossesAs(this, this.#makeReal);
  }
  /** The engine's own kind cannot be given the delays so far. A clone shares the counts of this one. */
  #makeReal() {
    const real = this.#inEngine();
    for (const key of ["enable", "disable", "reset", Symbol.dispose])
      Object.defineProperty(real, key, {
        __proto__: null,
        value: () => this[key](),
        writable: true,
        configurable: true,
      });
    return real;
  }
  #tellReal(name, delay) {
    const real = $prelude.crossed(this);
    if (real) Reflect.apply(Object.getPrototypeOf(real)[name], real, [delay]);
  }
  enable() {
    if (this.#timer) return false;
    let last;
    this.#timer = setInterval(() => {
      const delay = +(-1e6 * (last - (last = performance.now()))).toPrecision(3);
      if (!(delay > 0)) return;
      this.#counts.set(delay, (this.#counts.get(delay) ?? 0) + 1);
      this.#tellReal("record", Math.ceil(delay));
    }, this.#resolution).unref();
    return true;
  }
  disable() {
    return !!this.#timer && !(this.#timer = clearInterval(this.#timer));
  }
  [Symbol.dispose]() {
    this.disable();
  }
  reset() {
    this.#counts.clear();
    this.#tellReal("reset");
  }
  #sum(f) {
    return [...this.#counts].reduce((sum, [delay, count]) => sum + count * f(delay), 0);
  }
  get count() {
    return this.#sum(() => 1);
  }
  get exceeds() {
    return 0;
  }
  get min() {
    return Math.min(2 ** 63, ...this.#counts.keys());
  }
  get max() {
    return Math.max(0, ...this.#counts.keys());
  }
  get mean() {
    return this.#sum(delay => delay) / this.count;
  }
  get stddev() {
    const { mean, count } = this;
    return Math.sqrt(this.#sum(delay => (delay - mean) ** 2) / count);
  }
  percentile(share) {
    if (typeof share !== "number" || !(share > 0 && share <= 100)) return this.#inEngine().percentile(share);
    let left = Math.round((share / 100) * this.count);
    return [...this.#counts].sort(([a], [b]) => a - b).find(([, count]) => (left -= count) <= 0)?.[0] ?? 0;
  }
  #inEngine() {
    const real = $leaveToEngine("node:perf_hooks.createHistogram");
    for (let [delay, count] of this.#counts) while (count--) real.record(Math.ceil(delay));
    return real;
  }
  percentileBigInt(share) {
    return BigInt(this.percentile(share));
  }
  toJSON() {
    return this.#inEngine().toJSON();
  }
  static {
    for (const key of "percentiles percentilesBigInt countBigInt exceedsBigInt minBigInt maxBigInt".split(" "))
      Object.defineProperty(this.prototype, key, {
        get() {
          return this.#inEngine()[key];
        },
        configurable: true,
      });
  }
}
$provide("node:perf_hooks.monitorEventLoopDelay", function monitorEventLoopDelay(options = {}) {
  const { resolution = 10, ...others } = Object(options);
  const isOurs =
    options?.constructor === Object && Number.isInteger(resolution) && resolution > 0 && resolution < 2 ** 31;
  return isOurs && !Object.keys(others).length && !$prelude.engineLeads()
    ? new ELDHistogram(resolution)
    : $leaveToEngine("node:perf_hooks.monitorEventLoopDelay", options);
});
