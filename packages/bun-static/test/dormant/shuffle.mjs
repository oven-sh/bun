// Touches only a few things in each job, so that under stress the pages of the others stay asleep.
import { gunzipSync, gzipSync } from "node:zlib";
import { below, digest, thing } from "./things.mjs";

const things = Array.from({ length: +process.argv[2] }, thing);
for (let job = 0; job < 300; job++) {
  await new Promise(done => (job % 8 ? setImmediate(done) : setTimeout(done, 1)));
  if (job === 150 && process.argv[4] === "grows") globalThis.long = Array(3e6).fill(things[0]);
  things[below(things.length)].change();
  things[below(things.length)] = thing();
  const line = String(digest([things[below(things.length)]]));
  // These call malloc, which may collect.
  console.log(job % 4 ? line : gunzipSync(gzipSync(line)).toString());
}
console.log(digest(things));
