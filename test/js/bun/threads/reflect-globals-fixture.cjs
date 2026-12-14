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

const globalOf = sandbox => vm.runInContext("this", vm.createContext(sandbox));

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

  "threads of a context count with Atomics on its globalThis"() {
    for (const start of ["globalThis.n = 0", "var n = 0", "var n; Atomics.store(globalThis, 'n', 0)"]) {
      const sandbox = {};
      const text = `${start};
        const count = () => { for (let i = 0; i < ${rounds}; i++) Atomics.add(globalThis, "n", 1); };
        [0, 1, 2].map(() => new Thread(count)).forEach(thread => thread.join());
        [n, globalThis.n]`;
      assert.deepStrictEqual([...vm.runInNewContext(text, sandbox), sandbox.n], Array(3).fill(3 * rounds));
    }
  },

  "Atomics on a globalThis and on its contextified object lose no update"() {
    const nested = sandbox => globalOf(globalOf(sandbox));
    const proxied = sandbox => globalOf(new Proxy(sandbox, { has: Reflect.has }));
    const plain = () => vm.runInThisContext("({ n: 0 })");
    for (const makeGlobal of [globalOf, nested, proxied]) {
      for (const sandbox of [{ n: 0 }, plain()]) {
        const global = makeGlobal(sandbox);
        race(
          () => Atomics.add(sandbox, "n", 1),
          () => Atomics.add(global, "n", 1),
        );
        assert.deepStrictEqual([sandbox.n, Atomics.load(global, "n")], [2 * rounds, 2 * rounds]);
      }
    }
  },

  "Atomics change a var of a context in one step"() {
    for (const context of [vm.createContext({}), vm.createContext(vm.constants.DONT_CONTEXTIFY)]) {
      const [global, read, assign] = vm.runInContext("var n = 0; [globalThis, () => n, to => n = to]", context);
      assert.deepStrictEqual([Atomics.add(global, "n", 1), read(), context.n], [0, 1, 1]);
      assert.deepStrictEqual([Atomics.sub(global, "n", 1), read(), context.n], [1, 0, 0]);
      let previous;
      race(
        () => assign(10),
        () => (previous = Atomics.add(global, "n", 1)),
        () => {
          assert.deepStrictEqual([read(), context.n], previous ? [11, 11] : [10, 10]);
          assign(0);
        },
      );
    }

    const text = "var n; Atomics.store(globalThis, 'n', 1); Atomics.add(globalThis, 'n', 1); n";
    assert.strictEqual(vm.runInNewContext(text, Object.seal({})), 2);

    // The object gets a var with its first value.
    const sandbox = {};
    const global = globalOf(sandbox);
    vm.runInContext("var " + Array.from({ length: rounds }, (_, round) => "v" + round), sandbox);
    const seen = [];
    const claim = id => round => (seen[id] = Atomics.compareExchange(global, "v" + round, undefined, id));
    race(claim(0), claim(1), round =>
      assert.deepStrictEqual(
        seen,
        [
          [undefined, 0],
          [1, undefined],
        ][sandbox["v" + round]],
      ),
    );
  },

  async "a globalThis and its contextified object have the same waiters"() {
    const sandbox = { turn: 0 };
    const global = globalOf(sandbox);
    for (const [waitOn, notifyOn] of [
      [global, sandbox],
      [sandbox, global],
    ]) {
      const { value } = Atomics.waitAsync(waitOn, "turn", sandbox.turn);
      assert.strictEqual(Atomics.notify(notifyOn, "turn"), 1);
      assert.strictEqual(await value, "ok");
      race(
        round => Atomics.wait(waitOn, "turn", 0, round % 2 ? Infinity : 1e6),
        () => (Atomics.store(notifyOn, "turn", 1), Atomics.notify(notifyOn, "turn")),
        () => (sandbox.turn = 0),
      );
    }

    vm.runInContext("var late", sandbox);
    const { value } = Atomics.waitAsync(global, "late", undefined);
    assert.strictEqual(vm.runInContext("late = 1; Atomics.notify(globalThis, 'late')", sandbox), 1);
    assert.strictEqual(await value, "ok");
  },

  "Atomics on a globalThis get past no trap, accessor or restriction"() {
    const refusal = { name: "TypeError", message: "Atomics operations cannot be performed on a Proxy" };
    const withTrap = name => globalOf(new Proxy(new Proxy({ n: 0 }, { [name]: Reflect[name] }), {}));
    for (const global of ["get", "set", "defineProperty"].map(withTrap)) {
      assert.throws(() => Atomics.add(global, "n", 1), refusal);
      assert.deepStrictEqual([Atomics.load(global, "n"), Atomics.wait(global, "n", 1)], [0, "not-equal"]);
    }
    const { proxy, revoke } = Proxy.revocable({ n: 0 }, {});
    assert.throws(() => Atomics.add(globalOf(proxy), "n", { valueOf: () => (revoke(), 1) }), refusal);

    const ofProxy = withTrap("getOwnPropertyDescriptor");
    const ofRestrictedProxy = globalOf(Thread.restrict(new Proxy({ n: 0 }, {})));
    const ofAccessor = globalOf({ get n() {} });
    const sandbox = { n: 0 };
    const ofRestricted = globalOf(sandbox);
    Thread.restrict(sandbox);
    for (const name of ["add", "load", "store", "compareExchange", "wait", "waitAsync", "notify"]) {
      const call = global => () => Atomics[name](global, "n", 1, 1);
      assert.throws(call(ofProxy), refusal);
      assert.throws(call(ofAccessor), { name: "TypeError", message: /own data property/ });
      assert.throws(() => new Thread(call(ofRestricted)).join(), ConcurrentAccessError);
      assert.throws(() => new Thread(call(ofRestrictedProxy)).join(), ConcurrentAccessError);
    }
    assert.deepStrictEqual([Atomics.add(ofRestricted, "n", 1), sandbox.n], [0, 1]);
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

Promise.resolve(cases[process.argv[2]]()).then(() => console.log("done"));
