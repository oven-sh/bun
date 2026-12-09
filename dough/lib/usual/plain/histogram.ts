"use dough";
// Values are counted in ranges that keep a number of significant digits.
const errors = require("internal/errors"), states = new WeakMap(), MOST = Number.MAX_SAFE_INTEGER, bitsOf = n => n.toString(2).length;

function stateFor(lowest, highest, figures) {
  return { highest, unit: bitsOf(lowest) - 1, half: bitsOf(2 * 10 ** figures - 1) - 1, counts: new Map(), count: 0, exceeds: 0, least: Infinity, most: 0, before: undefined };
}

const sizeAt = (s, value) => 2 ** (s.unit + Math.max(bitsOf(value) - s.unit - s.half - 1, 0));
const lowestLike = (s, value) => value - (value % sizeAt(s, value)), highestLike = (s, value) => lowestLike(s, value) + sizeAt(s, value) - 1, middleOf = (s, value) => value + Math.floor(sizeAt(s, value) / 2);
const inOrder = s => [...s.counts].sort((a, b) => a[0] - b[0]);

function note(s, value, times) {
  if (value > s.highest) return void (s.exceeds += times);
  s.counts.set(lowestLike(s, value), (s.counts.get(lowestLike(s, value)) ?? 0) + times);
  s.count += times;
  if (value !== 0) s.least = Math.min(s.least, value);
  s.most = Math.max(s.most, value);
}

function valueAt(s, percentile) {
  const wanted = Math.max(Math.trunc((percentile / 100) * s.count + 0.5), 1);
  let sum = 0;
  for (const [value, times] of inOrder(s)) if ((sum += times) >= wanted) return highestLike(s, value);
  return 0;
}

function steps(s) {
  const all = new Map();
  let sum = 0, level = 0;
  for (const [value, times] of inOrder(s)) {
    sum += times;
    while (level <= (100 * sum) / s.count && !(sum === s.count && all.size > 0 && all.isOver)) {
      all.set(level, highestLike(s, value));
      level += 100 / 2 ** (Math.trunc(Math.log2(100 / (100 - level))) + 1);
      if (sum === s.count) break;
    }
  }
  return all.set(100, s.count === 0 ? 0 : highestLike(s, s.most));
}

class RecordableHistogram {
  get count() {
    return states.get(this).count;
  }

  get min() {
    const s = states.get(this);
    return s.counts.has(0) ? 0 : s.count === 0 ? 2 ** 63 : lowestLike(s, s.least);
  }

  get max() {
    const s = states.get(this);
    return s.most === 0 ? 0 : highestLike(s, s.most);
  }

  get mean() {
    const s = states.get(this);
    return inOrder(s).reduce((sum, [value, times]) => sum + times * middleOf(s, value), 0) / s.count;
  }

  get stddev() {
    const s = states.get(this), { mean } = this;
    return Math.sqrt(inOrder(s).reduce((sum, [value, times]) => sum + (middleOf(s, value) - mean) * (middleOf(s, value) - mean) * times, 0) / s.count);
  }

  get exceeds() {
    return states.get(this).exceeds;
  }

  get percentiles() {
    return steps(states.get(this));
  }

  get percentilesBigInt() {
    return new Map([...this.percentiles].map(([level, value]) => [level, BigInt(value)]));
  }

  percentile(percentile) {
    errors.expectNumber(percentile, "percentile");
    if (!(percentile > 0 && percentile <= 100)) throw errors.ERR_OUT_OF_RANGE("percentile", "> 0 && <= 100", percentile);
    return valueAt(states.get(this), percentile);
  }

  percentileBigInt(percentile) {
    return BigInt(this.percentile(percentile));
  }

  reset() {
    Object.assign(states.get(this), { counts: new Map(), count: 0, exceeds: 0, least: Infinity, most: 0, before: undefined });
  }

  record(value) {
    if (typeof value === "bigint") $$check(value >= 1n && value <= MOST);
    note(states.get(this), typeof value === "bigint" ? Number(value) : errors.expectInteger(value, "val", 1), 1);
  }

  recordDelta() {
    const s = states.get(this), now = process.hrtime.bigint();
    if (s.before !== undefined) note(s, Number(now - s.before), 1);
    s.before = now;
  }

  add(other) {
    if (!states.has(other)) throw errors.ERR_INVALID_ARG_TYPE("other", "an instance of RecordableHistogram", other);
    for (const [value, times] of inOrder(states.get(other))) note(states.get(this), value, times);
  }

  toJSON() {
    const { count, min, max, mean, exceeds, stddev } = this;
    return { count, min, max, mean, exceeds, stddev, percentiles: Object.fromEntries(this.percentiles) };
  }

  [Symbol.for("nodejs.util.inspect.custom")](depth, options, inspect) {
    const { min, max, mean, exceeds, stddev, count, percentiles } = this;
    return "Histogram " + inspect({ min, max, mean, exceeds, stddev, count, percentiles }, options);
  }

  get [Symbol.toStringTag]() {
    return "RecordableHistogram";
  }
}
for (const name of ["count", "min", "max", "exceeds"]) {
  Object.defineProperty(RecordableHistogram.prototype, name + "BigInt", {
    get() {
      return this[name] === 2 ** 63 ? 2n ** 63n - 1n : BigInt(this[name]);
    },
  });
}

export function createHistogram(options = {}) {
  errors.expectObject(options, "options");
  const { lowest = 1, highest = MOST, figures = 3 } = options, made = new RecordableHistogram();
  errors.expectInteger(Number(lowest), "options.lowest", 1, MOST);
  errors.expectInteger(Number(highest), "options.highest", 2 * Number(lowest), MOST);
  errors.expectInteger(figures, "options.figures", 1, 5);
  states.set(made, stateFor(Number(lowest), Number(highest), figures));
  return made;
}

export function monitorEventLoopDelay(options = {}) {
  errors.expectObject(options, "options");
  const resolution = errors.expectInteger(options.resolution ?? 10, "options.resolution", 1), made = createHistogram();
  let timer;
  const enable = () => timer === undefined && (made.recordDelta(), (timer = setInterval(() => made.recordDelta(), resolution).unref()), true);
  const disable = () => timer !== undefined && (clearInterval(timer), (timer = states.get(made).before = undefined), true);
  return Object.assign(made, { enable, disable });
}
