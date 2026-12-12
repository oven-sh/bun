// Threads change the heap while it is being marked. Argument: the case.
function same(actual, expected) {
  if (actual !== expected) throw new Error(`expected ${expected}, got ${actual}`);
}

function onThreads(fn) {
  const randomFrom = x => n => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) % n;
  for (const thread of [1, 2, 3, 4].map(id => new Thread(fn, randomFrom(id), id))) thread.join();
}

const leaf = number => ({ number, list: [number, "s" + number] });
function checked(value) {
  same(value.list[0], value.number);
  same(value.list[1], "s" + value.number);
  return value;
}

// Each holds one leaf. Most change their storage when they get another.
const kindsOfHolders = [
  { make: value => ({ value }), get: o => o.value, set: (o, value) => (o.value = value) },
  { make: value => next => (value = next ?? value), get: fn => fn(), set: (fn, value) => fn(value) },
  {
    make: value => [value],
    get: list => list[0],
    set(list, value, i) {
      list[0] = value;
      if (list.push(i) > 40) list.length = 1;
    },
  },
  {
    make: value => Object.assign(JSON.parse('{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1}'), { value }),
    get: o => o.value,
    set(o, value, i) {
      o["p" + (i % 37)] = i;
      if (i % 5 === 0) delete o.value;
      o.value = value;
    },
  },
  {
    make: value => new Map([[0, value]]),
    get: map => map.get(0),
    set(map, value, i) {
      if (map.size > 40) map.clear();
      map.set(i + 1, 0).set(0, value);
    },
  },
];

const cases = {
  onlyReferenceMovesBetweenHolders() {
    onThreads(random => {
      const kindOf = index => kindsOfHolders[index % kindsOfHolders.length];
      const holders = Array.from({ length: 2000 }, (_, i) => kindOf(i).make(leaf(i)));
      for (let i = 0; i < 150_000; i++) {
        const a = random(holders.length);
        const b = random(holders.length);
        const ofA = checked(kindOf(a).get(holders[a]));
        const ofB = checked(kindOf(b).get(holders[b]));
        kindOf(a).set(holders[a], i & 3 ? ofB : leaf(i), i);
        kindOf(b).set(holders[b], ofA, i);
      }
    });
  },

  cachedStructuresDie() {
    const prototypes = Array.from({ length: 16 }, (_, i) => ({ tag: i, twice: 2 * i }));
    onThreads((random, id) => {
      for (let i = 0; i < 2000; i++) {
        const name = `n${id}_${i}`;
        prototypes[random(16)] = Object.create({ tag: i, twice: 2 * i, [name]: -1 });
        const o = Object.create(prototypes[random(16)]);
        o[name] = i;
        for (let k = 0; k < 12; k++) {
          same(o.twice, 2 * o.tag);
          same(o[name], i);
          same(o.absent, undefined);
        }
        same(Object.keys(Object.assign({ z: 1 }, o, { [name.toUpperCase()]: 2 })).join(), `z,${name},N${id}_${i}`);
      }
    });
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
