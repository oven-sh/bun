// Far more calls than there are threads. Unless they are "free", they all wait behind some that hang.

import { mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { access, appendFile, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";

const peak = () => parseInt(readFileSync("/proc/self/status", "latin1").split("VmHWM:")[1]) * 1024;
async function isRight(n) {
  const [old, fresh, text] = ["old/" + (n % 101), "néw字" + n, "text" + n];
  switch (n % 8) {
    case 0:
      return (await stat(old)).size === n % 101;
    case 1:
      return (await readFile(old, "utf8")) === "a".repeat(n % 101);
    case 2:
      return (await readFile(old)).length === n % 101;
    case 3:
      return (await readdir("old")).length === 101;
    case 4:
      return (await writeFile(fresh, text), readFileSync(fresh, "utf8") === text);
    case 5:
      await appendFile(fresh, Buffer.from(text), { mode: 0o600 });
      await rename(fresh, text);
      return ((await stat(text)).mode & 0o777) === 0o600 && readFileSync(text, "utf8") === text;
    case 6:
      return n > 11_000 ? (await readFile("large")).length === 1e5 : (await Bun.file(old).text()).length === n % 101;
  }
  try {
    return (await access(fresh), false);
  } catch (error) {
    return error.path === fresh;
  }
}

async function main(name) {
  const calls = [];
  let count = 0;
  (mkdirSync("old"), writeFileSync("large", "a".repeat(1e5)));
  for (let n = 0; n < 101; n++) writeFileSync("old/" + n, "a".repeat(n));
  const threads = name === "free" ? 0 : navigator.hardwareConcurrency + 20;
  for (let n = 0; n < threads; n++) calls.push(appendFile("pipe", "a"));
  const before = peak();
  if (name === "bytes") for (let n = 0; n < 2e5; n++) calls.push(access("old").then(() => void count++));
  else for (let n = 0; n < 12_000; n++) calls.push(isRight(n).then(result => void (count += +result)));
  openSync("pipe", "r+");
  // The results pile up too.
  for (const start = performance.now(); performance.now() < start + 500;);
  for (const call of calls) await call;
  console.log(name === "bytes" ? Math.round((peak() - before) / count) : count);
}
main(process.argv[2]);
