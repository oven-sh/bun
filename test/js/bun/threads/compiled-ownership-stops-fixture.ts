// To turn a value into a getter stops the other threads, and the thread that does it then tells each of their VMs of the changed prototypes.
class Base {
  a = 1;
}
class Middle extends Base {
  b = 1;
}
class Leaf extends Middle {
  c = 1;
}
const parents: (typeof Base)[] = [Base, Middle, Leaf];
const extend = (Parent: typeof Base) =>
  class extends Parent {
    #hidden = 1;
    read = () => this.#hidden;
  };

type Pair = { item: Base; Heir: typeof Base };
function make(random: number): Pair {
  const Heir = extend(parents[(random >> 9) % parents.length]);
  return { item: new Heir(), Heir };
}

function next(random: number) {
  random ^= random << 13;
  random ^= random >>> 17;
  random ^= random << 5;
  return random & 0x7fffffff || 1;
}

function countKeys(pair: Pair) {
  let count = 0;
  for (const _ in pair.item) count++;
  return count;
}

let shared = make(1);

function run(id: number) {
  const end = performance.now() + 1500;
  let wrong = 0;
  let previous = shared;
  for (let random = id * 7919 + 13, turn = 0; turn & 15 || performance.now() < end; turn++) {
    const pair = shared;
    random = next(random);
    const choice = (random >> 9) % 5;
    if (choice < 2) {
      if (countKeys(pair) < 2) wrong++;
    } else if (choice < 4) {
      Object.setPrototypeOf(pair.item, previous.Heir.prototype);
    } else {
      const descriptor = random & 64 ? { value: 1, configurable: true } : { get: () => 1, configurable: true };
      Object.defineProperty(pair.Heir.prototype, "changing", descriptor);
    }
    if (random % 31 === 0) {
      previous = pair;
      shared = make(random);
    }
  }
  return wrong;
}

const threads = [1, 2, 3].map(id => new Thread(run, id));
console.log([run(0), ...threads.map(thread => thread.join())].join());
