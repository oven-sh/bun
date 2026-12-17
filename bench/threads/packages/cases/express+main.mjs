// launches: 10 (one process can miss the race, so a run of run.mjs is this many, up to the first failure)
import { OVERLAP, THREADS, joinAll, same, threw, together } from "../lib.mjs";
import { once } from "node:events";
import express from "express";

// One app for each thread, so the only shared state is in the packages: iconv-lite loads its encodings on the first request.
async function serve(id, ready) {
  const app = express();
  app.use((req, res, next) => (req.query.first && (req.is("json"), ready()), next()));
  app.use(express.json());
  app.post("/users/:user/items/:item", (req, res) => res.json({ ...req.params, body: req.body }));
  app.use((error, req, res, next) => res.status(500).send(error.message));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  for (let i = 0; i < 300; i++) {
    const body = { text: `héllo ${id} ${i}` };
    const response = await fetch(`http://127.0.0.1:${server.address().port}/users/u${id}/items/i${i}${i ? "" : "?first=1"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    same("response", await response.text(), JSON.stringify({ user: `u${id}`, item: `i${i}`, body }));
  }
  server.close();
  server.closeAllConnections();
}

const meet = () => together(THREADS + 1);

async function work(id) {
  await serve(id, meet);
}

// Main works at the same time as the threads. With THREADS=1 or SERIAL=1 it goes first so that nothing overlaps.
const onMain = async () => serve("main", meet);
if (!OVERLAP) await onMain().catch(threw);
const done = joinAll(id => new Thread(() => work(id).catch(threw)));
if (OVERLAP) await onMain().catch(threw);
await done;
console.log("ok");
