import { CString, JSCallback, dlopen, ptr, read, toArrayBuffer } from "bun:ffi";
import { Database, constants } from "bun:sqlite";
import assert from "node:assert";
import fs from "node:fs";
import { release } from "node:os";
import { DatabaseSync, backup } from "node:sqlite";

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

async function queryTogether(open) {
  const path = createDatabase();
  const query = () => open(path).prepare(countTo(1e5, ", t")).get().count;
  assert.deepStrictEqual(await together(...Array(10).fill(query)), Array(10).fill(1e5));
}

const refusal = {
  message: "SQLite's shared cache cannot be used on a Thread. Use a database file in WAL mode instead.",
};

async function isRefused(open) {
  const path = createDatabase();
  const refuse = () => together(...Array(10).fill(() => assert.throws(() => open(path), refusal)));
  await refuse();
  const onMainThread = open(path);
  await refuse();
  assert.strictEqual(onMainThread.prepare("select n from t").get().n, 0);
}

// On macOS its busy handler cannot park.
function openAndAttach(path) {
  const database = new Database(path);
  database.exec("attach ':memory:' as other");
  return database;
}

function attachShared(database, path) {
  database.prepare("attach ? as other").run(`file:${path}?cache=shared`);
  return database;
}

const library = () =>
  dlopen(process.env.LIBRARY, {
    address_of_errno: { returns: "ptr" },
    set_errno: { args: ["ptr"] },
    arrive_and_wait: { args: ["ptr", "ptr"] },
    wait_until: { args: ["ptr", "i32"] },
    call_back: { args: ["cstring", "i32", "function"], returns: "i32" },
    call_back_from_large_frame: { args: ["function"], returns: "i32" },
    use_stack: { args: ["i32"], returns: "i32" },
  }).symbols;

const callback = run => new JSCallback(run, { args: ["ptr"], returns: "i32" });

const cases = {
  async "fs: short calls on local files keep the carrier"() {
    const isExpected = process.platform === "linux" && process.env.BUN_JSC_jsThreadCarriers === "1";
    const path = `${isExpected ? "/dev/shm/" : ""}${crypto.randomUUID()}`;
    const [fd, bytes, state] = [fs.openSync(path, "w+"), Buffer.alloc(4), { turns: 0, isDone: false }];
    const calls = [
      () => assert.strictEqual(fs.writeSync(fd, "text", 0), 4),
      () => assert.strictEqual(fs.readSync(fd, bytes, 0, 4, 0) && String(bytes), "text"),
    ];
    // For RESOLVE_CACHED.
    if (release().localeCompare("5.12", "en", { numeric: true }) >= 0)
      calls.push(() => assert.strictEqual(fs.readFileSync(path, "utf8"), "text"));
    if (isExpected) {
      assert.ok(Bun.spawnSync(["mkfifo", "fifo"]).success);
      const pipe = fs.openSync("fifo", "r+");
      calls.push(() => Bun.write(Bun.file(fd), Buffer.alloc(5000)));
      calls.push(() => Bun.write(Bun.file(pipe), "text"));
    }
    const keepsCarrier = call => {
      const { turns } = state;
      for (let i = 0; i < 20; i++) call();
      return state.turns === turns || !isExpected;
    };
    const turn = async () => {
      for (; !state.isDone; state.turns++) await new Promise(setImmediate);
    };
    const use = () => {
      // It can be preempted.
      for (const call of calls) assert.ok(Array(20).fill(call).some(keepsCarrier));
      assert.throws(() => fs.readFileSync(`${path}.no`), { code: "ENOENT" });
      assert.throws(() => fs.readFileSync("."), { code: "EISDIR" });
      state.isDone = true;
    };
    await together(turn, use).finally(() => (fs.closeSync(fd), fs.unlinkSync(path)));
  },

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
    // If this fails, the queries would outlive the test and keep the machine busy.
    setTimeout(() => process.kill(process.pid, "SIGKILL"), 300_000).unref();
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

  "SQLite: long queries with an attached database": () => queryTogether(openAndAttach),
  "SQLite: a shared cache from a flag": () => isRefused(openWith(SQLITE_OPEN_SHAREDCACHE)),
  "SQLite: a shared cache from a URI": () => isRefused(path => new DatabaseSync(`file:${path}?cache=shared`)),
  "SQLite: a shared cache from an escaped URI": () =>
    isRefused(path => new DatabaseSync(`file:${path}?%63ache=shared`)),
  "SQLite: a shared cache that a script attaches": () =>
    isRefused(path => {
      const database = new DatabaseSync(":memory:");
      database.exec(`select 1;/**/AtTaCh'file:${path}?cache=' || 'shared' as other`);
      return database;
    }),
  "SQLite: a shared cache that a statement of node:sqlite attaches": () =>
    isRefused(path => attachShared(new DatabaseSync(":memory:"), path)),
  "SQLite: a shared cache that a statement of bun:sqlite attaches": () =>
    isRefused(path => attachShared(openWith(constants.SQLITE_OPEN_URI)(":memory:"), path)),

  "SQLite: a shared cache in memory": () =>
    together(async () => {
      const [uri, database] = ["file::memory:?cache=shared", new DatabaseSync(createDatabase())];
      assert.throws(() => new DatabaseSync(uri), { ...refusal, code: "ERR_SQLITE_ERROR" });
      assert.throws(() => openWith(constants.SQLITE_OPEN_URI)(uri), { ...refusal, name: "SQLiteError" });
      await assert.rejects(backup(database, uri), refusal);
      for (const sql of ["attach ? as other", "vacuum into ?", "vacuum main into ?"])
        assert.throws(() => database.prepare(sql).run(uri), refusal);
      assert.throws(() => database.createTagStore().run`attach ${uri} as other`, refusal);
      assert.strictEqual(database.prepare("select n from t").get().n, 0);
    }),
  "SQLite: each way to name the file of ATTACH": () =>
    together(() => {
      const spellings = uri => [
        `'${uri}'`,
        `"${uri}"`,
        `[${uri}]`,
        "`" + uri + "`",
        `(("${uri}"))`,
        `database'${uri}'`,
        "uri()",
        "Current_Date",
        "current_time",
        "current_timestamp",
        `"uri" ()`,
        `x'${Buffer.from(uri).toString("hex")}'`,
        `cast('${uri}' as text)`,
        `(select '${uri}' as [;)])`,
        `/* as ; */ 'f' || '${uri.slice(1)}' -- as '\n`,
        `case when 'x'' as' then 0 else '${uri}' end`,
      ];
      for (const open of [openWith(constants.SQLITE_OPEN_URI), path => new DatabaseSync(path)]) {
        for (const uri of ["file::memory:?cache=shared", "file::memory:?cache=private"]) {
          const database = open(":memory:");
          for (const name of ["uri", "current_date", "current_time", "current_timestamp"])
            database.function(name, () => uri);
          const attach = run => {
            if (uri.endsWith("shared")) assert.throws(run, refusal);
            else (run(), database.exec("detach other"));
          };
          for (const file of spellings(uri)) {
            attach(() => database.exec(`select ';';;\uFEFFattach ${file} as other; select * from other.sqlite_master`));
            attach(() => database.prepare(`; attach ${file} as other`).run());
          }
          attach(() => database.prepare("attach ?1as other").run(uri));
          for (const name of ["$a", ":as", "$a::b(;')"])
            attach(() => database.prepare(`attach ${name} as other`).run({ [name]: uri }));
          assert.throws(() => database.exec(`attach 'f') || ('${uri.slice(1)}' as other`), /syntax error/);
        }
      }
    }),
  async "SQLite: a blob does not get a shared cache past a UTF-16 database"() {
    const uri = "file:wide?mode=memory&cache=shared";
    using shared = new DatabaseSync(uri);
    shared.exec("pragma encoding = 'UTF-16le'; create table t (n)");
    await together(() => {
      const database = openWith(constants.SQLITE_OPEN_URI)(":memory:");
      const attach = database.prepare("attach ? as other", [Buffer.from(uri, "utf16le")]);
      database.exec("pragma encoding = 'UTF-16le'");
      assert.throws(() => (attach.run(), database.exec("select * from other.t")), /no such table|on a Thread/);
    });
  },
  async "SQLite: ATTACH looks the same on a Thread"() {
    async function observe() {
      const [database, seen] = [new DatabaseSync(":memory:"), []];
      database.exec("create table t (x); insert into t values ('; attach ? as a')");
      seen.push(database.prepare("select x from t").get().x);
      database.function("file", () => (seen.push("called"), ":memory:"));
      database.setAuthorizer((...args) => (seen.push(args), 0));
      database.exec("attach ':memory:' as a; attach file() as b");
      const statement = database.prepare("attach ? as c");
      statement.run(":memory:");
      assert.throws(() => new Database().prepare("attach ? as a oops"), { byteOffset: 14 });
      await using sql = new Bun.SQL("sqlite://:memory:");
      await sql.unsafe("attach ':memory' || ':' as d; create table d.t (x); insert into d.t values (1)");
      return [
        seen,
        statement.sourceSQL,
        statement.expandedSQL,
        (await sql`select x from d.t`)[0].x,
        String(new Database().prepare("attach ? as e")),
      ];
    }
    assert.deepStrictEqual(await together(observe), [await observe()]);
  },
  "SQLite: what only looks like a shared cache": () =>
    together(() => {
      for (const query of [
        "cache=shared&cache=private",
        "x=cache=shared",
        "xcache=shared",
        "x#&cache=shared",
        "cache%3Dshared",
      ])
        new DatabaseSync(`file::memory:?${query}`).close();
      openWith(SQLITE_OPEN_SHAREDCACHE | constants.SQLITE_OPEN_PRIVATECACHE)(createDatabase()).close();
    }),

  async "SQLite: a busy handler that cannot give way waits for a Thread that computes"() {
    const spin = () => {
      for (const end = Date.now() + 50; Date.now() < end;);
    };
    const query = database => database.prepare(countTo(2e5)).get();
    for (const compute of [spin, query]) {
      for (const open of waysToOpen) {
        const [path, state] = [createDatabase(), { hasBegun: 0 }];
        const hold = () => {
          const database = open(path);
          database.exec("pragma busy_timeout = 20000; pragma synchronous = off; begin immediate");
          Atomics.store(state, "hasBegun", 1);
          Atomics.notify(state, "hasBegun");
          compute(database);
          database.exec("commit");
        };
        const wait = () => {
          Atomics.wait(state, "hasBegun", 0);
          openAndAttach(path).exec("pragma busy_timeout = 4000; begin immediate; commit");
        };
        await together(hold, wait);
      }
    }
  },

  async "SQLite: the first database is attached during the query of another Thread"() {
    const [path, state] = [createDatabase(), { hasBegun: 0 }];
    const hold = () => {
      const database = new Database(path);
      database.exec("pragma busy_timeout = 20000; pragma synchronous = off; begin immediate");
      Atomics.store(state, "hasBegun", 1);
      Atomics.notify(state, "hasBegun");
      database.exec(`${countTo(2e5)}; commit`);
    };
    const wait = () => {
      Atomics.wait(state, "hasBegun", 0);
      openAndAttach(path).exec("pragma busy_timeout = 20000; begin immediate; commit");
    };
    await together(hold, wait);
  },

  async "FFI: a call waits for another Thread"() {
    const [{ wait_until }, turn] = [library(), new Int32Array(1)];
    const passOn = i => {
      for (let round = 0; round < 5; round++) {
        wait_until(turn, round * 20 + i);
        if (i === round) Bun.gc(true);
        Atomics.add(turn, 0, 1);
      }
    };
    await together(...Array(20).fill(passOn));
  },

  async "FFI: each Thread calls from one native thread of its own"() {
    const { address_of_errno, set_errno } = library();
    const haveCalled = barrier(20);
    const identify = i => {
      const first = address_of_errno();
      set_errno(Int32Array.of(1000 + i));
      assert.strictEqual(read.i32(first), 1000 + i);
      haveCalled();
      assert.strictEqual(address_of_errno(), first);
      return first;
    };
    assert.strictEqual(new Set(await together(...Array(20).fill(identify))).size, 20);
  },

  async "FFI: errno outlasts a wait"() {
    const { address_of_errno, set_errno } = library();
    const wait = i => {
      const address = address_of_errno();
      for (let round = 0; round < 20; round++) {
        set_errno(Int32Array.of(1000 + i));
        Atomics.wait({ value: 0 }, "value", 0, 0.3);
        assert.strictEqual(read.i32(address), 1000 + i);
      }
    };
    await together(wait, wait);
  },

  async "FFI: a Thread keeps its native thread when more Threads start"() {
    const { address_of_errno } = library();
    const [hasCalled, haveStarted, isDone] = [barrier(2), barrier(21), barrier(21)];
    const caller = new Thread(() => [address_of_errno(), hasCalled(), haveStarted(), address_of_errno(), isDone()]);
    hasCalled();
    await together(...Array(20).fill(() => (haveStarted(), isDone())));
    assert.strictEqual(caller.join()[3], caller.join()[0]);
  },

  async "FFI: a callback runs on the calling Thread, and can block, call and throw"() {
    const { call_back, address_of_errno } = library();
    const call = i => {
      const [self, nativeThread] = [Thread.current, address_of_errno()];
      const check = callback(() => {
        Bun.sleepSync(1);
        assert.ok(Thread.current === self && address_of_errno() === nativeThread);
        return i;
      });
      assert.strictEqual(call_back("", 4, check.ptr), 4 * i);
      const fail = callback(() => assert.fail(`thread ${i}`));
      assert.throws(() => call_back("", 500, fail.ptr), { message: `thread ${i}` });
    };
    await together(...Array(20).fill(call));
  },

  async "FFI: a string argument outlasts the calls of other Threads"() {
    const { call_back } = library();
    const call = i => {
      const check = callback(key => {
        Bun.sleepSync(1 + (i % 3));
        assert.strictEqual(String(new CString(key)), `thread ${i}`);
        return 0;
      });
      for (let round = 0; round < 10; round++) call_back(`thread ${i}`, 1, check.ptr);
    };
    await together(...Array(20).fill(call));
  },

  async "FFI: a task wakes a Thread that has made a call"() {
    const { call_back, address_of_errno } = library();
    const [isReady, state] = [barrier(2), { wasCalled: 0 }];
    const thread = new Thread(() => {
      address_of_errno();
      const wake = () => void Atomics.notify(state, "wasCalled");
      state.callback = new JSCallback(wake, { args: ["ptr"], threadsafe: true });
      const { value } = Atomics.waitAsync(state, "wasCalled", 0);
      isReady();
      return value;
    });
    isReady();
    await Bun.sleep(20);
    call_back("", 1, state.callback.ptr);
    assert.strictEqual(await thread.asyncJoin(), "ok");
  },

  async "FFI: a threadsafe callback reaches a Thread that its joiner has started"() {
    const { call_back } = library();
    const state = { wasCalled: 0, callback: null };
    function wait() {
      const { value } = Atomics.waitAsync(state, "wasCalled", 0);
      const wake = () => void Atomics.notify(state, "wasCalled");
      Atomics.store(state, "callback", new JSCallback(wake, { args: ["ptr"], threadsafe: true }));
      return value;
    }
    const thread = new Thread(() => new Thread(wait).join());
    while (!Atomics.load(state, "callback")) await Bun.sleep(1);
    call_back("", 1, state.callback.ptr);
    assert.strictEqual(await thread.asyncJoin(), "ok");
  },

  async "FFI: a threadsafe callback uses the objects of its Thread, which has ended"() {
    const { call_back } = library();
    const [hasStarted, wasCalled] = [barrier(2), barrier(2)];
    const { ptr } = new Thread(() => {
      const own = new EventTarget();
      return new JSCallback(() => (own.dispatchEvent(new Event("x")), wasCalled()), { threadsafe: true });
    }).join();
    const next = new Thread(() => (hasStarted(), wasCalled()));
    hasStarted();
    call_back("", 1, ptr);
    await next.asyncJoin();
  },

  async "FFI: a call that is given the memory of WebAssembly is made from the same native thread"() {
    const { address_of_errno, set_errno, call_back } = library();
    const haveCalled = barrier(20);
    const call = i => {
      const [self, errno] = [Thread.current, address_of_errno()];
      const words = new Int32Array(new WebAssembly.Memory({ initial: 1 }).buffer);
      words[0] = 1000 + i;
      set_errno(words);
      assert.strictEqual(read.i32(errno), 1000 + i);
      const check = callback(() => (Bun.sleepSync(1), +(Thread.current === self && address_of_errno() === errno)));
      assert.strictEqual(call_back(words, 3, check.ptr), 3);
      haveCalled();
    };
    await together(...Array(20).fill(call));
  },

  async "FFI: a call that is given memory of WebAssembly that stays in place waits for another Thread"() {
    const { arrive_and_wait } = library();
    for (const bufferOf of [memory => memory.buffer, memory => memory.toResizableBuffer()]) {
      const meet = barrier(2);
      let words;
      function growDuringCall() {
        const memory = new WebAssembly.Memory({ initial: 1, maximum: 3 });
        const address = ptr(memory.buffer);
        memory.grow(1);
        // Not in every build.
        if (ptr(memory.buffer) !== address) return meet();
        words = new Int32Array(bufferOf(memory));
        for (meet(); !Atomics.load(words, 0);) Bun.sleepSync(1);
        (memory.toFixedLengthBuffer(), memory.grow(1));
        return address;
      }
      await together(
        () => (meet(), words && arrive_and_wait(words, null)),
        async () => {
          const address = growDuringCall();
          (await Bun.sleep(1), Bun.gc(true));
          if (address) Atomics.store(new Int32Array(toArrayBuffer(address, 0, 8)), 1, 1);
        },
      );
    }
  },

  async "FFI: a call has megabytes of stack"() {
    const { use_stack } = library();
    assert.deepStrictEqual(await together(...Array(20).fill(() => use_stack(3000))), Array(20).fill(3000));
  },

  async "FFI: a recursion through callbacks ends in a RangeError"() {
    const { call_back_from_large_frame } = library();
    const recurse = () => call_back_from_large_frame(again.ptr) + 1;
    const [again, once] = [callback(recurse), callback(() => 7)];
    const overflow = () => (assert.throws(recurse, RangeError), call_back_from_large_frame(once.ptr));
    assert.deepStrictEqual(await together(...Array(10).fill(overflow)), Array(10).fill(7));
  },
};

await cases[process.argv[2]]();
console.log("ok");
process.exit();
