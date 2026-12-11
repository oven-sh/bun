import { CString, JSCallback, dlopen, read } from "bun:ffi";
import { Database, constants } from "bun:sqlite";
import assert from "node:assert";
import { DatabaseSync } from "node:sqlite";

function barrier(count) {
  const gate = { left: count };
  return () => {
    if (Atomics.sub(gate, "left", 1) === 1) Atomics.notify(gate, "left");
    for (let left; (left = Atomics.load(gate, "left"));) Atomics.wait(gate, "left", left);
  };
}

// Runs them on Threads that have all started before any goes on.
function together(...functions) {
  const meet = barrier(functions.length);
  return Promise.all(functions.map((run, i) => new Thread(() => (meet(), run(i))).asyncJoin()));
}

const { SQLITE_OPEN_READWRITE, SQLITE_OPEN_CREATE, SQLITE_OPEN_FULLMUTEX, SQLITE_OPEN_SHAREDCACHE } = constants;
const openWith = flags => path => new Database(path, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | flags);
const waysToOpen = [openWith(0), openWith(SQLITE_OPEN_FULLMUTEX), path => new DatabaseSync(path)];
const countTo = (limit, join = "") =>
  `with recursive c(x) as (select 1 union all select x + 1 from c where x < ${limit}) select count(*) as count from c ${join}`;

function createDatabase() {
  const path = `${crypto.randomUUID()}.db`;
  using database = new Database(path);
  database.exec("create table t (n); insert into t values (0)");
  return path;
}

const libc = () =>
  dlopen(process.env.LIBC, {
    sem_init: { args: ["ptr", "i32", "u32"], returns: "i32" },
    sem_wait: { args: ["ptr"], returns: "i32" },
    sem_post: { args: ["ptr"], returns: "i32" },
    pthread_self: { returns: "u64" },
    close: { args: ["i32"], returns: "i32" },
    __errno_location: { returns: "ptr" },
    qsort: { args: ["ptr", "usize", "usize", "function"] },
    bsearch: { args: ["cstring", "ptr", "usize", "usize", "function"], returns: "ptr" },
  }).symbols;

const comparator = compare => new JSCallback(compare, { args: ["ptr", "ptr"], returns: "i32" });

const cases = {
  async "SQLite: the busy handler waits for the transaction of another Thread"() {
    for (const open of waysToOpen) {
      const path = createDatabase();
      const add = () => {
        const database = open(path);
        database.exec("pragma busy_timeout = 20000; pragma synchronous = off");
        // Another Thread collects these while this one waits.
        for (let i = 0; i < 20; i++) database.prepare("select * from t");
        database.exec("begin immediate; update t set n = n + 1");
        Bun.sleepSync(2);
        Bun.gc(true);
        database.exec("commit");
      };
      await together(...Array(10).fill(add));
      assert.strictEqual(open(path).prepare("select n from t").get().n, 10);
    }
  },

  async "SQLite: the other Threads run during a query"() {
    const haveStarted = barrier(waysToOpen.length + 10);
    for (const open of waysToOpen) {
      new Thread(() => {
        const endless = open(":memory:").prepare(countTo(1e18));
        haveStarted();
        endless.get();
      });
    }
    const nap = async () => {
      haveStarted();
      for (let i = 0; i < 5; i++) await Bun.sleep(1);
    };
    await together(...Array(10).fill(nap));
  },

  async "SQLite: long queries on a shared cache"() {
    const path = createDatabase();
    const query = () => openWith(SQLITE_OPEN_SHAREDCACHE)(path).prepare(countTo(1e5, ", t")).get().count;
    assert.deepStrictEqual(await together(...Array(10).fill(query)), Array(10).fill(1e5));
  },

  async "FFI: a call waits for another Thread"() {
    const { sem_init, sem_wait, sem_post } = libc();
    const semaphores = Array.from({ length: 20 }, () => new BigUint64Array(4));
    semaphores.forEach((each, i) => sem_init(each, 0, +!i));
    const passOn = i => {
      for (let round = 0; round < 5; round++) {
        while (sem_wait(semaphores[i]));
        if (i === round) Bun.gc(true);
        sem_post(semaphores[(i + 1) % 20]);
      }
    };
    await together(...Array(20).fill(passOn));
  },

  async "FFI: each Thread calls from one native thread of its own"() {
    const { pthread_self, close, __errno_location } = libc();
    const haveCalled = barrier(20);
    const identify = () => {
      const first = pthread_self();
      close(-1);
      assert.strictEqual(read.i32(__errno_location()), 9);
      haveCalled();
      assert.strictEqual(pthread_self(), first);
      return first;
    };
    assert.strictEqual(new Set(await together(...Array(20).fill(identify))).size, 20);
  },

  async "FFI: a Thread keeps its native thread when more Threads start"() {
    const { pthread_self } = libc();
    const [hasCalled, haveStarted, isDone] = [barrier(2), barrier(21), barrier(21)];
    const caller = new Thread(() => [pthread_self(), hasCalled(), haveStarted(), pthread_self(), isDone()]);
    hasCalled();
    await together(...Array(20).fill(() => (haveStarted(), isDone())));
    assert.strictEqual(caller.join()[3], caller.join()[0]);
  },

  async "FFI: a callback runs on the calling Thread, and can block, call and throw"() {
    const { qsort, pthread_self } = libc();
    const sort = i => {
      const [self, nativeThread, numbers] = [Thread.current, pthread_self(), new Int32Array([3, 1, 4, 2])];
      const compare = comparator((a, b) => {
        Bun.sleepSync(1);
        assert.ok(Thread.current === self && pthread_self() === nativeThread);
        return read.i32(a) - read.i32(b);
      });
      qsort(numbers, 4, 4, compare.ptr);
      assert.deepStrictEqual([...numbers], [1, 2, 3, 4]);
      const fail = comparator(() => assert.fail(`thread ${i}`));
      assert.throws(() => qsort(new Int32Array(200), 200, 4, fail.ptr), { message: `thread ${i}` });
    };
    await together(...Array(20).fill(sort));
  },

  async "FFI: a string argument outlasts the calls of other Threads"() {
    const { bsearch } = libc();
    const search = i => {
      const check = comparator(key => {
        Bun.sleepSync(1 + (i % 3));
        assert.strictEqual(String(new CString(key)), `thread ${i}`);
        return 0;
      });
      for (let round = 0; round < 10; round++) bsearch(`thread ${i}`, new Uint8Array(1), 1, 1, check.ptr);
    };
    await together(...Array(20).fill(search));
  },
};

await cases[process.argv[2]]();
console.log("ok");
process.exit();
