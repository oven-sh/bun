// COUNTER: StoresOfProxiesLeftToTargets >= 1000
// Counters stand before sheds, plain heaps and shelves. Their clerks know how to read what is not there, and nothing of laying down: what is laid on a counter lies in the depot behind it.
let asked = 0;
const heard = [];
class Shed {
  constructor(number) {
    this.grain = number;
    this.salt = number / 2;
    if (number % 2) this.oil = null;
  }
  set cloth(value) {
    heard.push(value, this === counters[0], this === depots[0]);
  }
  get cloth() {
    return 4;
  }
}
class Barn extends Shed {
  constructor(number) {
    super(number);
    this.iron = "i" + number;
  }
}
const zero = { get: (depot, key) => (key in depot ? depot[key] : 0) };
const defines = {
  defineProperty(depot, key, descriptor) {
    asked++;
    return Reflect.defineProperty(depot, key, descriptor);
  },
};
const tells = {
  getOwnPropertyDescriptor(depot, key) {
    asked += 100;
    return Reflect.getOwnPropertyDescriptor(depot, key);
  },
};
const learns = {};
const depots = [
  new Shed(1),
  new Barn(2),
  JSON.parse('{"grain":1,"iron":4}'),
  Object.assign(new Shed(3), { wool: 1 }),
  Object.create({ salt: 1 }),
  Object.freeze({ oil: 1 }),
  [1, 2],
  Object.create(null),
  Object.create({
    set grain(value) {
      heard.push(value, this === counters[8]);
    },
  }),
];
const clerks = [zero, {}, zero, learns, {}, zero, zero, defines, zero];
const counters = depots.map((depot, at) => new Proxy(depot, clerks[at]));
counters.push(new Proxy(new Shed(5), tells));
const keys = JSON.parse('["grain","salt","oil","iron","wool","tin","cloth","0","nowhere","extra",1]');
const parts = JSON.parse('[["gr","ain"],["sa","lt"],["wo","ol"]]');
const values = JSON.parse('[1,2.5,"text",null,true,{"a":1},[2],-7]');
function lay(counter, key, value) {
  try {
    counter[key] = value;
    return 0;
  } catch (error) {
    return error instanceof TypeError ? 1 : 2;
  }
}
function fill(turns) {
  let sum = 0;
  for (let at = 0; at < turns; at++) {
    const counter = counters[at % counters.length];
    const key = keys[(at * 3) % keys.length];
    const part = parts[at % parts.length];
    let told = lay(counter, key, values[at % values.length]);
    told += 4 * lay(counter, part[0] + part[1], at);
    told += 16 * lay(counter, "salt", at & 7);
    if (at % 5 === 2) told += 64 * +Reflect.set(counter, key, at);
    sum = (sum * 33 + told) | 0;
    if (at % 31 === 7) delete depots[2].tin;
    if (at % 401 === 150) learns.defineProperty = defines.defineProperty;
    if (at % 401 === 160) delete learns.defineProperty;
    if (at % 401 === 250) learns.set = (depot, name, value) => ((depot[name] = value), (asked += 10000), true);
    if (at % 401 === 260) delete learns.set;
  }
  return sum;
}
function show(depot) {
  return Reflect.ownKeys(depot)
    .map(key => {
      const { value, writable, enumerable, configurable } = Reflect.getOwnPropertyDescriptor(depot, key);
      return String(key) + +writable + +enumerable + +configurable + JSON.stringify(value);
    })
    .join(" ");
}
for (const turns of [5, 60, 700, 2500]) console.log(turns, fill(turns), asked, heard.length);
console.log(depots.map(show).join("\n"));
console.log(heard.slice(-6).map(String).join(" "));

// Words are counted at a counter whose clerk says nothing for zero.
const counts = new Proxy({}, zero);
for (let at = 0; at < 900; at++) counts[keys[at % 6]] += 1;
console.log(JSON.stringify(counts));
const { proxy, revoke } = Proxy.revocable(new Shed(7), {
  get set() {
    asked++;
    return undefined;
  },
});
console.log(lay(proxy, keys[1], 4), lay(proxy, keys[8], 5), asked);
revoke();
console.log(lay(proxy, keys[1], 4));
const nested = new Proxy(new Proxy(depots[1], {}), zero);
console.log(lay(nested, keys[3], "new"), depots[1].iron, lay(nested, keys[6], 8), heard.length);
// A clerk who takes the counter away while he is asked: what is behind it is not reached any more.
let turned = 0;
function makeTurning() {
  const made = Proxy.revocable(new Shed(9), {
    get set() {
      if (turned++ % 7 === 5) made.revoke();
      return undefined;
    },
  });
  return made.proxy;
}
let turning = makeTurning();
const results = [];
for (let at = 0; at < 60; at++) {
  results.push(lay(turning, keys[1], at));
  if (results.at(-1)) turning = makeTurning();
}
console.log(results.join(""));
