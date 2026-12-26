// A request that is sent before a long computation is served before the timeouts that expire during it.
import { createServer } from "node:http";
import { log } from "./common.js";

let served = 0;
const server = createServer((_, response) => response.end(`${++served}`));
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const post = async () => (await fetch(`http://127.0.0.1:${server.address().port}`, { method: "POST" })).text();

log(await post());
const timeout = new Promise(resolve => setTimeout(() => resolve(served > 1), 1));
// The first takes the idle connection, and the second needs one of its own.
const posts = [post(), post()];
Bun.sleepSync(1000);
log(await timeout, (await Promise.all(posts)).sort());
server.close();
