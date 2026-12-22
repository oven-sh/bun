// Object.isFrozen, isSealed and isExtensible of anything: as they are, frozen, sealed and prevented while the loop runs, proxies, primitives, functions, views, objects of every make.
class Moment {
  constructor(n) {
    this.n = n;
    this.isValid = n > 0;
  }
  valid() {
    if (!Object.isFrozen(this)) this.kept = this.n + 1;
    return this.kept;
  }
}
class Fast extends Moment {
  #secret = 1;
  get secret() {
    return this.#secret;
  }
}
function ask(o) {
  return (Object.isFrozen(o) ? 1 : 0) + (Object.isSealed(o) ? 2 : 0) + (Object.isExtensible(o) ? 4 : 0);
}
function askAll(list, n) {
  let s = "";
  for (let i = 0; i < n; i++) {
    try {
      s += ask(list[i % list.length]);
    } catch (error) {
      s += error.name;
    }
  }
  return s;
}
const dictionary = {};
for (let k = 0; k < 300; k++) dictionary["k" + k] = k;
for (let k = 0; k < 290; k++) delete dictionary["k" + k];
const traps = [];
const told = name =>
  new Proxy(
    { a: 1 },
    {
      isExtensible(t) {
        traps.push(name);
        return Reflect.isExtensible(t);
      },
      ownKeys(t) {
        traps.push("keys");
        return Reflect.ownKeys(t);
      },
    },
  );
const revoked = (() => {
  const p = Proxy.revocable({}, {});
  p.revoke();
  return p.proxy;
})();
const makers = [
  () => new Moment(3),
  () => new Fast(4),
  () => ({ a: 1, b: 2 }),
  () => ({}),
  () => [],
  () => [1, 2, 3],
  () => [0.5],
  () => [, 1],
  () => Object.create(null),
  () => Object.create({ a: 1 }),
  () => function () {},
  () => class {},
  () => () => 1,
  () => new Map(),
  () => new Set([1]),
  () => /a/g,
  () => new Date(0),
  () => new Uint8Array(3),
  () => new Uint8Array(0),
  () => new Error("e"),
  () => Object(1),
  () => Object("text"),
  () => Promise.resolve(1),
  () =>
    (function () {
      return arguments;
    })(1, 2),
  () => ({
    get a() {
      return 1;
    },
  }),
  () => ({ [Symbol.iterator]: 1 }),
  () => Object.assign(new Moment(1), { extra: 1 }),
  () => new (class extends Array {})(3),
  () => ({ ...dictionary }),
  () => told("t"),
  () => new WeakMap(),
  () => globalThis.process,
  () => Math,
  () => JSON,
];
const changes = [
  o => o,
  o => Object.freeze(o),
  o => Object.seal(o),
  o => Object.preventExtensions(o),
  o => {
    Object.preventExtensions(o);
    for (const k of Reflect.ownKeys(o))
      try {
        delete o[k];
      } catch {}
    return o;
  },
  o => {
    Object.defineProperty(o, "fixed", { value: 1 });
    return Object.preventExtensions(o);
  },
];
const lines = [];
for (let round = 0; round < 3; round++)
  for (let c = 0; c < changes.length; c++) {
    const list = [];
    for (let m = 0; m < makers.length; m++) {
      if (m > 30 && c) continue;
      let o;
      try {
        o = changes[c](makers[m]());
      } catch (error) {
        o = error.name;
      }
      list.push(o);
    }
    lines.push(askAll(list, list.length * 2));
  }
lines.push(askAll([0, -0, 1.5, NaN, "", "text", true, null, undefined, 10n, Symbol.iterator, revoked, dictionary], 40));
const moments = [];
for (let i = 0; i < 40; i++) moments.push(i % 3 ? new Moment(i) : new Fast(i));
let sum = 0;
for (let i = 0; i < 400; i++) {
  const m = moments[i % 40];
  if (i === 150) Object.freeze(moments[7]);
  if (i === 250) Object.seal(moments[8]);
  if (i === 300) moments[9].late = 1;
  try {
    sum += m.valid() || 0;
  } catch (error) {
    sum += 10000;
  }
}
lines.push(String(sum), askAll(moments, 40));
lines.push(
  makers.map(f => f()).filter(Object.isFrozen).length,
  makers
    .map(f => f())
    .map(Object.isExtensible)
    .join(),
  [1, {}, Object.freeze([])].map(Object.isSealed).join(),
  Object.isFrozen(),
  Object.isSealed(),
  Object.isExtensible(),
  Object.isFrozen.call(null, {}),
  Reflect.apply(Object.isFrozen, undefined, [Object.freeze({})]),
);
const growing = {};
let seen = "";
for (let i = 0; i < 30; i++) {
  if (i < 20) growing["p" + i] = i;
  if (i === 20) Object.preventExtensions(growing);
  if (i === 25) Object.freeze(growing);
  seen += ask(growing);
}
lines.push(seen);
function frozenOnes(list) {
  const out = [];
  for (const o of list) if (Object.isFrozen(o)) out.push(o);
  return out.length;
}
lines.push(frozenOnes([1, "a", {}, Object.freeze({}), [], Object.freeze([1]), null]));
console.log(lines.join("\n"));
console.log(traps.join());
