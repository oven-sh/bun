// Proxies that share a handler, in fields, in arrays and returned by functions, over targets of every kind. The traps are replaced, deleted and restored, targets constrain what the traps return, and some values are not proxies.
// STATISTIC: KnownProxyTrapsCalled >= 4
const lines = [];
let seen = 0;
const handler = {
  get(target, key, receiver) {
    seen++;
    return Reflect.get(target, key, receiver);
  },
  set(target, key, value) {
    seen += 10;
    target[key] = value;
    return true;
  },
};
const wrap = target => new Proxy(target, handler);
class Holder {
  constructor(target) {
    this.inner = wrap(target);
  }
  sum(turns) {
    let sum = 0;
    for (let turn = 0; turn < turns; turn++) sum += this.inner.size;
    return sum;
  }
  fill(turns) {
    for (let turn = 0; turn < turns; turn++) this.inner.size = turn;
    return this.inner.size;
  }
}
class Sized {
  constructor(size) {
    this.size = size;
  }
}
class Counts {
  #reads = 0;
  get size() {
    return ++this.reads;
  }
  reads = 0;
}
const targets = [
  { size: 1 },
  new Sized(2),
  JSON.parse('{"size":3,"more":4}'),
  Object.assign(new Sized(4), { more: 1 }),
  Object.create({ size: 5 }),
  [6],
  function size() {},
  new Counts(),
  Object.freeze({ size: 7 }),
  Object.freeze(new Sized(8)),
  Object.defineProperty({}, "size", { value: 9 }),
  Object.defineProperty({}, "size", { get: undefined, set() {} }),
  new Map(),
  new Uint8Array(3),
  wrap({ size: 10 }),
];
const attempt = f => {
  try {
    return String(f());
  } catch (error) {
    return error.name + " " + (error.message === "" ? "" : "said");
  }
};
function list(proxies, turns) {
  let text = "";
  for (let turn = 0; turn < turns; turn++) text += proxies[turn % proxies.length].size + " ";
  return text;
}
function all(name) {
  const holders = targets.map(target => new Holder(target));
  lines.push(name + " " + holders.map(holder => attempt(() => holder.sum(5))).join());
  lines.push(name + " " + holders.map(holder => attempt(() => holder.fill(3))).join());
  lines.push(name + " " + attempt(() => list(targets.slice(0, 5).map(wrap), 12)) + seen);
}
all("first");
all("again");
const { get, set } = handler;
handler.get = function (target, key) {
  return this === handler ? key + typeof target : "another";
};
all("replaced");
delete handler.get;
all("without");
handler.get = get;
handler.set = () => false;
all("refuses");
handler.set = set;
handler.get = (target, key) => (key === "size" ? 1000 : undefined);
all("lies");
handler.get = () => {
  throw new RangeError("trap");
};
all("throws");
handler.get = get;
Object.setPrototypeOf(handler, {
  has() {
    return true;
  },
});
all("below");
// The trap itself freezes the target.
let turns = 0;
handler.get = target => {
  if (++turns === 4) Object.freeze(target);
  return turns;
};
lines.push(
  attempt(() => new Holder({ size: 1 }).sum(6)),
  attempt(() => new Holder(JSON.parse('{"size":1}')).sum(6)),
  turns,
);
handler.get = get;
const { proxy, revoke } = Proxy.revocable({ size: 1 }, handler);
class Changed {
  inner = wrap({ size: 2 });
  sum(turns) {
    let sum = 0;
    for (let turn = 0; turn < turns; turn++) sum += this.inner.size;
    return sum;
  }
  fill(turns) {
    for (let turn = 0; turn < turns; turn++) this.inner.size = turn;
    return this.inner.size;
  }
}
const held = new Changed();
held.inner = proxy;
lines.push(held.sum(3));
revoke();
lines.push(
  attempt(() => held.sum(3)),
  attempt(() => held.fill(3)),
);
held[JSON.parse('"inner"')] = { size: 5 };
lines.push(held.sum(3), held.fill(4), seen);
held[JSON.parse('"inner"')] = Reflect.construct(Proxy, [{ size: 6 }, { get: () => 60 }]);
lines.push(held.sum(3), held.fill(4));
let total = 0;
const many = Array.from({ length: 5 }, (_, index) => wrap({ size: index }));
for (let turn = 0; turn < 3000; turn++) {
  total += many[turn % 5].size;
  many[turn % 5].size = turn % 9;
}
lines.push(total, seen);
console.log(lines.join("\n"));
