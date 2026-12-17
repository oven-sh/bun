import { finish, same, threw, together } from "../../lib.mjs";
import { start } from "./server.mjs";

// server.mjs creates its app at the top level, so threads that share that file share its routes and their req.params.
async function work(id) {
  const server = await start();
  together();
  for (let i = 0; i < 100; i++)
    await Promise.all(Array.from({ length: 10 }, async (_, n) => {
      const body = { text: `héllo ${id} ${i}` };
      const response = await fetch(`http://127.0.0.1:${server.address().port}/users/u${id}/items/i${n}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      same("response", await response.text(), JSON.stringify({ user: `u${id}`, item: `i${n}`, body }));
    }));
  server.close();
  server.closeAllConnections();
}

await finish(id => new Thread(() => work(id).catch(threw)));
