// Handlers that are instances of a class, as in Vue, and drafts, as in Immer. The methods of the class are replaced, shadowed, deleted and restored.
// STATISTIC: KnownProxyTrapsCalled >= 2
const lines = [];
let seen = 0;
class BaseHandler {
  constructor(isShallow = false) {
    this.isShallow = isShallow;
  }
  get(target, key, receiver) {
    seen++;
    const value = Reflect.get(target, key, receiver);
    return typeof value === "object" && value !== null && !this.isShallow ? reactive(value) : value;
  }
}
class MutableHandler extends BaseHandler {
  set(target, key, value, receiver) {
    const old = target[key];
    const isSet = Reflect.set(target, key, value, receiver);
    if (old !== value) seen += 100;
    return isSet;
  }
}
const mutable = new MutableHandler();
const known = new WeakMap();
function reactive(target) {
  let proxy = known.get(target);
  if (!proxy) known.set(target, (proxy = new Proxy(target, mutable)));
  return proxy;
}
const state = reactive({ count: 1, inner: { deep: 2, list: [1, 2, 3] }, name: "a" });
function readOnce() {
  return state.count + state.inner.deep + state.name + state.inner.list[1] + state.inner.list.length;
}
function writeOnce(value) {
  state.count = value;
  state.inner.deep = value;
  return state.count;
}
function loop(turns) {
  let sum = 0;
  for (let turn = 0; turn < turns; turn++) {
    sum += state.count + state.inner.deep;
    state.count = turn;
  }
  return sum;
}
const attempt = f => {
  try {
    return String(f());
  } catch (error) {
    return error.name;
  }
};
function all(name) {
  for (let turn = 0; turn < 3; turn++)
    lines.push([name, attempt(readOnce), attempt(() => writeOnce(turn)), attempt(() => loop(5)), seen].join(" "));
}
all("first");
const { get } = BaseHandler.prototype;
const { set } = MutableHandler.prototype;
BaseHandler.prototype.get = function (target, key) {
  return this === mutable ? get.call(this, target, key) : "another";
};
all("replaced");
MutableHandler.prototype.get = (target, key) => (key === "count" ? 50 : target[key]);
all("in front");
delete MutableHandler.prototype.get;
BaseHandler.prototype.get = get;
all("put back");
mutable.get = (target, key) => (key === "inner" ? { deep: 7, list: [] } : 3);
all("own");
delete mutable.get;
all("taken away");
MutableHandler.prototype.set = () => false;
all("refuses");
MutableHandler.prototype.set = set;
mutable.isShallow = true;
all("shallow");
mutable.isShallow = false;
Object.setPrototypeOf(mutable, { get: () => 4 });
all("another above");
Object.setPrototypeOf(mutable, null);
all("nothing above");
Object.setPrototypeOf(mutable, MutableHandler.prototype);
Object.defineProperty(BaseHandler.prototype, "get", {
  get() {
    seen += 1000;
    return get;
  },
  configurable: true,
});
all("by an accessor");
Object.defineProperty(BaseHandler.prototype, "get", { value: get, writable: true, configurable: true });
delete BaseHandler.prototype.get;
all("without");
BaseHandler.prototype.get = get;
all("last");

class Plain {
  constructor(reads) {
    this.reads = reads;
  }
  get(target, key) {
    this.reads++;
    return target[key];
  }
}
const plain = new Plain(0);
const wrap = target => new Proxy(target, plain);
const wrapped = wrap({ n: 1 });
function read(turns) {
  let sum = 0;
  for (let turn = 0; turn < turns; turn++) sum += wrapped.n;
  return sum;
}
const getOfPlain = Plain.prototype.get;
for (const change of [
  () => {},
  () => {
    Plain.prototype.get = () => 7;
  },
  () => {
    Plain.prototype.get = getOfPlain;
  },
  () => {
    plain.get = () => 8;
  },
  () => {
    delete plain.get;
  },
  () => {
    delete Plain.prototype.get;
  },
  () => {
    Plain.prototype.get = getOfPlain;
  },
  () => {
    Object.setPrototypeOf(plain, { get: () => 9 });
  },
  () => {
    Object.setPrototypeOf(plain, Plain.prototype);
  },
  () => {
    Object.freeze(plain);
  },
]) {
  change();
  lines.push(
    attempt(() => read(4)),
    attempt(() => read(4)),
    attempt(() => wrapped.n),
    plain.reads,
  );
}

const drafts = {
  get(state, key) {
    if (key === Symbol.iterator) return state;
    return state.copy ? state.copy[key] : state.base[key];
  },
  set(state, key, value) {
    if (!state.copy) state.copy = { ...state.base };
    state.copy[key] = value;
    return true;
  },
};
function produce(base, recipe) {
  const state = { base, copy: null };
  recipe(new Proxy(state, drafts));
  return state.copy || state.base;
}
let sum = 0;
function produceOften(turns) {
  for (let turn = 0; turn < turns; turn++) {
    const made = produce({ a: turn, b: 2 }, draft => {
      draft.a = draft.b + 1;
    });
    sum += made.a;
    sum += produce(made, draft => {}).b;
  }
}
produceOften(500);
const setOfDrafts = drafts.set;
drafts.set = () => false;
lines.push(attempt(() => produceOften(5)));
drafts.set = setOfDrafts;
drafts.get = () => 9;
lines.push(attempt(() => produceOften(5)));
delete drafts.get;
lines.push(
  attempt(() => produceOften(5)),
  sum,
);
console.log(lines.join("\n"));
