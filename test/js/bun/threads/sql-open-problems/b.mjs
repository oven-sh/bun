import { SQL } from "bun";
const url = process.env.PG_URL;
const T = fn => new Thread(async () => await fn()).asyncJoin();
const show = e => `${e?.name}:${e?.code ?? ""}:${e?.errno ?? ""}:${e?.message}`;
const tbl = process.env.TBL ?? "t" + crypto.randomUUID().slice(0, 8);
const admin = new SQL(url, { max: 1 });
const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
const set = (s, k, v = 1) => (Atomics.store(s, k, v), Atomics.notify(s, k));
const cases = {
  async closeHang() {
    // main answers the first ping, and blocks afterwards
    const sql = new SQL(url, { max: 1 });
    await sql`select 1`;
    const st = { begun: 0, done: 0 };
    sql`select pg_sleep(2)`.execute();
    new Thread(async () => { const p = sql.close(); set(st, "begun"); await p; set(st, "done"); });
    if (!process.env.EARLY) { await Atomics.waitAsync(st, "begun", 0).value; await Bun.sleep(50); }
    console.log(Atomics.wait(st, "done", 0, 20000), ms());
  },
  async closeOwn() {
    await admin.unsafe(`create table ${tbl}(v text)`);
    const sql = new SQL(url, { max: 2 });
    const st = { in: 0 };
    new Thread(() => sql.begin(async tx => { await tx.unsafe(`insert into ${tbl} values ('thread')`); set(st, "in"); for (const e = performance.now() + 3000; performance.now() < e;); }));
    await Atomics.waitAsync(st, "in", 0).value;
    sql.begin(async tx => { await tx.unsafe(`insert into ${tbl} values ('main')`); await tx`select pg_sleep(3)`; });
    await sql.close();
    console.log("closed at", ms());
    process.exit(0);
  },
  async show() { await Bun.sleep(3000); console.log(JSON.stringify(await admin.unsafe(`select * from ${tbl}`))); },
  async token() {
    await admin.unsafe(`create table ${tbl}(v text)`);
    let token; const st = { asked: 0 };
    const getToken = () => (token ??= (set(st, "asked"), Bun.sleep(500).then(() => "x")));
    const sql = new SQL(url, { max: 2, password: getToken });
    const first = T(() => sql`select 1`);
    await Atomics.waitAsync(st, "asked", 0).value; await Bun.sleep(50);
    await getToken();
    console.log("now on", Thread.current.id);
    console.log(await sql.begin(tx => tx`select 1`).then(() => "ok", show));
    console.log("joining");
    new Thread(async () => await sql`select 1`).join();
    console.log("joined");
  },
  async onconnect() {
    await admin.unsafe(`create schema s${tbl}; create table s${tbl}.${tbl}(v text); create table public.${tbl}(v text)`);
    const sql = new SQL(url, { max: 1, password: () => Bun.sleep(500).then(() => "x"), onconnect() { sql.unsafe(`set search_path to s${tbl}`).execute(); } });
    const work = async w => { await sql.connect(); await sql.unsafe(`insert into ${tbl} values ('${w}')`); };
    await Promise.all([work("m1"), work("m2"), work("m3"), work("m4")]);
    await Promise.all([1, 2, 3, 4].map(i => T(() => work("t" + i))));
    console.log("tenant", JSON.stringify(await admin.unsafe(`select * from s${tbl}.${tbl}`).values()), "public", JSON.stringify(await admin.unsafe(`select * from public.${tbl}`).values()));
  },
  async oncloseOrder() {
    const log = [];
    const ws = require("fs").createWriteStream("/dev/null");
    const sql = new SQL(url, { max: 1, onconnect() { ws.write("connected\n"); } });
    await sql`select 1`;
    console.log(await T(() => sql`select 1`).then(() => "ok", show));
  },
  async ending() {
    const sql = new SQL(url, { max: 1 });
    const u = new URL(url);
    new Thread(async () => {
      if (process.env.WARM) await sql`select 1`;
      const s = await Bun.connect({ hostname: u.hostname, port: +u.port, socket: { data() {}, close() { sql.unsafe(`insert into ${tbl} values ('x')`).then(() => console.log("wrote"), e => console.log(show(e))); } } });
      s.unref();
    });
  },
  async mk() { await admin.unsafe(`create table ${tbl}(v text)`); },
  async count() { console.log(JSON.stringify(await admin.unsafe(`select count(*) from ${tbl}`))); },
  async closeThenOther() {
    await admin.unsafe(`create table ${tbl}(v text)`);
    const a = new SQL(url, { max: 1 }), b = new SQL(url, { max: 1 });
    await a`select 1`;
    a`select pg_sleep(4)`.execute();
    console.log(await T(async () => { await a.close(); await b.begin(tx => tx.unsafe(`insert into ${tbl} values ('x')`)); return "ok"; }).catch(show));
  },
  async lockAfterJoin() {
    const sql = new SQL(url, { max: 1 });
    await sql`select 1`;
    for (const [n, mk] of [["own", () => new SQL(url, { max: 1 })], ["shared", () => sql]]) {
      let held = 0;
      for (let i = 0; i < 10; i++) {
        await T(async () => { const r = globalThis.keep = await mk().reserve(); await r`select pg_advisory_lock(7)`; });
        await Bun.sleep(15);
        const [{ ok }] = await sql`select pg_try_advisory_xact_lock(7) ok`; if (!ok) held++;
        await Bun.sleep(200);
      }
      console.log(n, held);
    }
  },
  async migration() {
    const sql = new SQL(url, { max: 1 });
    const text = `BEGIN; create table if not exists ${tbl}(v int); COMMIT;`;
    console.log(await sql.unsafe(text).then(() => "ok", show), await T(() => sql.unsafe(text)).then(() => "ok", show));
  },
  async cancelWaiting() {
    await admin.unsafe(`create table ${tbl}(v text)`);
    const sql = new SQL(url, { max: 1 });
    const work = async w => { await sql`select 1`; const a = sql`select pg_sleep(0.3)`.execute(); const q = sql.unsafe(`insert into ${tbl} values ('${w}')`).execute(); q.cancel(); await a; return "survived"; };
    process.on("unhandledRejection", e => console.log(" unhandled", show(e)));
    console.log("main", await work("m")); await Bun.sleep(100);
    console.log("thread", await T(() => work("t")));
  },
  async closeTimeoutFF() {
    process.on("unhandledRejection", e => console.log(" unhandled", show(e)));
    const work = async sql => { await sql`select 1`; for (let i = 0; i < 3; i++) sql`select pg_sleep(2)`.execute(); await sql.close({ timeout: 0.2 }); await Bun.sleep(300); return "survived"; };
    console.log("main", await work(new SQL(url, { max: 1 })));
    const sql = new SQL(url, { max: 1 });
    console.log("thread", await T(() => work(sql)));
  },
  async lostOrder() {
    await admin.unsafe(`create table ${tbl}(w text, v int)`);
    const work = async (sql, w) => { await sql`select 1`; const r = await Promise.allSettled([sql`select pg_terminate_backend(pg_backend_pid())`, sql.unsafe(`insert into ${tbl} values ('${w}', 2)`)]); return r.map(x => x.status); };
    const sql = new SQL(url, { max: 1 });
    console.log(await work(sql, "m"), await T(() => work(sql, "t")));
  },
};
await cases[process.argv[2]]();
if (!process.env.QUIET) console.log("END");
