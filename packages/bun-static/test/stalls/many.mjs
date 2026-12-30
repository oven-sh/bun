import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";

const sleep = delay => new Promise(resolve => setTimeout(resolve, delay));
const status = name => parseInt(readFileSync("/proc/self/status", "latin1").split(name + ":")[1]);
let sum = 0;
async function read(path) {
  const text = await readFile(path, "utf8");
  for (let n = 0; n < text.length; n += 4) sum += text.charCodeAt(n) & 1;
}
async function readMany(path, count) {
  const reads = [];
  for (let n = 0; n < count; n++) reads.push(read(path));
  for (const one of reads) await one;
}

async function main(name) {
  writeFileSync("small", "a".repeat(400));
  if (name === "beside") {
    const hung = [];
    (mkdirSync("slow"), existsSync("/hold/start"));
    for (let n = 0; n < 12; n++) (hung.push(mkdir("slow/" + n)), await readMany("small", n % 2 ? 1 : 199));
    while (!existsSync("/hold/all")) await sleep(1);
    (await writeFile("small", "a"), await readMany("small", 500), existsSync("/hold/end"));
    for (const call of hung) await call;
    console.log(sum);
  } else if (name === "ahead") {
    // The loop has to copy this text, 960 MB in all.
    writeFileSync("large", "abcdefg\u3042".repeat(2e5));
    const before = status("VmHWM");
    const reads = [];
    for (let n = 0; n < 300; n++) reads.push(readFile("large", "utf8").then(text => void (sum += text.length)));
    for (const one of reads) await one;
    console.log(sum, status("VmHWM") - before < 360_000);
  } else {
    writeFileSync("larger", "a".repeat(1e5));
    // Only a read in a later tick of the clock is the last that stores its time.
    (await sleep(30), readFileSync("small"), readFileSync("larger"));
    const before = status("Threads");
    (await stat("small"), await readMany("small", 10), await Bun.file("small").text());
    for (let n = 0; n < 100; n++) await Promise.all([stat("larger"), readFile("larger")]);
    const afterReads = status("Threads");
    await writeFile("small", "b");
    console.log(sum, afterReads > before, status("Threads") > before);
  }
}
main(process.argv[2]);
