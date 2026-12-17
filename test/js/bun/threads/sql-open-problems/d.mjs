import { SQL } from "bun";
const url = process.env.PG_URL;
const T = fn => new Thread(async () => await fn()).asyncJoin();
const show = e => `${e?.name}:${e?.code ?? ""}:${e?.errno ?? ""}:${e?.message}`;
const tbl = "t" + crypto.randomUUID().slice(0, 8);
const admin = new SQL(url, { max: 1 });
const set = (s, k, v = 1) => (Atomics.store(s, k, v), Atomics.notify(s, k));
const cases = {
  async buf() {
    await admin.unsafe(`create table ${tbl}(w text, v bytea)`);
    const work = async (sql, w) => { const b = Buffer.alloc(1); const q = () => sql`insert into ${sql(tbl)} values (${w}, ${b})`.execute(); await q(); const p = []; for (let i = 1; i <= 5; i++) { b[0] = i; p.push(q()); } await Promise.all(p); };
    const sql = new SQL(url, { max: 1 });
    await work(sql, "main"); await T(() => work(new SQL(url, { max: 1 }), "own")); await T(() => work(sql, "shared")).catch(e => console.log(show(e)));
    console.log(JSON.stringify(await admin.unsafe(`select w, array_agg(get_byte(v,0)) from ${tbl} group by w`)));
  },
  async swallowed() {
    await admin.unsafe(`create table ${tbl}(v int)`);
    const sql = new SQL(url, { max: 1 });
    const work = () => sql.begin(async tx => { tx.unsafe(`insert into ${tbl} values ($1)`, 7).execute(); await tx.unsafe(`insert into ${tbl} values (8)`); return "committed"; });
    console.log(await (process.env.MAIN ? work() : T(work)), JSON.stringify(await admin.unsafe(`select * from ${tbl}`)));
  },
  async stress() {
    await admin.unsafe(`create table ${tbl}(id serial, k int, n int)`);
    const sql = new SQL(url, { max: 1, maxLifetime: 0.3, idleTimeout: 0.05 });
    const r = await Promise.all([0, 1, 2, 3].map(k => T(async () => {
      let ok = 0, bad = {}; let n = 0;
      for (let i = 0; i < 25; i++) {
        const p = [];
        for (let j = 0; j < 4; j++) { const v = n++; p.push(j % 2 ? sql.begin(tx => tx`insert into ${tx(tbl)}(k,n) values (${k},${v})`) : sql`insert into ${sql(tbl)}(k,n) values (${k},${v})`.execute()); }
        for (const x of await Promise.allSettled(p)) x.reason ? (bad[x.reason.code] = (bad[x.reason.code] ?? 0) + 1) : ok++;
        if (i % 5 == 0) await Bun.sleep(60);
      }
      return { ok, bad };
    })));
    console.log(JSON.stringify(r), JSON.stringify(await admin.unsafe(`select count(*) c, count(*) filter (where n < p) misordered from (select n, lag(n) over (partition by k order by id) p from ${tbl}) x`)));
    await sql.close();
  },
  async cancelRace() {
    const sql = new SQL(url, { max: 1 });
    const st = { d: 0 }; let bad = 0, n = 0;
    await Promise.all([
      T(async () => { for (let i = 0; i < 100; i++) { const q = sql`select pg_sleep(0.01)`.execute(); const p = q.catch(() => {}); await Bun.sleep(i % 30); q.cancel(); await p; } set(st, "d"); }),
      T(async () => { while (!Atomics.load(st, "d")) n++, await sql`select pg_sleep(0.01)`.catch(() => bad++); }),
    ]);
    console.log({ n, bad });
  },
};
await cases[process.argv[2]]();
console.log("END");
