import { finish, same, threw, together } from "../../lib.mjs";
import { connect } from "./db.mjs";

async function work(id) {
  const db = connect(threw);
  together();
  for (let i = 0; i < 100; i++)
    await Promise.all(Array.from({ length: 10 }, async (_, n) => {
      const text = `${id} ${i} ${n} `.repeat(5);
      same("rows", JSON.stringify(await db.echo(text, n)), JSON.stringify([{ text, n }]));
    }));
  await db.close();
}

await finish(id => new Thread(() => work(id).catch(threw)));
