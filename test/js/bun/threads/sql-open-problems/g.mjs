export function go(sql, st) {
  return new Thread(async () => { await sql.begin(async tx => { await tx`select 1`; Atomics.store(st, "in", 1); Atomics.notify(st, "in"); await tx`select pg_sleep(1)`; }); await sql`select 2`; return "graph thread ok"; });
}
