#!/usr/bin/env node
// ferryctl: plans crossings, sells seats and prints the day's manifest.

'use strict';

/* eslint-disable no-console */

const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { setTimeout: sleep } = require('node:timers/promises');
const { inspect, parseArgs, promisify, types: { isPromise } } = require('util');
const tackle = require('./library.js');

let colour;
try {
  ({ styleText: colour } = require('node:util'));
} catch {} // eslint-disable-line no-empty
colour ||= (_style, text) => text;

/**
 * @typedef {object} Crossing
 * @property {string} id
 * @property {[from: string, to: string]} route
 * @property {number} departs minutes after midnight
 * @property {number} [seats=12]
 */

/** @template T @param {T} x @returns {T} */
const identity = x => x;
const noop = () => {};
const VERBOSE = (process.env.FERRY_LOG ?? 'warn') === 'debug';
const kState = Symbol('state'), kShared = Symbol.for('ferryctl.shared');
const LIMITS = /* @__PURE__ */ Object.freeze({ __proto__: null, party: 0x0_8, fare: 1_2.5e0_1, serial: 0xffff_ffffn, tiny: 5e-324 });

// #region errors
class AppError extends Error {
  static codes = new Map([['FULL', 409], ['GONE', 410], ['BAD_INPUT', 400]]);
  static [Symbol.hasInstance](value) {
    return value != null && AppError.codes.has(value.code);
  }

  constructor(code, message, options) {
    super(message, options);
    Object.defineProperties(this, { name: { value: new.target.name }, code: { value: code, enumerable: true } });
    Error.captureStackTrace?.(this, new.target);
  }

  get status() { return AppError.codes.get(this.code) ?? 500; }
}
// #endregion

const clock = {
  parse(text) {
    const { h, m = '0', half } = /^(?<h>[01]?\d|2[0-3])(?::(?<m>[0-5]\d))?\s?(?<half>[ap]m)?$/iu.exec(text)?.groups ?? {};
    if (h === undefined) throw new AppError('BAD_INPUT', `Not a time: ${inspect(text)}`);
    return (half ? (h % 12) + (half.toLowerCase() === 'pm' ? 12 : 0) : +h) * 60 + +m;
  },
  format: (minutes) => `${`${Math.trunc(minutes / 60)}`.padStart(2, '0')}:${String(minutes % 60).padStart(2, 0)}`,
  *every(step, { from = 0, until = 24 * 60 } = {}) {
    for (let [at, n] = [from, 0]; at < until; at += step, n++) {
      if (yield [n, at]) return 'stopped';
    }
  },
  get [Symbol.toStringTag]() { return 'Clock'; },
  'now-ish'() { return process.hrtime.bigint() / 1_000_000n; },
};

class Money {
  static #format = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' });
  static #cache = new Map();
  static ZERO = new Money(0n);
  #cents;

  constructor(cents) {
    this.#cents = BigInt(cents);
  }

  static of(amount) {
    const key = Math.round(amount * 100);
    let money = Money.#cache.get(key)?.deref();
    if (!money) Money.#cache.set(key, new WeakRef((money = new this(key))));
    return money;
  }

  static is(value) {
    return typeof value === 'object' && value !== null && #cents in value;
  }

  static #sum(a, b) { return a.#cents + b.#cents; }

  get #units() { return Number(this.#cents) / 100; }
  set #units(value) { this.#cents = BigInt(Math.round(value * 100)); }

  plus(other) { return new Money(Money.#sum(this, other)); }
  times(factor) {
    const copy = new Money(this.#cents);
    copy.#units *= factor;
    return copy;
  }

  valueOf() { return this.#units; }
  toString() { return Money.#format.format(this.#units); }
  [inspect.custom](depth, { stylize }) { return stylize(`${this}`, 'number'); }
}

class SeatList extends Array {
  static get [Symbol.species]() { return Array; }
  get free() { return this.filter((seat) => !seat).length; }
  take(name, count = 1) {
    let left = count;
    for (const [index, seat] of this.entries()) {
      if (left > 0 && seat === null) this[index] = (left--, name);
    }
    return count - left;
  }
}

const Observable = (Base = Object) => class Observable extends Base {
  #watchers = [];
  watch(fn) { this.#watchers = [...this.#watchers, fn]; return this; }
  set(key, value) {
    const old = this[kState][key];
    this[kState][key] = value;
    for (const fn of this.#watchers) fn?.call(this, { key, old, value });
  }
  get(key) { return this[kState]?.[key]; }
};

class Sailing extends Observable(EventEmitter) {
  static all = new Set;
  static {
    process.once('exit', (code) => VERBOSE && console.error('%d sailings, exit %d', this.all.size, code));
  }

  [kState] = { status: 'scheduled', delay: 0 };
  'fare-class' = 'standard';
  0 = 'first stop';
  notes
  pinned = false;;

  /** @param {Crossing} crossing */
  constructor({ id, route: [from, to], departs, seats = 12, ...extra }) {
    super({ captureRejections: true });
    Object.assign(this, { id, from, to, departs }, extra);
    this.seats = SeatList.from({ length: seats }, () => null);
    Sailing.all.add(this);
  }

  set(key, value) {
    if (key === 'status' && super.get(key) === 'cancelled') throw new AppError('GONE', `${this.id} was cancelled`);
    super.set(key, value);
    this.emit(key, value);
  }

  async book(name, party, { signal } = {}) {
    signal?.throwIfAborted();
    if (party > this.seats.free) {
      throw new AppError('FULL', `Only ${this.seats.free} seat${this.seats.free === 1 ? '' : 's'} left on ${this.id}`);
    }
    await sleep(1, undefined, { signal });
    return { sailing: this.id, name, seats: this.seats.take(name, party), fare: fare(this, party) };
  }

  async *#boarding() {
    for (const name of new Set(this.seats)) if (name) yield await Promise.resolve(name);
  }

  [Symbol.asyncIterator]() { return this.#boarding(); }

  static async *[kShared](sailings) {
    for (const sailing of sailings) yield* sailing;
  }

  delete() { return Sailing.all.delete(this); }
}

function fare({ departs, 'fare-class': level, surcharge = 0 }, party) {
  let base;
  switch (level) {
    case 'cabin': {
      const nights = Math.ceil(departs / 1440) || 1;
      base = Money.of(48).times(nights);
      break;
    }
    case 'standard':
      base = Money.of(departs < clock.parse('9:30') ? 14.5 : 11);
      break;
    // Staff and their bicycles travel free.
    case 'staff':
      return Money.ZERO;
    default:
      throw new TypeError(`Unknown class ${level}`);
  }
  const discount = party >= 6 ? 0.85 : party > 2 ? 0.95 : 1;
  return base.plus(Money.of(surcharge)).times(party * discount);
}

async function retry(task, { times = 3, backoff = (n) => 2 ** n / 2, only = noop } = {}) {
  const errors = [];
  attempts: for (let n = 0; n < times; n++) {
    try {
      return await task(n);
    } catch (error) {
      errors.push(error);
      switch (only(error)) {
        case false: break attempts;
        case undefined: continue attempts;
      }
      await sleep(backoff(n));
    } finally {
      if (VERBOSE) await promisify(setImmediate)();
    }
  }
  throw new AggregateError(errors, `Gave up after ${errors.length}`, { cause: errors.at(-1) });
}

const html = (() => {
  const raw = (value) => ({ [kShared]: String(value) });
  const tag = ({ raw: parts }, ...values) =>
    raw(String.raw({ raw: parts }, ...values.map((v) => [v].flat(2).map((x) => x?.[kShared] ?? tackle.escape(x)).join(''))));
  return Object.assign(tag, { raw, lines: (strings, ...values) => tag(strings, ...values)[kShared].split(/\n\s*/) });
})();

function* tokens(line) {
  const rule = /\s*(?:(?<quote>["'])(?<text>(?:\\.|(?!\k<quote>).)*)\k<quote>|(?<flag>--?\p{Alphabetic}[\p{L}\p{Nd}-]*)|(?<word>[^\s"']+))/suy;
  for (let match; (match = rule.exec(line)); ) {
    const { text, flag, word } = match.groups;
    yield text?.replace(/\\(?<char>.)/gs, '$<char>') ?? flag ?? word;
  }
}

function Legacy(a, b = a, /* c, */ ...{ length }) {
  if (!new.target) return new Legacy(...arguments);
  do { this.depth = length + (a, b); } while (false);
}

function ticketCode(id, serial) {
  const bytes = new Uint8Array(12);
  const view = new DataView(bytes.buffer);
  new TextEncoder().encodeInto(id.slice(0, 4), bytes);
  view.setBigUint64(4, BigInt.asUintN(64, (serial * 0x9e37_79b9n) ^ (LIMITS.serial << 8n)), /* littleEndian */ false);
  const [a, b, ...[c, d = 0]] = new Uint16Array(bytes.buffer, 4);
  return [a ^ c, b ^ d].map((n) => (n >>> 0).toString(36).toUpperCase()).join`-`;
}

const settings = new Proxy(Object.create(null), {
  has: (_, key) => `FERRY_${String(key).toUpperCase()}` in process.env,
  get: (target, key) => (target[key] ??= process.env[`FERRY_${String(key).toUpperCase()}`]),
  ownKeys: () => Reflect.ownKeys(process.env).filter((key) => key.startsWith('FERRY_')),
  deleteProperty(target, key) { return delete target?.[key]; },
});

const commands = {
  async list(sailings, { from, after = '0:00' }) {
    const rows = sailings
      .filter(({ from: port, departs }) => (!from || port === from) && departs >= clock.parse(after))
      // earliest first, then by name
      .sort((a, b) => a.departs - b.departs || a.id.localeCompare(b.id, 'en', { numeric: true }))
      .map((s) => [clock.format(s.departs + s.get('delay')), `${s.from} \u2192 ${s.to}`, s.seats.free]);
    return rows.map((row) => tackle.format('%s  %-22s %2d', ...row));
  },

  async book(sailings, { id, name = 'walk-in', party = '1' }) {
    const sailing = sailings.find((s) => s.id === id) ?? assert.fail(new AppError('BAD_INPUT', `No sailing ${id}`));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('too slow')), 500);
    try {
      const { fare: price, seats } = await retry(
        async n => sailing.book(name, Number(party) - n, controller),
        { only: (e) => (e instanceof AppError ? e.status === 409 : false), },
      );
      return [`${seats} × ${sailing.id} for ${name}: ${price} [${ticketCode(id, BigInt(seats))}]`];
    } finally {
      clearTimeout(timer);
    }
  },

  async manifest(sailings) {
    const lines = [];
    await pipeline(
      Readable.from(Sailing[kShared](sailings)),
      new Transform({
        objectMode: true,
        transform(name, _encoding, done) { done(null, name.normalize('NFD').replace(/\p{M}/gu, '')); },
      }),
      async function* (source) {
        let n = 0;
        for await (const name of source) yield `${++n}. ${name}`;
      },
      async (source) => { for await (const line of source) lines.push(line); },
    );
    return html.lines`<ol class="manifest">
      ${lines.map((line) => html`<li>${line}</li>`)}
      ${html.raw('<!-- \`${end}\` -->')}</ol>`;
  },

  __proto__: {
    help: () => [`usage: ferryctl <${Object.keys(commands).join('|')}> [options]`],
  },
};

async function run(line, sailings, print) {
  const { positionals: [name = 'help'], values } = parseArgs({
    args: [...tokens(line)],
    allowPositionals: true,
    options: Object.fromEntries(['from', 'after', 'id', 'name', 'party'].map((key) => [key, { type: 'string' }])),
  });
  try {
    const result = (commands[name] ?? commands.help)(sailings, values);
    (isPromise(result) ? await result : result).forEach((row) => print(row));
  } catch ({ name: kind, message, errors: [first] = [], cause = first }) {
    print(colour('red', `${kind}: ${message}${cause ? ` (${cause.message})` : ''}`));
  }
}

async function main(argv = process.argv.slice(2), print = console.log) {
  const timetable = [...clock.every(170, { from: clock.parse('6:40am'), until: clock.parse('5pm') })];
  const ports = ['Nordhavn', 'Île Basse', 'Åkerholm'];
  const sailings = timetable.map(([n, departs]) => new Sailing({
    id: `F${n + 8}`, departs, seats: 4 << (n & 1),
    route: [ports[n % 3], ports[(n + 1) % 3]],
    ...(n === 2 && { surcharge: 2.5 }),
    ...(n > 2 ? { 'fare-class': 'cabin' } : null),
  }));

  const [first, , third = first] = sailings;
  const changes = [];
  first.watch(({ key, old, value }) => changes.push(`${key}: ${old} => ${value}`));
  queueMicrotask(() => first.set('delay', 15));
  const [delay] = await once(first, 'delay');
  third.notes ??= [];
  third.notes[0] ||= 'bicycles on the lower deck';
  third['pinned'] &&= !third.pinned;
  [first[0], third.order] = [third[0], -(2 ** 2) + (-2) ** 2];

  const script = argv.length ? [argv.join(' ')] : [
    'book --id F8 --name "Zoë \\"Skip\\" Example" --party 3',
    "book --id F8 --name 'José' --party 2",
    'book --id F9 --party 12',
    'book --id F0',
    'list --after 7:00', 'manifest', '',
  ];
  for (const line of script) await run(line, sailings, print);

  const { default: path } = await import(/* webpackIgnore: true */ 'node:path');
  const byPort = (Object.groupBy ?? ((list, fn) => list.reduce((all, x) => ((all[fn(x)] ||= []).push(x), all), {})))(sailings, (s) => s.to);
  const copy = structuredClone({ at: new Date(0), ports: new Set(ports), seats: [...first.seats] });
  print(path.basename(__filename), delay, changes, Object.keys(byPort).length, copy.ports.size, Money.of(1.5));
  print(new Intl.ListFormat('en', { type: 'disjunction' }).format(ports), sailings.findLast((s) => s.seats.free > 4)?.id);
  print(Money.is(Money.ZERO), 'log' in settings, (settings.port ?? null) || 'no port', typeof clock['now-ish'](), `${clock}`);

  third.set('status', 'cancelled');
  assert.throws(() => third.set('status', 'boarding'), { code: 'GONE' });
  assert.ok(new (class extends AppError {})('FULL') instanceof AppError && third.delete(), 'housekeeping');
  return void 0;
}

module.exports = exports = { main, run, clock, Money, Sailing, fare, identity, legacy: Legacy(1, 2, 3) };
exports.default = main;
Object.defineProperty(exports, '__esModule', { value: true });

if (require.main === module) {
  (async () => {
    await main();
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
