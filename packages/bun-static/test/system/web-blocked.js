// A request of fetch leaves while the program waits for a child or sleeps, and survives a long computation.
import dns from "node:dns/promises";
import fs from "node:fs";
import os from "node:os";
import { checkpoint, log } from "./common.js";
import { root } from "./peers/network.json";

function compute(time) {
  for (const end = performance.now() + time; performance.now() < end;);
}
const tls = { ca: root, serverName: "localhost" };
const post = (url, body = "abc") => fetch(url, { method: "POST", body, tls }).then(response => response.text());
if (process.env.LAST_URL) (post(process.env.LAST_URL), compute(1000), process.exit());

const peer = Bun.spawn([process.env.PLAIN_BUN, `${process.env.PEERS}/impatient.js`], { stdin: "pipe" });
const [plain, secure, eager] = JSON.parse(Buffer.from((await peer.stdout.getReader().read()).value));
const inChild = stdio => file =>
  Bun.spawnSync(["sh", "-c", 'until [ -e "$0" ]; do sleep 0.01; done', file], { stdio, timeout: 2e4 });
const inSteps = sleep => file => {
  for (let n = 0; n < 2000 && !fs.existsSync(file); n++) sleep(10);
};
const waits = [inChild(undefined), inChild(["ignore", "ignore", "ignore"]), inSteps(Bun.sleepSync)];
// The engine's cannot wait in steps, or it would miss a notification of another thread.
if (!process.env.ENGINE_AT)
  waits.push(inSteps(time => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, time)));
let count = 0;
fs.writeFileSync("large", new Uint8Array(9e6));
for (const origin of [`http://127.0.0.1:${plain}`, `https://localhost:${secure}`]) {
  for (const wait of waits)
    for (const body of ["abc", new Uint8Array(1e7), Bun.file("large")]) {
      const text = post(`${origin}/${++count}`, body);
      wait(`${count}`);
      log(fs.existsSync(`${count}`), await text);
    }
  checkpoint();

  Bun.spawnSync([process.execPath, process.argv[1]], { env: { ...process.env, LAST_URL: `${origin}/${++count}` } });
  waits[0](`${count}`);
  log("before the exit", fs.existsSync(`${count}`));

  // Each has got to another step when the server loses its patience.
  const texts = [];
  for (let n = 0; n < 8; n++) (texts.push(post(`${origin}/late`)), await new Promise(setImmediate));
  compute(2500);
  log(await Promise.all(texts));
}

// A thread looks this name up.
const { address } = await dns.lookup(os.hostname(), 4).catch(() => ({}));
if (address === "127.0.0.1") {
  const text = post(`http://${os.hostname()}:${plain}/named`);
  waits[0]("named");
  log("named", fs.existsSync("named"), await text);
}

for (let n = 0; n < 3; n++) {
  const response = fetch(`https://localhost:${eager}`, { tls });
  Bun.sleepSync(300);
  log(await (await response).text());
}

// A failure is still a task.
const order = [];
const refused = post("http://127.0.0.1:1/").catch(error => order.push(error.code));
Bun.sleepSync(50);
for (let n = 0; n < 9; n++) await order.push(n);
log(await refused, order);
peer.stdin.end();
