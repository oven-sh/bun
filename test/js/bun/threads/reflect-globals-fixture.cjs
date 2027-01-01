const assert = require("node:assert");
const vm = require("node:vm");

let rounds = Number(process.env.STEPS ?? 1000);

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

function contextWithVar(wrap = object => object) {
  // Not a compiled object: a change to the attributes of its field stops the other threads, which can still split a definition.
  const object = vm.runInThisContext("({ x: 0 })");
  const text = "var x; [(key, descriptor) => Reflect.defineProperty(globalThis, key, descriptor), () => x]";
  const [define, read] = vm.runInNewContext(text, wrap(object));
  return { object, define, read };
}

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

  "the first Atomics write to a var does not undo the next"() {
    // The two threads take a few hundred rounds to overlap.
    rounds = Math.max(rounds, 1000);
    const sandbox = {};
    const global = globalOf(sandbox);
    const names = Array.from({ length: rounds }, (_, i) => "v" + i);
    vm.runInContext(`var ${names}`, sandbox);
    race(
      round => Atomics.store(global, names[round], 1),
      round => {
        while (Atomics.compareExchange(global, names[round], 1, 2) !== 1);
      },
    );
    assert.deepStrictEqual([...vm.runInContext(`[${names}]`, sandbox)], Array(rounds).fill(2));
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

  "Atomics ask the handler of a contextified proxy once"() {
    let asked = 0;
    const context = vm.createContext(
      new Proxy(
        { n: 0 },
        {
          get set() {
            asked++;
          },
        },
      ),
    );
    const global = vm.runInContext("globalThis", context);
    for (const [operation, ...operands] of [
      ["add", 1],
      ["compareExchange", 1, 2],
      ["compareExchange", 1, 3],
    ]) {
      asked = 0;
      Atomics[operation](global, "n", ...operands);
      assert.strictEqual(asked, 1, operation);
    }
    assert.strictEqual(context.n, 2);
  },

  "Atomics call no trap or setter that a contextified object inherits"() {
    let calls = 0;
    const count = () => void calls++;
    const keys = Array.from({ length: rounds }, (_, round) => "v" + round);
    class WithSetters {
      set v0(value) {
        count();
      }
    }
    for (const key of [...keys.slice(1), "escape"]) Object.defineProperty(WithSetters.prototype, key, { set: count });
    const traps = { get: count, set: (...args) => (count(), Reflect.set(...args)) };

    for (const sandbox of [Object.create(new Proxy({}, traps)), new WithSetters(), Object.seal(new WithSetters())]) {
      const global = globalOf(sandbox);
      vm.runInContext("var " + keys, sandbox);
      calls = 0;
      const add = round => {
        Atomics.compareExchange(global, keys[round], undefined, 0);
        Atomics.add(global, keys[round], 1);
      };
      race(add, add, round => assert.strictEqual(Atomics.load(global, keys[round]), 2));
      Atomics.exchange(global, "escape", 1);
      assert.deepStrictEqual([Atomics.load(global, "escape"), calls], [1, 0]);
      assert.deepStrictEqual(
        [vm.runInContext("v0", sandbox), sandbox.v0],
        [2, Object.isSealed(sandbox) ? undefined : 2],
      );
    }
  },

  "Atomics look for traps before they read"() {
    let onLookup;
    const target = {};
    const sandbox = new Proxy(target, new Proxy({}, { get: () => void onLookup?.() }));
    const global = globalOf(sandbox);
    vm.runInContext("var n", sandbox);
    const read = vm.runInContext("() => n", sandbox);
    onLookup = () => assert.deepStrictEqual([read(), target.n], [undefined, undefined]);
    assert.deepStrictEqual([Atomics.exchange(global, "n", 1), read(), target.n], [undefined, 1, 1]);
  },

  "Atomics convert no object in the middle of an exchange"() {
    const object = { [Symbol.toPrimitive]: () => assert.fail("converted") };
    process.env.EXCHANGED = "1";
    for (const [holder, key] of [
      [[0], "length"],
      [globalOf([0]), "length"],
      [globalOf(new Int8Array(1)), 0],
      [process.env, "EXCHANGED"],
    ]) {
      const before = holder[key];
      assert.throws(() => Atomics.exchange(holder, key, object), TypeError);
      assert.throws(() => Atomics.compareExchange(holder, key, before, object), TypeError);
      assert.strictEqual(holder[key], before);
    }
    for (const holder of [{ length: 0 }, Thread.restrict({ length: 0 }), globalOf({ length: 0 })]) {
      assert.deepStrictEqual([Atomics.exchange(holder, "length", object), holder.length === object], [0, true]);
    }
  },

  "one compareExchange() of process.env.TZ wins"() {
    rounds = 100;
    function raceOn(env) {
      const seen = [];
      const exchange = zone => () => seen.push(Atomics.compareExchange(env, "TZ", "UTC", zone));
      env.TZ = "UTC";
      race(exchange("Asia/Tokyo"), exchange("Pacific/Marquesas"), () => {
        assert.deepStrictEqual(seen.splice(0).sort(), [env.TZ, "UTC"]);
        assert.strictEqual(new Date(0).getTimezoneOffset(), env.TZ === "Asia/Tokyo" ? -540 : 570);
        env.TZ = "UTC";
      });
    }
    // On Windows it is a Proxy until it is shared.
    if (process.platform !== "win32") raceOn(process.env);
    const { Worker, SHARE_ENV } = require("node:worker_threads");
    new Worker("", { eval: true, env: SHARE_ENV });
    raceOn(process.env);
  },

  "Atomics leave a context as an assignment does"() {
    for (const start of ["", "this.n = 0", "var n = 0"]) {
      const [atomic, assigned] = ["Atomics.add(this, 'n', 5)", "this.n += 5"].map(change => {
        const sandbox = vm.createContext({ n: 0 });
        vm.runInContext(start + ";" + change, sandbox);
        delete sandbox.n;
        return vm.runInContext("this.n", sandbox);
      });
      assert.strictEqual(atomic, assigned);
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

  "a context and its object agree on its first read-only var"() {
    // Each round needs a new realm.
    rounds = Math.ceil(rounds / 20);
    for (const wrap of [undefined, object => new Proxy(object, {})]) {
      for (const other of [{ value: 2 }, { value: 2, writable: false }]) {
        const contexts = Array.from({ length: rounds }, () => contextWithVar(wrap));
        const didDefine = [];
        race(
          round => (didDefine[0] = contexts[round].define("x", { value: 1, writable: false })),
          round => (didDefine[1] = contexts[round].define("x", other)),
          round => {
            const value = "writable" in other && didDefine[1] ? 2 : 1;
            const { object, read } = contexts[round];
            assert.deepStrictEqual([object.x, read(), didDefine[0]], [value, value, value === 1]);
          },
        );
      }
    }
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

  "a definition without a value keeps a variable of a shared environment"() {
    const { Worker, SHARE_ENV } = require("node:worker_threads");
    new Worker("", { eval: true, env: SHARE_ENV });
    const { env } = process;
    const uses = [
      () => assert.strictEqual(env.DEFINED, "old"),
      () => assert(Object.getOwnPropertyNames(env).includes("DEFINED")),
      () => {},
    ];
    env.DEFINED = "old";
    race(
      () => Object.defineProperty(env, "DEFINED", { enumerable: true }),
      round => (uses[round % uses.length](), (env.DEFINED = "new")),
      () => {
        assert.strictEqual(env.DEFINED, "new");
        delete env.DEFINED;
        env.DEFINED = "old";
      },
    );
  },
};

Promise.resolve(cases[process.argv[2]]()).then(() => console.log("done"));
