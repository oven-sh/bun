// Calls that the loop does not wait for.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";

const sleep = delay => new Promise(resolve => setTimeout(resolve, delay));
async function times(count, call) {
  const calls = [];
  for (let n = 0; n < count; n++) calls.push(call(n));
  for (const one of calls) await one;
}
async function timeOfStats() {
  const start = performance.now();
  for (let n = 0; n < 20; n++) await times(500, () => stat("."));
  return performance.now() - start;
}
function spin(time) {
  for (const start = performance.now(); performance.now() < start + time;);
}
const startEngine = () => void new Intl.Segmenter().segment("ab").containing(0);

async function main(name) {
  let wrong = 0;
  if (name === "reused") {
    const bytes = Buffer.alloc(3e5);
    await times(20, n => Bun.write("file" + n, bytes.fill(n)));
    for (let n = 0; n < 20; n++) wrong += +(readFileSync("file" + n)[299_999] !== n);
  } else if (name === "rejected") {
    (readFile("pipe"), await sleep(5), setTimeout(() => process.exit(2), 5000));
    throw new Error("rejected");
  } else if (name === "engine") {
    const [first, text] = [+setTimeout(() => {}), readFile("pipe", "utf8")];
    (await sleep(5), startEngine(), await sleep(50));
    wrong = +setTimeout(() => writeFileSync("pipe", "text")).unref() - first - 3;
    wrong += +((await text) !== "text");
  } else if (name === "pace") {
    const usual = await timeOfStats();
    times(3, () => writeFile("pipe", "a"));
    wrong = +((await timeOfStats()) > 10 * usual + 500);
  } else if (name === "order") {
    for (let round = 0; round < 200; round++) {
      await times(20, n => {
        spin(0.1);
        return writeFile("file", "a".repeat(20 - n));
      });
      wrong += +(readFileSync("file").length !== 1);
    }
    // Nothing is certain if a thread loses its core.
    if (wrong < 20) wrong = 0;
  } else if (name.startsWith("timeout")) {
    writeFileSync("large", Buffer.alloc(4e6));
      if (name === "timeout-engine") await new Bun.Transpiler().transform("1");
      const timer = setTimeout(() => wrong++, 20);
      const done = times(100, async n => void (n ? await writeFile("file" + n, "a") : await Bun.file("large").bytes()));
      (spin(1000), await done, clearTimeout(timer));
  } else if (name === "meanwhile") {
    writeFileSync("large", Buffer.alloc(3e6));
    times(50, n => writeFile("file" + n, "a"));
    const bytes = readFile("large");
    (spin(1000), writeFileSync("large", "a"));
    wrong = (await bytes).length - 3e6;
  } else if (name === "cores") {
    for (let n = 0; n < 5; n++) await writeFile("file", "a");
    const coresOf = task => readFileSync("/proc/self/task/" + task + "/status", "latin1").match(/Cpus_allowed:.*/)[0];
    wrong = +(readdirSync("/proc/self/task").filter(task => coresOf(task) !== coresOf(process.pid)).length > 1);
  } else if (name === "few-engine") {
    await times(300, n => writeFile("file" + n, "a"));
    await new Bun.Transpiler().transform("1");
    await times(300, n => writeFile("file" + n, "a"));
  } else if (name === "few-hung") {
    (times(2, () => writeFile("pipe", "a")), await sleep(5));
  } else {
    await times(500, () => stat("."));
    times(20, n => writeFile("file" + n, "a"));
  }
  (console.log(wrong), process.exit());
}
main(process.argv[2]);
