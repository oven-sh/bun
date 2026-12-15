// A store of a value that does not fit its slot stops the other threads, which lets go of every lock.
import assert from "node:assert";
import vm from "node:vm";

// The compiler knows nothing of what comes out.
function opaque(value: unknown): any {
  const box = JSON.parse("{}");
  box[process.argv.length] = value;
  return box[process.argv.length];
}

class Count {
  n = 0;
}
enum Phase {
  Idle,
  Busy,
}
// Its optional fields are in the extension, as long as the constructor does not fill them.
class Service {
  id = 0;
  count?: Count;
  fallback?: Count;
  previous?: Count;
  phase?: Phase;
  rank?: 0 | 1 | 2;
  start() {
    this.count = new Count();
    this.phase = Phase.Idle;
    this.rank = 0;
    return this;
  }
  rotate() {
    this.previous = this.fallback = this.count;
  }
}
class Sandbox {
  level: number = 0;
}

function total(services: Service[]) {
  let sum = 0;
  for (const service of services) sum += service.count!.n + service.phase! + service.rank!;
  return sum;
}

const arrivals = new Int32Array(new SharedArrayBuffer(8));
const nap = () => Atomics.wait(arrivals, 1, 0, 0.02);

function race(rounds: number, first: (round: number) => void, second: (round: number) => void) {
  function run(step: (round: number) => void) {
    for (let round = 0; round < rounds; round++) {
      Atomics.add(arrivals, 0, 1);
      for (let spins = 0; Atomics.load(arrivals, 0) < 2 * round + 2; spins++) if (spins > 2000) nap();
      step(round);
    }
  }
  const other = new Thread(() => run(first));
  run(second);
  other.join();
}

// Two threads change each service. The second to do so must see what the first has stored.
function onServices(change: (service: Service) => unknown, expectedSum: number) {
  const services = Array.from({ length: 500 }, () => new Service().start());
  if (total(services)) services[0].rotate();
  const first: unknown[] = [];
  const second: unknown[] = [];
  race(
    services.length,
    round => first.push(change(services[round])),
    round => second.push(change(services[round])),
  );
  assert.strictEqual(first.filter((seen, round) => seen === second[round]).length, 0);
  assert.strictEqual(total(services), expectedSum * services.length);
}

function increment(service: Service) {
  for (;;) {
    const old = Atomics.load(service, "count")!;
    // To the slot, a literal is no Count.
    const next: Count = { ...old, n: old.n + 1 };
    if (Atomics.compareExchange(service, "count", old, next) === old) return old;
  }
}

function inContexts(store: string, wrap = (sandbox: object) => sandbox) {
  const sandboxes = Array.from({ length: 60 }, () => new Sandbox());
  const contexts: any[] = sandboxes.map(sandbox =>
    vm.runInNewContext(
      `var level; ({ global: this, read: () => level, store: () => ${store} })`,
      wrap(opaque(sandbox)),
    ),
  );
  let sum = 0;
  for (const sandbox of sandboxes) sum += sandbox.level * 2;
  assert.strictEqual(sum, 0);
  const [name, text] = opaque(["level", "text"]);
  race(
    contexts.length,
    round => {
      // On one core, the thread that has slept more takes over when the stop ends.
      for (const end = performance.now() + 0.5; performance.now() < end;);
      contexts[round].store();
    },
    round => {
      while (Atomics.compareExchange(contexts[round].global, name, text, opaque(2)) !== text) nap();
    },
  );
  for (const { read, global } of contexts) assert.deepStrictEqual([read(), global.level], [2, 2]);
}

const cases: Record<string, () => void> = {
  compareExchange: () => onServices(increment, 2),
  exchange: () => onServices(service => Atomics.exchange(service, "count", opaque({ n: 1 })), 1),
  add: () => onServices(service => Atomics.add(opaque(service), "phase", opaque(2 ** 32)), 2 ** 33),
  sub: () => onServices(service => Atomics.sub(opaque(service), "rank", opaque(2 ** 32)), -(2 ** 33)),
  storesAtomically: () => inContexts(`Atomics.store(this, "level", "text")`),
  assigns: () => inContexts(`this.level = "text"`),
  defines: () => inContexts(`Object.defineProperty(this, "level", { value: "text" })`),
  assignsThroughProxy: () => inContexts(`this.level = "text"`, sandbox => new Proxy(sandbox, {})),
  assignsThroughContext: () => inContexts(`this.level = "text"`, sandbox => vm.runInNewContext("this", sandbox)),
};
cases[process.argv[2]]();
console.log("done");
