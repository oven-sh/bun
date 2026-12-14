const assert = require("node:assert");
const vm = require("node:vm");

const rounds = Number(process.env.STEPS ?? 1000);

/** In each round two threads call one function each at about the same time, and then this one calls check(). */
function race(first, second, check = () => {}) {
  const arrivals = new Int32Array(new SharedArrayBuffer(4));
  function meet(place) {
    Atomics.add(arrivals, 0, 1);
    Atomics.notify(arrivals, 0);
    for (let spins = 0, seen; (seen = Atomics.load(arrivals, 0)) < 2 * place;) {
      if (++spins > 2000) Atomics.wait(arrivals, 0, seen);
    }
  }
  function run(step, after) {
    try {
      for (let round = 0; round < rounds; round++) {
        meet(2 * round + 1);
        for (let spins = Math.random() * 2 ** (round % 10); spins > 0; spins--) Atomics.load(arrivals, 0);
        step(round);
        meet(2 * round + 2);
        after(round);
      }
    } catch (error) {
      console.error(error);
      process.exit(1);
    }
  }
  const other = new Thread(run, first, () => {});
  run(second, check);
  other.join();
}

const globalOf = sandbox => vm.runInContext("globalThis", vm.createContext(sandbox));

const cases = {
  "eval declares a function while a script declares a let"() {
    let error;
    const declare = round => {
      error = undefined;
      try {
        (0, eval)(`function first${round}() {} function second${round}() {}`);
      } catch (caught) {
        error = caught;
      }
    };
    const check = round => {
      assert.deepStrictEqual(
        [error?.name, typeof globalThis["first" + round], typeof globalThis["second" + round]],
        error ? ["SyntaxError", "undefined", "undefined"] : [undefined, "function", "function"],
      );
      assert.strictEqual(vm.runInThisContext("first" + round), 1);
    };
    race(declare, round => vm.runInThisContext(`let first${round} = 1`), check);
  },

  "eval declares a function while it is deleted"() {
    const remove = () => {
      for (let i = 0; i < 20; i++) delete globalThis.deleted;
    };
    race(round => (0, eval)(`function deleted() { ${round % 2} }`), remove);
  },

  "Atomics refuse the globalThis of a contextified object"() {
    const sandbox = { own: 0 };
    const global = globalOf(sandbox);
    vm.runInContext("var declared = 0, unassigned", sandbox);
    for (const key of ["declared", "unassigned", "own"]) {
      for (const name of ["add", "load", "store", "compareExchange", "wait", "waitAsync", "notify"]) {
        assert.throws(() => Atomics[name](global, key, 1, 1), {
          name: "TypeError",
          message: "Atomics operations cannot be performed on the globalThis of a contextified object",
        });
      }
    }
    for (const context of [sandbox, vm.createContext(vm.constants.DONT_CONTEXTIFY)]) {
      vm.runInContext("var count = 0", context);
      const add = () => Atomics.add(context, "count", 1);
      race(add, add);
      assert.strictEqual(vm.runInContext("globalThis.count", context), 2 * rounds);
    }
  },

  "no prototype cycle goes through a globalThis"() {
    for (const global of [globalThis, globalOf({})]) {
      const object = vm.runInThisContext("({})");
      const original = Object.getPrototypeOf(global);
      const didSet = [];
      race(
        () => (didSet[0] = Reflect.setPrototypeOf(object, global)),
        () => (didSet[1] = Reflect.setPrototypeOf(global, object)),
        () => {
          assert.notStrictEqual(didSet[0], didSet[1]);
          Object.setPrototypeOf(object, original);
          Object.setPrototypeOf(global, original);
        },
      );
      assert.throws(() => Object.setPrototypeOf(global, global), { message: "cyclic __proto__ value" });
    }
  },

  "a context and its object agree after a deletion"() {
    const sandbox = {};
    const global = globalOf(sandbox);
    const remove = () => delete global.key;
    const check = () => {
      assert.strictEqual("key" in global, "key" in sandbox);
      remove();
    };
    race(() => (global.key = 1), remove, check);
    race(() => Object.defineProperty(global, "key", { value: 1, configurable: true }), remove, check);
  },

  "a context does not delete from an object of another thread"() {
    for (const sandbox of [{ key: 1 }, vm.runInThisContext("({ key: 1 })")]) {
      const global = globalOf(sandbox);
      Thread.restrict(sandbox);
      assert.throws(() => new Thread(() => delete global.key).join(), ConcurrentAccessError);
      assert.deepStrictEqual([sandbox.key, delete global.key, sandbox.key], [1, true, undefined]);
    }
  },

  "dates are in the zone that process.env.TZ ends up with"() {
    function raceOn(env) {
      const set = () => (env.TZ = "Pacific/Marquesas");
      const check = () => assert.strictEqual(new Date(0).getTimezoneOffset() === 570, env.TZ === "Pacific/Marquesas");
      race(set, round => (round % 2 ? (env.TZ = "UTC") : delete env.TZ), check);
    }
    raceOn(process.env);
    const { Worker, SHARE_ENV } = require("node:worker_threads");
    new Worker("", { eval: true, env: SHARE_ENV });
    raceOn(process.env);
  },
};

cases[process.argv[2]]();
console.log("done");
