const { finish, same, threw, together } = require("../lib.mjs");
const { Pool } = require("pg");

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

async function work(id) {
  together();
  await query(id);
}

finish(id => new Thread(() => work(id).catch(threw)));
