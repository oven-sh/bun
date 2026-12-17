import { OVERLAP, THREADS, joinAll, same, threw, together } from "../lib.mjs";
import { Pool } from "pg";

async function query(id) {
  const pool = new Pool({ connectionString: "postgres://pk:pk@127.0.0.1:25432/postgres", max: 2 }).on("error", threw);
  for (let i = 0; i < 100; i++)
    await Promise.all(Array.from({ length: 10 }, async (_, n) => {
      const text = `${id} ${i} ${n} `.repeat(5);
      const { rows } = await pool.query(`select $1::text as text, $2::int as n, '${id}' as id`, [text, n]);
      same("rows", JSON.stringify(rows), JSON.stringify([{ text, n, id: `${id}` }]));
    }));
  await pool.end();
}

const meet = () => together(THREADS + 1);

async function work(id) {
  meet();
  await query(id);
}

// Main works at the same time as the threads. With THREADS=1 or SERIAL=1 it goes first so that nothing overlaps.
const onMain = async () => (meet(), query("main"));
if (!OVERLAP) await onMain().catch(threw);
const done = joinAll(id => new Thread(() => work(id).catch(threw)));
if (OVERLAP) await onMain().catch(threw);
await done;
console.log("ok");
