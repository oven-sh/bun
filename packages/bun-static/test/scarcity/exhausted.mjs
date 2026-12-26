// A server that takes all descriptors, and keeps 10 MB for each request.
import { openSync } from "node:fs";

const kept = [];
function fetch() {
  try {
    for (;;) openSync("/dev/null", "r");
  } catch (error) {
    for (let n = 0; n < 10; n++) kept.push(new Uint8Array(1 << 20).fill(1));
    return new Response(error.code + " " + kept.length);
  }
}
console.log(Bun.serve({ port: 0, hostname: "127.0.0.1", fetch }).port);
