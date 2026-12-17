import { SQL } from "bun";
const url = process.env.PG_URL;
const T = fn => new Thread(async () => await fn()).asyncJoin();
const show = e => `${e?.name}:${e?.code ?? ""}:${e?.errno ?? ""}:${e?.message}`;
const tbl = process.env.TBL ?? "t" + crypto.randomUUID().slice(0, 8);
const admin = new SQL(url, { max: 1 });
const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
const set = (s, k, v = 1) => (Atomics.store(s, k, v), Atomics.notify(s, k));
const busy = n => { for (const e = performance.now() + n; performance.now() < e;); };
const cases = {
  async ofMain() {
    await admin.unsafe(`create table ${tbl}(v text)`);
    const sql = process.env.CREATOR ? new SQL(url, { max: 1 }) : new Thread(() => new SQL(url, { max: 1 })).join();
    const q = t => sql.unsafe(t).then(r => console.log("ok  ", t), e => console.log("FAIL", t, e.code ?? e.name));
    await q("SET lock_timeout = '1s'; BEGIN");
    await q(`insert into ${tbl} values ('in')`);
    await q("COMMIT"); await q("ROLLBACK");
    await q(`insert into ${tbl} values ('later, unrelated')`);
    await sql.close().catch(e => console.log(show(e)));
    console.log(JSON.stringify(await admin.unsafe(`select * from ${tbl}`)));
  },
  async onconnect() {
    await admin.unsafe(`create schema s${tbl}; create table s${tbl}.${tbl}(v text); create table public.${tbl}(v text)`);
    const sql = new SQL(url, { max: 1, password: () => Bun.sleep(700).then(() => "x"), onconnect() { sql.unsafe(`set search_path to s${tbl}`).execute(); } });
    const a = async w => { await sql.connect(); await sql.unsafe(`insert into ${tbl} values ('${w}')`); };
    const b = async w => { await Bun.sleep(300); const p = sql.connect(); busy(1500); await p; await sql.unsafe(`insert into ${tbl} values ('${w}')`); };
    await Promise.all([a("mainA"), b("mainB")]);
    await Promise.all([T(() => a("threadA")), T(() => b("threadB"))]);
    console.log("tenant", JSON.stringify(await admin.unsafe(`select * from s${tbl}.${tbl}`).values()), "public", JSON.stringify(await admin.unsafe(`select * from public.${tbl}`).values()));
  },
  async onconnectRace() {
    await admin.unsafe(`create schema s${tbl}; create table s${tbl}.${tbl}(v text); create table public.${tbl}(v text)`);
    for (let r = 0; r < 15; r++) {
      const sql = new SQL(url, { max: 1, onconnect() { sql.unsafe(`set search_path to s${tbl}`).execute(); } });
      const a = async () => { await sql.connect(); await sql.unsafe(`insert into ${tbl} values ('x')`); };
      await Promise.all(Array.from({ length: 8 }, () => T(a)));
      await sql.close();
    }
    console.log("tenant", JSON.stringify(await admin.unsafe(`select count(*) from s${tbl}.${tbl}`).values()), "public", JSON.stringify(await admin.unsafe(`select count(*) from public.${tbl}`).values()));
  },
  async full() {
    const sql = new SQL(url, { max: 1 });
    if (process.env.FIRST) await T(() => sql`select 1`);
    await Promise.all(Array.from({ length: 8 }, () => T(() => busy(700))));
    await Bun.sleep(500);
    for (let i = 0; i < 2; i++) console.log(await T(() => sql`select 1`).then(() => "ok", show));
    console.log("own", await T(() => new SQL(url, { max: 1 })`select 1`).then(() => "ok", show));
  },
  async graph() {
    const sql = (globalThis.sql = new SQL(url, { max: 1 }));
    const g = new Bun.ModuleGraph();
    const m = await g.import(import.meta.dir + "/g.mjs");
    const st = { in: 0 };
    const start = () => m.go(sql, st);
    const th = g.run ? g.run(start) : start();
    await Atomics.waitAsync(st, "in", 0).value;
    const other = T(() => sql.begin(tx => tx`select 1`)).then(() => "ok", show);
    await Bun.sleep(200);
    g.dispose();
    console.log(await other);
    console.log(await th.asyncJoin().catch(show));
    await sql.close();
  },
  async crashOnClose() {
    const sql = new SQL(url, { max: 1 });
    const st = { in: 0 };
    const work = async () => { await sql`select 1`; sql`select pg_sleep(3)`.execute(); sql.notify("c", "x"); set(st, "in"); };
    process.env.MAIN ? await work() : new Thread(work);
    await Atomics.waitAsync(st, "in", 0).value;
    await sql.close({ timeout: 0.3 });
    await Bun.sleep(1000);
    console.log("shutdown finished");
  },
  async copy() {
    await admin.unsafe(`create table ${tbl}(v text)`);
    const sql = new SQL(url, { max: 1 });
    console.log(await T(async () => { const w = sql.unsafe(`copy ${tbl} from stdin`).writable(); console.log("no throw"); const wr = w.getWriter(); await wr.write("a\n"); await wr.close(); return "ok"; }).catch(show));
  },
  async stall() {
    await admin.unsafe(`create role r${tbl} login connection limit 1`);
    const u = url.replace("postgres@", `r${tbl}@`);
    const sql = new SQL(u, { max: 1 });
    await sql`select 1`;
    const t = ms();
    console.log(await T(() => sql`select 1`).then(() => "ok", show), ms() - t);
  },
  async stall2() {
    await admin.unsafe(`create role r${tbl} login connection limit 1`);
    const u = url.replace("postgres@", `r${tbl}@`);
    const sql = new SQL(u, { max: 2, connectionTimeout: 2 });
    console.log(await T(async () => { await sql`select 1`; const a = sql`select pg_sleep(3)`.execute(); const b = sql`select 2`.execute(); return (await Promise.allSettled([a, b])).map(x => x.reason ? show(x.reason) : "ok"); }));
  },
};
await cases[process.argv[2]]();
console.log("END");
