import { Pool } from "./lib/pool.mjs";
import { makeText, countWords } from "./lib/work.mjs";
import http from "node:http";
import { once } from "node:events";
const pool = new Pool(2);
const server = http
  .createServer((request, response) => {
    const chunks = [];
    request
      .on("data", chunk => chunks.push(chunk))
      .on("end", async () => {
        const text = Buffer.concat(chunks).toString(),
          top = text ? await pool.run(countWords, text) : [];
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ url: request.url, top }));
      });
  })
  .listen(0, "127.0.0.1");
await once(server, "listening");
const body = makeText(300, 1);
let sum = 0;
for (let i = 0; i < 4000; i++)
  sum += (
    await (await fetch(`http://127.0.0.1:${server.address().port}/a`, i & 3 ? {} : { method: "POST", body })).json()
  ).top.length;
server.close();
server.closeAllConnections();
pool.close();
console.log(sum);
