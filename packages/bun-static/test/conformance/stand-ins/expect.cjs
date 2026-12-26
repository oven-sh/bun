// The matchers and mocks of bun:test.

const { equal, isObject, Pattern, show } = require("./values.cjs");

/** Bun waits for a promise inside the matcher. These are awaited after the test. */
const pending = [];
/** They are compared with those of plain Bun. */
const snapshots = [];
const assertions = { made: 0, wanted: undefined };

const sizeOf = x => x.length ?? x.size ?? x.byteLength;
const matches = (x, part) =>
  typeof x === "string" && (typeof part === "string" ? x.includes(part) : x.search(part) >= 0);
const containsEqual = (list, x) => [...list].some(y => equal(y, x));
const snapshot = (x, shape) => (isObject(shape) ? equal(x, shape, "subset") : snapshots.push(show(x)));

const MATCHERS = {
  fail: () => false,
  pass: () => true,
  toBe: Object.is,
  toBeArray: x => Array.isArray(x),
  toBeArrayOfSize: (x, n) => Array.isArray(x) && x.length === n,
  toBeBoolean: x => typeof x === "boolean",
  toBeCloseTo: (x, y, digits = 2) => x === y || Math.abs(x - y) < 10 ** -digits / 2,
  toBeDate: x => x instanceof Date,
  toBeDefined: x => x !== undefined,
  toBeEmpty: x => !(sizeOf(x) ?? (x[Symbol.iterator] ? [...x] : Object.keys(x)).length),
  toBeEmptyObject: x => isObject(x) && !Object.keys(x).length,
  toBeFalse: x => x === false,
  toBeFalsy: x => !x,
  toBeFinite: Number.isFinite,
  toBeFunction: x => typeof x === "function",
  toBeGreaterThan: (x, y) => x > y,
  toBeGreaterThanOrEqual: (x, y) => x >= y,
  toBeInstanceOf: (x, C) => x instanceof C,
  toBeInteger: Number.isInteger,
  toBeLessThan: (x, y) => x < y,
  toBeLessThanOrEqual: (x, y) => x <= y,
  toBeNaN: Number.isNaN,
  toBeNegative: x => x < 0,
  toBeNil: x => x == null,
  toBeNull: x => x === null,
  toBeNumber: x => typeof x === "number",
  toBeObject: x => Object(x) === x,
  toBeOneOf: (x, list) => [...list].some(y => equal(x, y)),
  toBePositive: x => x > 0,
  toBeString: x => typeof x === "string",
  toBeSymbol: x => typeof x === "symbol",
  toBeTrue: x => x === true,
  toBeTruthy: x => x,
  toBeTypeOf: (x, type) => typeof x === type,
  toBeUndefined: x => x === undefined,
  toBeValidDate: x => x instanceof Date && !isNaN(x),
  toBeWithin: (x, from, to) => x >= from && x < to,
  toContain: (list, x) => (typeof list === "string" ? list : [...list]).includes(x),
  toContainAnyValues: (x, list) => list.some(y => containsEqual(Object.values(x), y)),
  toContainEqual: containsEqual,
  toContainKey: (x, key) => Object.hasOwn(x, key),
  toContainKeys: (x, keys) => keys.every(key => Object.hasOwn(x, key)),
  toEndWith: (x, end) => x.endsWith(end),
  toEqual: (x, y) => equal(x, y),
  toEqualIgnoringWhitespace: (x, y) => x.replace(/\s/g, "") === y.replace(/\s/g, ""),
  toHaveBeenCalled: f => f.mock.calls.length > 0,
  toHaveBeenCalledOnce: f => f.mock.calls.length === 1,
  toHaveBeenCalledTimes: (f, n) => f.mock.calls.length === n,
  toHaveBeenCalledWith: (f, ...args) => containsEqual(f.mock.calls, args),
  toHaveBeenLastCalledWith: (f, ...args) => equal(f.mock.calls.at(-1), args),
  toHaveBeenNthCalledWith: (f, n, ...args) => equal(f.mock.calls[n - 1], args),
  toHaveLength: (x, n) => sizeOf(x) === n,
  toHaveProperty(x, path, ...value) {
    for (const key of typeof path === "string" ? path.split(".") : [path].flat()) {
      if (x == null || !(key in Object(x))) return false;
      x = x[key];
    }
    return !value.length || equal(x, value[0]);
  },
  toInclude: matches,
  toMatch: matches,
  toMatchInlineSnapshot: snapshot,
  toMatchObject: (x, y) => equal(x, y, "subset"),
  toMatchSnapshot: snapshot,
  toSatisfy: (x, f) => f(x),
  toStartWith: (x, start) => x.startsWith(start),
  toStrictEqual: (x, y) => equal(x, y, "strict"),
};

function isErrorLike(error, wanted) {
  if (wanted === undefined) return true;
  if (wanted instanceof Pattern) return wanted.asymmetricMatch(error);
  if (typeof wanted === "function") return error instanceof wanted;
  if (typeof wanted === "string" || wanted instanceof RegExp) return matches(String(error?.message ?? error), wanted);
  return error?.message === wanted.message;
}
const hasCode = (error, C, code) => error instanceof C && error.code === code;
/** These get what a function throws. */
const THROW_MATCHERS = {
  toThrow: isErrorLike,
  toThrowError: isErrorLike,
  toThrowErrorMatchingInlineSnapshot: error => snapshot(error.message),
  toThrowErrorMatchingSnapshot: error => snapshot(error.message),
  toThrowWithCode: hasCode,
  toThrowWithCodeAsync: hasCode,
};

function later(promise) {
  promise.catch(() => {});
  pending.push(promise);
  return promise;
}

class Expectation {
  constructor(value, isNegated, outcome) {
    Object.assign(this, { value, isNegated, outcome });
  }
  get not() {
    return new Expectation(this.value, !this.isNegated, this.outcome);
  }
  get resolves() {
    return new Expectation(this.value, this.isNegated, "resolves");
  }
  get rejects() {
    return new Expectation(this.value, this.isNegated, "rejects");
  }
}
function addMatcher(name, test) {
  Expectation.prototype[name] ??= function (...args) {
    const { value, isNegated, outcome } = this;
    assertions.made++;
    function judge(x, isCalled = true) {
      equal.difference = undefined;
      if (!!(isCalled && test(x, ...args)) !== isNegated) return;
      const { key = "", got, wanted } = equal.difference ?? { got: x, wanted: args[0] };
      const [a, b] = [got, wanted].map(x => show(x).slice(0, 300));
      throw new Error(`${isNegated ? "not." : ""}${name}(${String(key)}) got ${a} for ${b}`);
    }
    function check(x) {
      if (!THROW_MATCHERS[name]) return judge(x);
      if (typeof x !== "function") return judge(x, false);
      let result;
      try {
        result = x();
      } catch (error) {
        return judge(error);
      }
      const returned = () => judge("no error", false);
      return result instanceof Promise ? later(result.then(returned, judge)) : returned();
    }
    function refuse(x) {
      throw new Error(`${outcome} got ${show(x).slice(0, 300)}`);
    }
    if (!outcome) return check(value);
    return later(outcome === "resolves" ? value.then(check, refuse) : value.then(refuse, judge));
  };
}
for (const [name, test] of Object.entries({ ...MATCHERS, ...THROW_MATCHERS })) addMatcher(name, test);

const expect = Object.assign(value => new Expectation(value, false), {
  not: {},
  assertions: n => void (assertions.wanted = n),
  hasAssertions() {},
  unreachable(message) {
    throw new Error(`unreachable: ${show(message)}`);
  },
  extend(matchers) {
    for (const name in matchers) addMatcher(name, (...args) => matchers[name].apply({ equals: equal }, args).pass);
  },
});
for (const [name, test] of Object.entries({
  any: (x, C) => x != null && (C === Object ? isObject(x) : Object(x) instanceof C),
  anything: x => x != null,
  arrayContaining: (x, list) => Array.isArray(x) && list.every(y => containsEqual(x, y)),
  closeTo: MATCHERS.toBeCloseTo,
  objectContaining: (x, o) => x != null && Object.keys(o).every(key => equal(x[key], o[key])),
  stringContaining: matches,
  stringMatching: (x, pattern) => matches(x, RegExp(pattern)),
})) {
  expect[name] = (...args) => new Pattern(x => test(x, ...args), args[0]);
  expect.not[name] = (...args) => new Pattern(x => !test(x, ...args), args[0]);
}

function mock(implementation) {
  const once = [];
  function mocked(...args) {
    mocked.mock.calls.push(args);
    return (once.shift() ?? implementation)?.apply(this, args);
  }
  const mockImplementation = f => ((implementation = f), mocked);
  return Object.assign(mocked, {
    mock: { calls: [] },
    mockClear: () => void (mocked.mock.calls = []),
    mockImplementation,
    mockImplementationOnce: f => (once.push(f), mocked),
    mockReturnValue: x => mockImplementation(() => x),
  });
}
const spies = [];
function spyOn(o, key) {
  const original = o[key];
  spies.push((o[key] = Object.assign(mock(original), { mockRestore: () => void (o[key] = original) })));
  return o[key];
}
mock.restore = () => spies.splice(0).forEach(spy => spy.mockRestore());

/** Throws what the matchers could not throw at once. */
async function settle() {
  await Promise.all(pending);
  const { made, wanted = made } = assertions;
  if (made !== wanted) throw new Error(`${made} of ${wanted} assertions were made`);
}

module.exports = { expect, mock, settle, snapshots, spyOn };
