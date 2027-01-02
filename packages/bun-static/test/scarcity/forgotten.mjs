// Drops responses whose servers are still at work, and prints how many of those have been cut too soon.
import { closeSync, openSync, promises } from "node:fs";

const [url, kind, tier] = process.argv.slice(2);
if (tier === "engine") new Function("/* bun:jsc */ " + tier);
const ask = async path => +(await (await fetch(url + path)).text());
async function drop(count, path, use) {
  for (let n = 0; n < count; n++) await fetch(url + path).then(use);
}
const kinds = {
  async large() {
    await drop(100, "large");
    await ask("end");
    // Their connections are used again.
    const answers = await Promise.all(Array.from({ length: 200 }, (_, n) => ask(n)));
    if (answers.some((answer, n) => answer !== n)) throw new Error("a wrong answer");
  },
  near: () => drop(800, ""),
  high() {
    const all = [];
    try {
      for (;;) all.push(openSync("/dev/null"));
    } catch {}
    for (const fd of all.slice(0, -1)) closeSync(fd);
    return drop(100, "");
  },
  async upload() {
    await fetch(url, { method: "POST", body: Buffer.alloc(2 ** 27) });
    await drop(200, "spare", () => Bun.sleep(12));
  },
  async files() {
    await drop(600, "spare");
    const files = await Promise.all(Array.from({ length: 600 }, () => promises.open("/dev/null")));
    for (const file of files) await file.close();
  },
  async burst() {
    await drop(100, "spare");
    for (const end = Date.now() + 4000; (await ask("open")) > 50; await Bun.sleep(10))
      if (Date.now() > end) throw new Error("they stay open");
  },
  /** By then, Bun only collects every 30 seconds. */
  async late() {
    await Bun.sleep(31_000);
    await drop(40, "spare");
    await Bun.sleep(12_000);
    if ((await ask("open")) < 40) throw new Error("they are cut");
  },
  async timeout() {
    const response = await fetch(url + "spare", { timeout: 1000 });
    Bun.gc(true);
    for (const end = Date.now() + 15000; Date.now() < end && (await ask("open"));) await Bun.sleep(50);
    await ask("end");
    if ((await response.text().catch(error => error.name)) !== "TimeoutError") throw new Error("no timeout");
  },
  watched: () => drop(1200, "spare", response => void response.body.getReader().closed),
  crossed: () => drop(1200, "spare", new Function("r", "/* bun:jsc */ with (r) body.locked; //" + tier)),
};
await kinds[kind]();
console.log(await ask("cuts"));
process.exit();
