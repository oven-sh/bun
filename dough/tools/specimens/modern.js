"use strict";

/**
 * A watering planner for a greenhouse: beds report their moisture, a scheduler
 * decides which of them to water and a report sums up the day.
 */

const SECOND = 1_000;
const MAX_QUEUE = 2 ** 10;
const MASK = 0b1111_0000 | 0o17 | 0xff_00;
const BIG_TOTAL = 2n ** 64n - 1n;
const DEFAULTS = Object.freeze({ threshold: 35, litres: 1.5, retries: 2, labels: ["dry", "moist", "wet"] });
const ORIGIN = Symbol("origin");

const clamp = (value, low = 0, high = 100) => Math.min(Math.max(value, low), high);
const sum = (...numbers) => numbers.reduce((a, b) => a + b, 0);
const pick = (object, keys) => Object.fromEntries(keys.map((key) => [key, object[key]]));
const compose = (...steps) => (input) => steps.reduceRight((value, step) => step(value), input);
const delay = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value));
const point = (x, y) => ({ x, y, [ORIGIN]: x === 0 && y === 0 });

/** Tag that pads every substituted value to the width of a column. */
function columns(strings, ...values) {
  return strings.raw.reduce((line, text, i) => {
    const cell = i < values.length ? String(values[i]).padEnd(10, ".") : "";
    return `${line}${text}${cell}`;
  }, "");
}

class PlannerError extends Error {
  constructor(message, { code = "E_PLAN", ...options } = {}) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

class SensorError extends PlannerError {}

class Emitter {
  #handlers = new Map();

  on(type, handler) {
    const list = this.#handlers.get(type) ?? new Set();
    this.#handlers.set(type, list.add(handler));
    return () => list.delete(handler);
  }

  emit(type, ...args) {
    for (const handler of this.#handlers.get(type) ?? []) {
      handler.call(this, ...args);
    }
  }
}

class Bed {
  static #count = 0;
  static kinds = new Set(["herb", "root", "leaf", "vine"]);
  static registry;

  static {
    this.registry = new WeakMap();
  }

  id = ++Bed.#count;
  history = [];
  #moisture;
  onChange = (value) => this.history.push(value);

  constructor(name, kind, moisture = 50) {
    if (!Bed.kinds.has(kind)) {
      throw new PlannerError(`Unknown kind "${kind}"`, { code: "E_KIND" });
    }
    this.name = name;
    this.kind = kind;
    this.#moisture = moisture;
    Bed.registry.set(this, { created: Bed.#count });
  }

  static isBed(value) {
    return typeof value === "object" && value !== null && Bed.registry.has(value);
  }

  static from({ name, kind = "leaf", sensor: { moisture } = {} }) {
    return new this(name, kind, moisture);
  }

  get moisture() {
    return this.#moisture;
  }

  set moisture(value) {
    this.#moisture = clamp(value);
    this.onChange?.(this.#moisture);
  }

  get label() {
    return DEFAULTS.labels[this.#band()];
  }

  #band() {
    return this.#moisture < 35 ? 0 : this.#moisture < 70 ? 1 : 2;
  }

  water(litres) {
    this.moisture += litres * 12;
    return this;
  }

  toJSON() {
    return { ...pick(this, ["id", "name", "kind"]), moisture: this.#moisture };
  }

  [Symbol.toPrimitive](hint) {
    return hint === "number" ? this.#moisture : `${this.name} (${this.label})`;
  }

  get [Symbol.toStringTag]() {
    return "Bed";
  }
}

const Shaded = (Base) =>
  class extends Base {
    shade = 0.25;

    water(litres) {
      return super.water(litres * (1 + this.shade));
    }
  };

class FernBed extends Shaded(Bed) {
  static kinds = new Set([...super.kinds, "fern"]);
}

class Greenhouse extends Emitter {
  #beds = new Map();

  constructor(beds = [], options = {}) {
    super();
    this.options = { ...DEFAULTS, ...options };
    beds.forEach((bed) => this.add(bed));
  }

  add(bed) {
    if (this.#beds.size >= MAX_QUEUE) throw new RangeError("The greenhouse is full");
    this.#beds.set(bed.name, Bed.isBed(bed) ? bed : Bed.from(bed));
    return this;
  }

  find(name) {
    return this.#beds.get(name);
  }

  *[Symbol.iterator]() {
    yield* this.#beds.values();
  }

  *thirsty() {
    for (const bed of this) {
      if (bed.moisture < this.options.threshold) yield bed;
    }
  }

  async read(bed, attempt = 0) {
    try {
      const value = await delay(1, bed.moisture);
      if (bed.kind === "root" && attempt === 0) throw new SensorError(`No answer from ${bed.name}`);
      return value;
    } catch (cause) {
      if (attempt >= this.options.retries) throw new PlannerError("Gave up", { cause });
      this.emit("retry", bed, cause);
      return this.read(bed, attempt + 1);
    }
  }

  async *readings() {
    for (const bed of this) {
      yield [bed, await this.read(bed)];
    }
  }
}

function* take(iterable, count) {
  if (count <= 0) return;
  for (const item of iterable) {
    yield item;
    if (--count === 0) return;
  }
}

function* running() {
  let total = 0;
  while (true) {
    const next = yield total;
    total += next ?? 1;
  }
}

function groupBy(items, keyOf) {
  const groups = {};
  for (const item of items) {
    (groups[keyOf(item)] ??= []).push(item);
  }
  return groups;
}

function rota(beds, days) {
  const plan = [];
  for (let day = 0; day < days; day++) {
    const bed = beds[day % beds.length];
    if (!(bed instanceof Bed) || bed.moisture > 90) continue;
    let litres;
    switch (bed.kind) {
      case "root": {
        const depth = bed.moisture / 20;
        litres = Math.round(depth * 10) / 10;
        break;
      }
      case "herb":
      case "leaf":
        litres = 1;
        break;
      default:
        litres = 2;
    }
    plan.push(() => `${day}:${litres}`);
  }
  return plan.map((describe) => describe());
}

function compact(object) {
  const copy = { ...object };
  for (const key in copy) {
    if (copy[key] == null) delete copy[key];
  }
  return "name" in copy ? copy : { name: "unnamed", ...copy };
}

function parseEntry(line) {
  const pattern = /^(?<day>\d{4}-\d{2}-\d{2})\s+(?<name>\p{L}[\p{L} ]*?)\s*(?<=\s)(?<litres>\d+(?:\.\d+)?)l$/u;
  const { day, name, litres = "0" } = pattern.exec(line)?.groups ?? {};
  if (!day) return null;
  const [year, month, ...rest] = day.split("-").map(Number);
  return { name, litres: Number(litres), date: { year, month, day: rest.at(-1) } };
}

function tidy(text) {
  const words = [...text.matchAll(/[^\s,;]+/gy), ...text.matchAll(/(?<![\w])#\w+/g)];
  const span = /start(.*?)end/ds.exec("start\nof the\nend").indices[1];
  return words.map(([word]) => word.replaceAll("_", " ")).concat(span.join(".."));
}

function normalize(options) {
  let { threshold, litres: amount, nested: [first, , third = 3] = [], ...others } = options;
  threshold ||= DEFAULTS.threshold;
  amount &&= amount ** 2;
  amount **= 0.5;
  [first, third] = [third, first];
  ({ retries: others.attempts = 1 } = others);
  return { threshold, amount, first, third, others };
}

const journal = {
  entries: [],
  add(entry) {
    this.entries.push(entry);
    return this;
  },
  get size() {
    return this.entries.length;
  },
  async flush(write) {
    await Promise.all(this.entries.splice(0).map(async (entry) => write(entry)));
  },
  *recent() {
    yield* this.entries.slice(-2);
  },
  toString() {
    return `${super.toString()} of ${this.size}`;
  },
  [`max${"Size"}`]: 5 * SECOND,
};

const strict = (target) =>
  new Proxy(target, {
    get(object, key, receiver) {
      if (!Reflect.has(object, key)) throw new ReferenceError(`${String(key)} is not set`);
      return Reflect.get(object, key, receiver);
    },
  });

function safely(action, fallback) {
  try {
    return action();
  } catch {
    return fallback;
  }
}

async function main(print) {
  const house = new Greenhouse(
    [
      new Bed("basil", "herb", 20),
      new FernBed("shade corner", "leaf", 30),
      { name: "carrots", kind: "root", sensor: { moisture: 64 } },
      { name: "lettuce" },
    ],
    { threshold: 40 },
  );
  const stop = house.on("retry", (bed, { name, message }) => journal.add(`${name}: ${message}`));

  for await (const [bed, moisture] of house.readings()) {
    print(columns`| ${bed.name} | ${bed.kind} | ${moisture} |`);
  }
  stop();

  for (const bed of take(house.thirsty(), 5)) {
    journal.add(`watered ${bed.water(house.options.litres)}`);
  }

  const counter = running();
  counter.next();
  const totals = [2, 3, undefined].map((step) => counter.next(step).value);
  const byLabel = groupBy(house, (bed) => bed.label);
  const settled = await Promise.allSettled([delay(1, "ok"), Promise.reject(new Error("closed"))]);
  const first = await Promise.any([Promise.reject(0), delay(1, "any")]);
  const shout = compose((s) => `${s}!`, (s) => s.toUpperCase(), (s) => s.trim());

  print(`${journal}; ${[...journal.recent()].join(", ")}`);
  await journal.flush(print);
  print(`Summary \u{1F331}
  groups: ${Object.entries(byLabel).map(([label, beds]) => `${label}=${beds.length}`).join(" ")}
  totals: ${totals} / ${sum(...totals, 0.5)} / ${BIG_TOTAL % 1_000n} / ${MASK.toString(2)}
  status: ${settled.map(({ status, value, reason }) => value ?? reason?.message ?? status)} ${first}`);
  print(parseEntry("2024-05-17 sweet peas 2.5l"), parseEntry("nothing"), tidy("seed_tray, #north; #south"));
  print(normalize({ threshold: 0, litres: 3, nested: [1, 2], retries: 4 }), point(0, 0)[ORIGIN]);
  print(house.find("mint")?.history?.[0], house.find("basil")?.toJSON(), +house.find("lettuce"));
  print(rota([...house, null], 6), compact({ kind: "vine", shade: undefined, depth: 0 }));
  print(safely(() => strict({ a: 1 }).b, "unset"), shout("  done "), String.raw`rows\north\n${1 + 1}`);
  print([[1, [2]], [3]].flat(Infinity).includes(2), Object.hasOwn(journal, "maxSize"), typeof globalThis);
}

main(console.log).catch((error) => {
  console.error(error?.stack ?? error);
});
