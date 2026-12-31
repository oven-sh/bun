import { Database, constants } from "bun:sqlite";
import assert from "node:assert";
import { existsSync, writeSync } from "node:fs";

const THREADS = 4;
const same = assert.deepStrictEqual;
const elsewhere = fn => new Thread(fn).join();
const refused = (fn, message) => assert.throws(fn, { name: "ConcurrentAccessError", message });
const timesOut = fn => refused(fn, /^Timed out/);
const numbers = db => db.query("select n from t order by n").values().flat();

function barrier(count) {
  const state = { arrived: 0 };
  return () => {
    const goal = (Math.floor(Atomics.add(state, "arrived", 1) / count) + 1) * count;
    Atomics.notify(state, "arrived");
    for (let seen; (seen = Atomics.load(state, "arrived")) < goal;) Atomics.wait(state, "arrived", seen);
  };
}

// The main thread is number 0.
function race(steps, fn) {
  const meet = barrier(THREADS);
  function work(id) {
    meet();
    try {
      for (let step = 0; step < steps; step++) fn(id, step);
    } catch (error) {
      // The others may be waiting for this one.
      console.error(error);
      process.exit(1);
    }
  }
  const threads = Array.from({ length: THREADS - 1 }, (_, i) => new Thread(work, i + 1));
  work(0);
  for (const thread of threads) thread.join();
}

function open(timeout = 600_000, file = ":memory:") {
  const db = new Database(file);
  db.run(`pragma busy_timeout = ${timeout}; pragma synchronous = off`);
  db.run("create table if not exists t (id integer primary key, n)");
  return db;
}

// A wait would take the whole limit on every try, and a busy machine only on some.
function doesNotWait(measure) {
  using db = open(200);
  for (let tries = 1, time; (time = measure(db)) >= 180; tries++) assert(tries < 10, `waited ${time} ms`);
}

// One thread has the connection, in `keep`, and the others wait for it in `use`.
function exitWhileKept(keep, use, users = 32) {
  const state = { waiting: 0, never: 0 };
  const meet = barrier(2);
  new Thread(keep, () => {
    meet();
    Atomics.wait(state, "never", 0);
  });
  meet();
  function wait() {
    try {
      Atomics.add(state, "waiting", 1);
      Atomics.notify(state, "waiting");
      use();
      writeSync(2, "got the connection\n");
    } catch (error) {
      writeSync(2, `${error}\n`);
    }
  }
  // The more threads there are, the longer it takes to terminate the last.
  for (let i = users; i < 32; i++) new Thread(() => Atomics.wait(state, "never", 0));
  for (let i = 0; i < users; i++) new Thread(wait);
  new Thread(() => {
    for (let seen; (seen = Atomics.load(state, "waiting")) < users;) Atomics.wait(state, "waiting", seen);
    console.log("ok");
    process.exit(0);
  });
  if (users > 1) wait();
  Atomics.wait(state, "never", 0);
}

const cases = {
  "each call has its own values, result and error"() {
    using db = open();
    db.function("caller", () => Thread.current.id);
    const echo = db.prepare("select $a as a, $b as b, caller() as id");
    const insert = db.prepare("insert into t values (?, ?)");
    race(25, (id, step) => {
      const n = id * 1000 + step + 1;
      const values = {
        $a: n,
        get $b() {
          return db.query("select ? as n").get(-n).n;
        },
      };
      same(echo.get(values), { a: n, b: -n, id: Thread.current.id });
      same(insert.run(n, n), { changes: 1, lastInsertRowid: n });
      assert.throws(() => db.run("select c" + n), { message: "no such column: c" + n });
      same(db.query("select last_insert_rowid()").values(), [[n]]);
    });
    same(numbers(db).length, THREADS * 25);
  },

  "no statement gets into the transaction of another thread"() {
    using db = open();
    db.run("insert into t values (1, 0)");
    function add() {
      const [n] = numbers(db);
      db.run("update t set n = -1");
      db.run("update t set n = ?", [n + 1]);
    }
    const ways = [
      db.transaction(add),
      db.transaction(db.transaction(add)).immediate,
      () => (db.run("begin"), add(), db.run("commit")),
      () => (db.run("savepoint s"), add(), db.run("release s")),
      () => (db.run("begin"), add(), db.run("rollback; update t set n = n + 1")),
    ];
    race(30, (id, step) => {
      ways[(id + step) % ways.length]();
      same(db.inTransaction, false);
      assert(numbers(db)[0] > step);
    });
    same(numbers(db), [THREADS * 30]);
  },

  "an iterator keeps the connection"() {
    using db = open();
    db.run("insert into t (n) values (0), (0), (0), (0)");
    const select = db.prepare("select n, ? as id from t");
    race(20, id => {
      const rows = [...select.iterate(id)];
      same(rows, Array(4).fill({ n: rows[0].n, id }));
      for (const _ of db.query("update t set n = n + 1 returning n")) break;
    });
    elsewhere(() => void select.iterate(0).next());
    same(numbers(db), Array(4).fill(THREADS * 20));
  },

  "each thread has its own cached statements"() {
    using db = open();
    const ofMain = db.query("select ? as n");
    elsewhere(() => {
      same(db.query("select ? as n").safeIntegers(true).get(1), { n: 1n });
      same(db.query("select ? as n").get(), { n: 1n });
      db.clearQueryCache();
    });
    same(ofMain.get(2), { n: 2 });
    const ofThread = elsewhere(() => db.query("select 3 as n"));
    same(ofThread.get(), { n: 3 });
    elsewhere(() => db.close());
    same([ofMain.isFinalized, ofThread.isFinalized], [true, true]);
    assert.throws(() => db.query("select ? as n"), { message: "Cannot use a closed database" });
  },

  "what another thread has left behind is refused"() {
    using db = open();
    const statement = db.prepare("select ? as n", [1]);
    elsewhere(() => same([statement.get(), statement.get(2), statement.get()], [{ n: 1 }, { n: 2 }, { n: 2 }]));
    refused(() => statement.get(), /another thread has bound/);
    elsewhere(() => {
      db.run("insert into t (n) values (1), (2)");
      same(db.query("select changes()").values(), [[2]]);
    });
    for (const name of ["CHANGES", '"changes"', "`changes`", "[changes]"])
      refused(() => db.query(`select ${name} ( )`).get(), /^changes\(\)/);
    // macOS uses the SQLite of the system.
    const hasOrderBy = Bun.semver.satisfies(db.query("select sqlite_version() as version").get().version, ">=3.44");
    for (const inside of ["*", "all", "distinct", ...(hasOrderBy ? ["order by 1"] : [])])
      refused(() => db.query(`select changes(${inside})`).get(), /^changes\(\)/);
    same(db.query("select 'changes()' as changes").values(), [["changes()"]]);
  },

  "a failed bind does not take over the values of another thread"() {
    using db = open();
    const statement = db.prepare("select ? as n");
    const isRefused = () => refused(() => statement.get(), /another thread has bound/);
    const withGetter = get => Object.defineProperty([], 0, { get });
    for (const [bind, message] of [
      [() => statement.native.get(5), /^Expected object or array/],
      [() => statement.native.get(withGetter(assert.fail)), /^Failed/],
      [() => statement.get(1, 2), /expected 1 values/],
      [() => statement.get(Symbol()), /^Binding expected/],
    ]) {
      statement.get("main");
      elsewhere(() => (assert.throws(bind, { message }), isRefused()));
      isRefused();
    }
    statement.get("main");
    elsewhere(() =>
      same([statement.native.get(withGetter(() => (isRefused(), 1))), statement.get()], [{ n: 1 }, { n: 1 }]),
    );
  },

  "toString() does not show the values of another thread"() {
    using db = open();
    const statement = db.prepare("select ?");
    statement.get("main");
    elsewhere(() => same([statement.toString(), statement.toJSON().sql], ["select ?", "select ?"]));
    same(statement.toString(), "select 'main'");
    statement.finalize();
    elsewhere(() => same(statement.toString(), ""));
  },

  async "a transaction that waits for a waiter does not hang"() {
    using db = open(20);
    const write = () => timesOut(() => db.run("insert into t (n) values (-1)"));
    db.run("begin; insert into t (n) values (1)");
    elsewhere(write);
    await new Thread(write).asyncJoin();
    const transaction = db.transaction(assert.fail);
    elsewhere(() => timesOut(transaction));
    elsewhere(() => timesOut(() => db.close()));
    db.run("commit");

    const [lock, meet] = [new Lock(), barrier(2)];
    db.transaction(() => {
      const thread = new Thread(() => lock.hold(() => (meet(), write())));
      meet();
      lock.hold(() => db.run("insert into t (n) values (2)"));
      thread.join();
    })();
    elsewhere(db.transaction(() => elsewhere(write)));
    for (const _ of db.query("select 1")) elsewhere(write);
    elsewhere(() => same(numbers(db), [1, 2]));

    using other = open(20);
    const cross = (first, second) => first.transaction(() => (meet(), timesOut(() => numbers(second)), meet()));
    for (const thread of [cross(db, other), cross(other, db)].map(fn => new Thread(fn))) thread.join();
  },

  "a callback that waits for a waiter does not hang"() {
    const [ofFunction, ofGetter] = [open(0), open(0)];
    ofFunction.function("wait", () => elsewhere(() => timesOut(() => numbers(ofFunction))));
    const thread = new Thread(() => ofFunction.run("select wait()"));
    ofGetter.query("select $a").get({
      get $a() {
        return elsewhere(() => timesOut(() => numbers(ofGetter)));
      },
    });
    thread.join();
  },

  async "a transaction does not go on without its thread"() {
    using db = open(undefined, "ended.db");
    const rest = () => refused(() => db.run("insert into t (n) values (2)"), /left a transaction unfinished/);
    const response = elsewhere(() => {
      db.run("begin exclusive; insert into t (n) values (1)");
      // This runs on the thread that takes the place of the ended one.
      const pull = controller => (rest(), controller.enqueue("refused"), controller.close());
      return new Response(new ReadableStream({ pull }, { highWaterMark: 0 }));
    });
    using second = open(0, "ended.db");
    second.run("insert into t (n) values (3)");
    rest();
    same(await response.text(), "refused");
    refused(() => db.run("commit"), /left a transaction unfinished/);
    refused(db.transaction(assert.fail), /left a transaction unfinished/);
    elsewhere(() =>
      ["begin", "rollback"].forEach(text => refused(() => db.run(text), /left a transaction unfinished/)),
    );
    rest();
    same([numbers(second), numbers(Database.deserialize(db.serialize()))], [[3], [3]]);
  },

  async "a transaction goes on after an await, but only on its thread"() {
    using db = open(20);
    async function write(promise) {
      const { id } = Thread.current;
      db.run("begin; insert into t (n) values (1)");
      await promise;
      const rest = () => db.run("insert into t (n) values (2); commit");
      if (Thread.current.id !== id) return (timesOut(rest), false);
      return (rest(), true);
    }
    same(await new Thread(() => write(new Thread(() => {}).asyncJoin())).asyncJoin(), true);
    same(numbers(db), [1, 2]);

    const { promise, resolve } = Promise.withResolvers();
    const written = write(promise);
    elsewhere(() => resolve());
    const didCommit = await written;
    if (!didCommit) db.run("rollback");
    same(numbers(db), didCommit ? [1, 1, 2, 2] : [1, 2]);
  },

  "a timeout does not replace the outcome of what is over"() {
    using db = open(20);
    const meet = barrier(2);
    let thread;
    const keep = elsewhere(() => db.transaction(() => (meet(), meet())));
    const take = () => ((thread = new Thread(keep)), meet());
    const release = () => (meet(), thread.join());
    function iterate(text, lastMethod) {
      const statement = db.prepare(text);
      const call = statement.native[lastMethod].bind(statement.native);
      function value(argument) {
        try {
          return call(argument);
        } finally {
          take();
        }
      }
      Object.defineProperty(statement.native, lastMethod, { value });
      try {
        return [...statement];
      } finally {
        release();
      }
    }
    same(iterate("insert into t (n) values (1)", "iterate"), []);
    same(iterate("update t set n = 2 returning n", "iterateNext"), [{ n: 2 }]);
    assert.throws(() => iterate("select json(column1) from (values ('1'), ('{'))", "iterateNext"), /malformed JSON/);
    assert.throws(
      db.transaction(() => (db.run("rollback"), take(), assert.fail("its own"))),
      /its own/,
    );
    release();
  },

  async "what becomes of the iterator of an ended thread is told"() {
    using db = open(1, "cursor.db");
    const leave = text =>
      elsewhere(() => {
        const iterator = db.prepare(text).iterate();
        iterator.next();
        // This runs on the thread that takes the place of the ended one.
        const pull = () => iterator.next();
        return { iterator, response: new Response(new ReadableStream({ pull }, { highWaterMark: 0 })) };
      });
    const { iterator, response } = leave("values (1), (2)");
    refused(() => iterator.next(), /^The iterator of a statement can only be used by the thread that created it/);
    await assert.rejects(response.text(), { name: "ConcurrentAccessError", message: /thread that began it has ended/ });
    using reader = open(1, "cursor.db");
    reader.run("begin; select * from t");
    leave("insert into t (n) values (1) returning n");
    refused(() => numbers(db), /left a transaction unfinished/);
  },

  "a statement that sets busy_timeout can run again"() {
    using db = open();
    for (const timeout of [20, 600_000, 20]) db.query("pragma busy_timeout = " + timeout).run();
    db.transaction(() => elsewhere(() => timesOut(() => numbers(db))))();
  },

  "each waiter gets the whole busy_timeout"() {
    using db = open(100);
    function wait() {
      const start = performance.now();
      timesOut(() => numbers(db));
      return performance.now() - start;
    }
    const meet = barrier(2);
    const keep = elsewhere(() => db.transaction(() => (meet(), meet())));
    // The second time, the main thread has timed out behind an earlier transaction.
    for (let i = 0; i < 2; i++) {
      const thread = new Thread(keep);
      meet();
      const times = [elsewhere(wait), elsewhere(wait), wait()];
      meet();
      thread.join();
      assert(Math.min(...times) >= 80, `waited ${times} ms`);
    }
  },

  "the call that opens an iterator does not use up busy_timeout"() {
    // A waiter looks at the connection every 250 ms, so the limit has to be well above that.
    using db = open(500);
    const meet = barrier(2);
    const thread = new Thread(() => (numbers(db), meet(), meet(), timesOut(() => numbers(db))));
    meet();
    let end;
    const iterator = db.prepare("values ($n), (2)").iterate({
      get $n() {
        meet();
        // The call has to outlast the limit, and script cannot see that the other thread has begun to wait.
        Atomics.wait({ never: 0 }, "never", 0, 550);
        end = performance.now();
        return 1;
      },
    });
    iterator.next();
    thread.join();
    const time = performance.now() - end;
    iterator.return();
    assert(time >= 450, `waited ${time} ms`);
  },

  "closing an iterator after a timeout does not wait again"() {
    doesNotWait(db => {
      const meet = barrier(2);
      const keep = elsewhere(() => db.transaction(() => (meet(), meet())));
      const statement = db.prepare("values (1), (2)");
      const iterator = statement.iterate();
      iterator.next();
      // It takes the cursor from the iterator, so that another thread can get the connection.
      statement.all();
      const thread = new Thread(keep);
      meet();
      timesOut(() => numbers(db));
      const start = performance.now();
      timesOut(() => iterator.return());
      const time = performance.now() - start;
      meet();
      thread.join();
      return time;
    });
  },

  "undoing a transaction after a timeout does not wait again"() {
    doesNotWait(db => {
      const meet = barrier(2);
      const keep = elsewhere(() => db.transaction(() => (meet(), meet())));
      let thread, start;
      const transaction = db.transaction(() => {
        db.run("rollback");
        thread = new Thread(keep);
        meet();
        try {
          numbers(db);
        } finally {
          start = performance.now();
        }
      });
      timesOut(transaction);
      const time = performance.now() - start;
      meet();
      thread.join();
      return time;
    });
  },

  "an iterator that has refused a thread keeps its rows and the connection"() {
    using db = open(20);
    const statement = db.prepare("values (1), (2), (3)");
    function start() {
      const iterator = statement.iterate();
      iterator.next();
      return iterator;
    }
    for (const method of ["next", "return"]) {
      const iterator = start();
      elsewhere(() => (refused(() => iterator[method](), /^The iterator/), timesOut(() => numbers(db))));
      same([...iterator], [{ column1: 2 }, { column1: 3 }]);
      elsewhere(() => same(numbers(db), []));
    }
    const wrapped = start();
    elsewhere(() => refused(() => wrapped.map(String).next(), /^The iterator/));
    wrapped.return();
    elsewhere(() => same(numbers(db), []));
    const [stale, current] = [start(), start()];
    elsewhere(() => refused(() => stale.return(), /^The iterator/));
    stale.return();
    same([...current], [{ column1: 2 }, { column1: 3 }]);
  },

  "columnTypes counts as a run"() {
    using db = open();
    const statement = db.prepare("select ?");
    elsewhere(() => statement.get("text"));
    refused(() => statement.columnTypes, /another thread has bound/);
    elsewhere(() => db.run("begin"));
    refused(() => db.prepare("commit").columnTypes, /left a transaction unfinished/);
  },

  "only a change of rows makes changes() a thread's own"() {
    using db = open();
    const changes = () => db.query("select changes() as n").get().n;
    same(changes(), 0);
    elsewhere(() => db.run("insert into t (n) values (1), (2)"));
    db.run("create index i on t (n)");
    refused(changes, /^changes\(\)/);
    db.run("with v as (select 3) insert into t (n) select * from v; drop index i");
    same(changes(), 1);
  },

  "VACUUM INTO does not get past the check for a shared cache"() {
    using db = open();
    const [unchecked, literal] = [db.prepare("vacuum into ?"), db.prepare("vacuum into 'a.db'")];
    elsewhere(() => {
      refused(() => unchecked.run("file:b.db?cache=shared"), /VACUUM INTO/);
      literal.run();
      db.query("vacuum into ?").run("c.db");
    });
    unchecked.run("d.db");
    same(
      ["a.db", "b.db", "c.db", "d.db"].filter(name => existsSync(name)),
      ["a.db", "c.db", "d.db"],
    );
  },

  "a query has no time limit once the hooks are removed"() {
    using db = open(1100, "long.db");
    db.run("pragma journal_mode = wal; insert into t (n) values (1)");
    using reader = open(0, "long.db");
    reader.run("begin; select * from t");
    db.onInsert = () => {};
    db.onInsert = null;
    const meet = barrier(2);
    const thread = new Thread(() => (meet(), numbers(db)));
    // Each waits for the reader until busy_timeout, and does not fail.
    db.run("select $a;" + "pragma wal_checkpoint(truncate);".repeat(5), {
      get $a() {
        return meet();
      },
    });
    same(thread.join(), [1]);
  },

  "write and end"(file, mode, ending) {
    const db = open(undefined, file);
    db.run("pragma journal_mode = " + mode);
    const add = () => db.query("insert into t (n) values (1)").run();
    race(5, () => (add(), db.transaction(add)()));
    elsewhere(() => (db.query("insert into t (n) values (1) returning n").iterate().next(), add()));
    elsewhere(() => (add(), db.run("begin; delete from t")));
    if (ending === "close") db.close();
    if (ending === "exit") (console.log("ok"), process.exit(0));
  },

  "a thread that polls lets the others in"() {
    using db = open();
    const count = db.transaction(() => numbers(db).length);
    race(2, (id, step) => {
      while (count() !== step * THREADS + id);
      db.run("insert into t (n) values (0)");
    });
  },

  "a getter runs a long query"() {
    using db = open();
    const text = "with recursive r(n) as (select 1 union all select n + 1 from r limit 20000) select max(n) from r";
    const statement = db.prepare(text);
    race(1, () => same(statement.columnTypes, ["INTEGER"]));
  },

  "close() and finalize() race with use"() {
    for (let round = 0; round < 8; round++) {
      const db = open();
      const statement = db.prepare("select ? as n");
      race(8, (id, step) => {
        if (id === round % THREADS && step === 3) round & 4 ? db.close(round & 1) : statement.finalize();
        try {
          same([db.prepare("select ? as n").get(id), ...statement.iterate(id)], [{ n: id }, { n: id }]);
        } catch (error) {
          assert.match(error.message, /^(Database has closed|Statement has finalized|Cannot use a closed database)$/);
        }
      });
    }
  },

  "statements are collected during use"() {
    using db = open();
    db.function("collect", () => void Bun.gc(true));
    race(8, (id, step) => {
      for (let i = 0; i < 5; i++) db.prepare("insert into t (n) values (?)").run(id);
      if (step === id) db.run("select collect()");
      if (step === 4 + id) db.transaction(() => Bun.gc(true))();
    });
    same(numbers(db).length, THREADS * 40);
  },

  async "a connection that threads have used is closed when it is collected"() {
    (() => {
      const db = open(undefined, "collected.db");
      db.fileControl(constants.SQLITE_FCNTL_PERSIST_WAL, 0);
      db.run("pragma journal_mode = wal");
      race(1, () => db.query("insert into t (n) values (1)").run());
      assert(existsSync("collected.db-wal"));
    })();
    while (existsSync("collected.db-wal")) {
      await new Promise(resolve => setImmediate(resolve));
      Bun.gc(true);
    }
  },

  "the process exits during use"() {
    const db = open(undefined, "exit.db");
    const add = db.transaction(() => db.prepare("insert into t (n) values (1)").run());
    const started = { count: 0 };
    race(Infinity, (id, step) => {
      add();
      if (!step) Atomics.add(started, "count", 1);
      if (id || Atomics.load(started, "count") < THREADS) return;
      console.log("ok");
      process.exit(0);
    });
  },

  "no thread sees exit undo a transaction"() {
    const db = open();
    const insert = () => db.run("insert into t (n) values (1)");
    const keep = db.transaction(stay => {
      insert();
      stay();
    });
    exitWhileKept(keep, insert);
  },

  "no thread sees exit undo a new table"() {
    const db = open();
    const keep = db.transaction(stay => {
      db.run("create table u (n)");
      stay();
    });
    exitWhileKept(keep, () => db.run("insert into u values (1)"));
  },

  "no thread sees exit close an iterator"() {
    const db = open();
    const statement = db.prepare("values (1), (2), (3)");
    let run;
    function keep(stay) {
      statement.iterate().next();
      run = statement.native.runCount;
      stay();
    }
    // The iterator itself would refuse the thread without a wait.
    exitWhileKept(keep, () => statement.native.iterateNext(run), 1);
  },

  "what stays with one thread"() {
    const restricted = Thread.restrict(open());
    elsewhere(() => assert.throws(() => restricted.run("select 1"), ConcurrentAccessError));
    elsewhere(() => {
      using own = open();
      elsewhere(() => refused(() => numbers(own), /belongs to another thread/));
    });

    const uri = "file:cache?mode=memory&cache=shared";
    const flags = constants.SQLITE_OPEN_READWRITE | constants.SQLITE_OPEN_CREATE | constants.SQLITE_OPEN_URI;
    using cached = new Database(uri, flags);
    elsewhere(() => refused(() => cached.run("select 1"), /belongs to another thread/));
    using db = new Database(":memory:", flags);
    db.run("attach ':memory:' as a");
    elsewhere(() => {
      db.run("attach ? as b", [":memory:"]);
      assert.throws(() => db.run("attach ? as c", [uri]), /shared cache cannot be used on a Thread/);
    });
    db.run("attach ? as c", [uri]);
    elsewhere(() => refused(() => db.run("select 1"), /may have attached a shared cache/));
    db.run("select 1");
  },
};

await cases[process.argv[2]](...process.argv.slice(3));
console.log("ok");
