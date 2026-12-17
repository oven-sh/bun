import { finish, same, threw, together } from "../lib.mjs";
import postgres from "postgres";

async function work(id) {
  together();
  const sql = postgres("postgres://pk:pk@127.0.0.1:25432/postgres", { max: 2 });
  for (let i = 0; i < 100; i++)
    await Promise.all(Array.from({ length: 20 }, async (_, n) => {
      const text = `${id} ${i} ${n} `.repeat(5);
      same("rows", JSON.stringify(await sql`select ${text}::text as text, ${n}::int as n`), JSON.stringify([{ text, n }]));
    }));
  await sql.end();
}

await finish(id => new Thread(() => work(id).catch(threw)));
