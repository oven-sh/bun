import { report } from "./report.mjs";
import Fastify from "fastify";
const [threads] = process.argv.slice(2).map(Number),
  lock = new Lock();
const serve = () =>
  lock.hold(() => Fastify().post("/", async r => r.body.length)).listen({ port: 0, host: "127.0.0.1" });
const body = JSON.stringify(Array.from({ length: 40 }, (_, id) => ({ id, name: "user" + id })));
const post = async url => {
  if (
    (await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body })).text()) !==
    "40"
  )
    throw new Error("wrong");
};
await post(await serve());
const urls = [];
for (let i = 0; i < threads; i++)
  urls.push(
    await new Promise(
      done =>
        new Thread(() => {
          serve().then(done);
        }),
    ),
  );
await report(urls);
