import { SQL } from "bun";
const url = process.env.PG_URL;
const T = fn => new Thread(async () => await fn()).asyncJoin();
const show = e => `${e?.name}:${e?.code ?? ""}:${e?.errno ?? ""}:${e?.message}`;
const tbl = "t" + crypto.randomUUID().slice(0, 8);
const admin = new SQL(url, { max: 1 });
const cases = {
  async params() {
    const sql = new SQL(url, { max: 1 });
    const mk = {
      url: () => new URL("http://a/b"), usp: () => new URLSearchParams("a=1"), headers: () => new Headers({ a: "1" }),
      cookie: () => new Bun.Cookie("a", "b"), cookiemap: () => new Bun.CookieMap("a=b"), form: () => { const f = new FormData(); f.set("a", "1"); return f; },
      mark: () => performance.mark("x"), restricted: () => Thread.restrict({ a: 1 }), blob: () => new Blob(["x"]),
      domex: () => new DOMException("x"), hist: () => require("perf_hooks").createHistogram(), addr: () => new (require("net").SocketAddress)(),
      stat: () => require("fs").statSync("/"), tl: () => { const l = new ThreadLocal(); l.value = "mine"; return { toJSON: () => l.value ?? "LOST" }; },
    };
    const run = async s => { const o = {}; for (const [k, f] of Object.entries(mk)) o[k] = await s`select ${{ v: f() }}::jsonb as v`.then(r => JSON.stringify(r[0].v).slice(0, 40), show); return o; };
    const own = await T(() => run(new SQL(url, { max: 1 })));
    const shared = await T(() => run(sql));
    for (const k in own) console.log(k, "|", own[k], "|", shared[k]);
  },
  async waits() {
    const sql = new SQL(url, { max: 4 });
    const lock = new Lock();
    const w = {
      asyncJoin: () => new Thread(() => Bun.sleepSync(600)).asyncJoin(),
      join: () => new Thread(() => Bun.sleepSync(600)).join(),
      joinAsync: () => void new Thread(async () => { await Bun.sleep(600); }).join(),
      waitAsync: () => Atomics.waitAsync({ a: 0 }, "a", 0, 600).value,
      waitAsyncSab: () => Atomics.waitAsync(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600).value,
      hold: async () => { new Thread(() => lock.hold(() => Bun.sleepSync(900))); await Bun.sleep(300); await lock.asyncHold(() => {}); },
      spawnSync: () => Bun.spawnSync(["sleep", "0.6"]),
      shell: () => Bun.$`sleep 0.6`,
    };
    for (const [k, f] of Object.entries(w)) console.log(k, await T(() => sql.begin(async tx => { await tx`select 1`; await f(); await tx`select 2`; return "ok"; })).catch(show));
  },
  async abortedLeak() {
    const sql = new SQL(url, { max: 1 });
    let bad = 0, last;
    await T(async () => { for (let i = 0; i < 20; i++) { const [a, b] = await Promise.allSettled([sql.unsafe("SELECT 1; BEGIN; SELECT 1/0; COMMIT"), sql`select 1`]); if (b.reason) bad++, last = show(b.reason); } });
    console.log({ bad, last });
  },
  async swallowed() {
    await admin.unsafe(`create table ${tbl}(v int)`);
    const sql = new SQL(url, { max: 1 });
    let n = 0; process.on("unhandledRejection", e => (n++, console.log(" unhandled", show(e))));
    const work = s => s.begin(async tx => { tx`insert into ${tx(tbl)} values (${1})`.simple().execute(); await tx`select 1`; return "committed"; });
    console.log("main", await work(sql).catch(show), n); n = 0;
    console.log("thread", await T(() => work(sql)).catch(show), n);
  },
  async hop() {
    await admin.unsafe(`create table ${tbl}(k text, v int); insert into ${tbl} values ('a',100),('b',0)`);
    const sql = new SQL(url, { max: 1 });
    const compute = () => new Promise(r => new Thread(() => { Bun.sleepSync(100); r(10); }));
    const st = { d: 0 };
    (async () => {
      try {
        await sql`BEGIN`;
        await sql.unsafe(`update ${tbl} set v=v-10 where k='a'`);
        await compute();
        if (process.env.JOINED) await sql.unsafe(`update ${tbl} set v=v+10 where k='b'; COMMIT`);
        else { await sql.unsafe(`update ${tbl} set v=v+10 where k='b'`); await sql`COMMIT`; }
        console.log("reported success");
      } catch (e) { console.log("failed", show(e)); }
      Atomics.store(st, "d", 1); Atomics.notify(st, "d");
    })();
    await Atomics.waitAsync(st, "d", 0).value;
    await sql.close();
    console.log(JSON.stringify(await admin.unsafe(`select * from ${tbl} order by k`)));
  },
  async fakeTimers() {
    const sql = new SQL(url, { max: 1 });
    globalThis.setInterval = () => ({ unref() {}, ref() {} }); globalThis.clearInterval = () => {};
    await admin.unsafe(`create table ${tbl}(v int)`);
    console.log("own", await T(() => new SQL(url, { max: 1 }).begin(tx => tx.unsafe(`insert into ${tbl} values (1)`)).then(() => "ok")).catch(show));
    console.log("shared", await T(() => sql.begin(tx => tx.unsafe(`insert into ${tbl} values (2)`)).then(() => "ok")).catch(show));
  },
  async leak() {
    const withCb = process.env.CB;
    async function job(i) {
      const sql = new SQL(url, { max: 1, connection: { application_name: tbl }, ...(withCb ? { onclose() {} } : {}) });
      await sql`select 1`;
      if (!process.env.NOCHILD) await T(() => sql`select 1`);
    }
    for (let i = 0; i < 15; i++) await T(() => job(i));
    for (let i = 0; i < 5; i++) Bun.gc(true), await Bun.sleep(200);
    console.log((await admin`select count(*)::int n from pg_stat_activity where application_name=${tbl}`)[0]);
  },
  async mutate() {
    await admin.unsafe(`create table ${tbl}(w text, v jsonb)`);
    const sql = new SQL(url, { max: 1 });
    const work = async w => { const row = { n: 0 }; const q = () => sql`insert into ${sql(tbl)} values (${w}, ${row})`.execute(); await q(); const p = []; for (let i = 1; i <= 5; i++) { row.n = i; p.push(q()); } await Promise.all(p); };
    await work("main"); await T(() => work("thread"));
    console.log(JSON.stringify(await admin.unsafe(`select w, array_agg(v->>'n') from ${tbl} group by w`)));
  },
  async pw() {
    const s = Bun.serve({ port: 0, fetch: () => new Response("x") }); const u = s.url.href;
    const other = new SQL(url, { max: 1 });
    const w = {
      fetch: async () => (await fetch(u)).text(), file: () => Bun.file("/etc/hostname").text(), spawn: () => Bun.spawnSync(["echo", "x"]).stdout.toString(),
      imp: async () => (await import("node:os"), "x"), thread: () => new Thread(() => "x").asyncJoin(), join: () => new Thread(() => "x").join(), other: async () => (await other`select 1`, "x"),
      foreign: () => new Promise(r => new Thread(() => { Bun.sleepSync(100); r("x"); })), shell: () => Bun.$`echo x`.text(),
    };
    for (const [k, password] of Object.entries(w)) { const sql = new SQL(url.replace("127.0.0.1", "localhost"), { max: 1, password }); console.log(k, await T(() => sql`select 1`).then(() => "ok", show)); }
    s.stop(true);
  },
  async stack() {
    const sql = new SQL(url, { max: 1 });
    async function myQuery() { await sql`select nope`; }
    console.log(await myQuery().catch(e => e.stack));
    console.log(await T(() => myQuery().catch(e => e.stack)));
  },
};
await cases[process.argv[2]]();
console.log("END");
