// Random calls on files. Each lane has a directory and dice of its own, so its trace does not depend on the others.

import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFile as readLater,
  writeFileSync,
  writeFile as writeLater,
} from "node:fs";
import {
  access,
  appendFile,
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  rmdir,
  stat,
  symlink,
  truncate,
  unlink,
  writeFile,
} from "node:fs/promises";

export const sleep = delay => new Promise(resolve => setTimeout(resolve, delay));
const diceOf = seed => n => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0), (seed >>> 8) % n);
const SIZES = [0, 1, 15, 16, 30, 255, 900, 3000, 9000, 40000, 262143, 262145, 400000, 1048577, 2e6, 4.3e6];
export const sizeOf = dice => SIZES[dice(dice(6) ? 10 : 16)];
const flat = (unit, size) => Buffer.alloc(size, unit).toString("latin1");
/** In each of the forms that a string has. Nothing else keeps it. */
export function textOf(dice) {
  const [size, unit, form] = [sizeOf(dice), "line " + dice(3) + "\n", dice(8)];
  if (form === 0) return flat(unit, size + 5e5).slice(77, 77 + size);
  if (form === 1) return flat(unit, size >> 1) + flat("rest", size >> 1);
  if (form === 2) return flat(unit, size) + (dice(2) ? "é" : "あ");
  if (form === 3) return JSON.stringify([flat(unit, size)]) + "\n";
  if (form === 4) return ("あ" + flat(unit, size)).slice(1);
  if (form === 5) return flat(unit, size);
  let text = "";
  for (const piece = unit.repeat(1 + (size >> 10)); text.length < size;) text += piece;
  return text;
}
export function bytesOf(dice) {
  const [size, from] = [sizeOf(dice), dice(2) * 7];
  const bytes = Buffer.alloc(size + from, "bytes " + dice(999));
  return from ? bytes.subarray(from) : bytes;
}
export function hash(bytes) {
  let sum = 0;
  for (let n = 0; n < bytes.length; n += n < 4096 ? 1 : 61) sum = (Math.imul(sum, 31) + bytes[n]) | 0;
  return bytes.length + ":" + sum;
}
export const hashText = text => text.length + ":" + hash(Buffer.from(text));
let litter = [];
function churn(dice) {
  const size = sizeOf(dice);
  if (litter.push([Buffer.alloc(size, "#"), flat("#", size), flat("line 1\n", size)]) > 4) litter = [];
}

async function usualCall(dice, a, b) {
  switch (dice(27)) {
    case 0:
    case 1:
      return "" + (await writeFile(a, textOf(dice)));
    case 2:
      return "" + (await writeFile(a, bytesOf(dice)));
    case 3: {
      let text = textOf(dice);
      const written = appendFile(a, text);
      for (let n = 0; n < 9; n++) text += "####";
      return (await written) + hashText(text);
    }
    case 4: {
      const bytes = bytesOf(dice);
      for (const path of [a, b]) (await appendFile(path, bytes), bytes.fill(65));
      return "";
    }
    case 5:
      return "" + (await Bun.write(a, textOf(dice) || "a"));
    case 6: {
      const bytes = Buffer.alloc(1 + sizeOf(dice), "blob");
      const written = Bun.write(a, bytes);
      return (bytes.fill("#"), "" + (await written));
    }
    case 7:
    case 8:
      return hashText(await readFile(a, "utf8"));
    case 9:
    case 10: {
      const bytes = await readFile(a);
      (churn(dice), await writeFile(b, bytes));
      return hash(bytes) + bytes.fill("#").length;
    }
    case 11:
      return dice(2) ? hashText(await Bun.file(a).text()) : hash(await Bun.file(a).bytes());
    case 12:
      return hashText(await readFile(a, dice(2) ? "latin1" : "base64"));
    case 13: {
      const reads = [];
      for (let n = dice(dice(9) ? 8 : 60); n >= 0; n--)
        reads.push(n & 1 ? readFile(a).then(hash) : readFile(a, "utf8").then(hashText));
      return hashText((await Promise.all(reads.map(read => read.catch(() => "")))).join());
    }
    case 14: {
      const status = await (dice(2) ? stat(a) : lstat(a));
      return status.mode + " " + status.size + " " + status.nlink;
    }
    case 15:
      return "" + (await rename(a, b));
    case 16:
      return "" + (await (dice(2) ? unlink(a) : rm(a, { force: true })));
    case 17:
      return (await access(a), await rm(b, { force: true }), "" + (await copyFile(a, b)));
    case 18:
      return (await stat(a), "" + (await truncate(a, sizeOf(dice))));
    case 19:
      return (await readdir(a.slice(0, a.lastIndexOf("/")))).sort().join();
    case 20:
      return await new Promise(resolve =>
        readLater(a, "utf8", (error, text) => resolve(error ? "failed" : hashText(text))),
      );
    case 21:
      return await new Promise(resolve => writeLater(a, textOf(dice), { flag: "wx" }, error => resolve("" + !error)));
    case 22:
      return "" + (await chmod(a, 0o600 + dice(64)));
    case 23:
      return (
        await mkdir(a + "d/e", { recursive: true }),
        await rmdir(a + "d/e"),
        "" + (await rm(a + "d", { recursive: true }))
      );
    case 24:
      return (await stat(a), await rm(b, { force: true }), "" + (await link(a, b)));
    case 25:
      return (await symlink(b, a + "l"), (await readlink(a + "l")) + (await unlink(a + "l")));
    default:
      return (writeFileSync(a, textOf(dice)), "");
  }
}

/**
 * "ways" has letters: "d" holds all threads for a while, again and again, "r" for long enough to rest, and "e" starts the engine on the way.
 * With "x", the program ends at some call. The journal then says which texts have to be there.
 */
export async function runLanes(otherCall, startEngine) {
  const [seed, width, length, ways] = [+process.argv[2], +process.argv[3], +process.argv[4], process.argv[5] ?? ""];
  const common = diceOf(seed);
  const [engineAt, exitAt, ending] = [common(width * length), common(width * length), common(4)];
  let [calls, left] = [0, width];
  async function lane(id) {
    const [home, trace] = ["lane-with-a-long-name-" + id, []];
    mkdirSync(home);
    for (let step = 0; step < length; step++) {
      const dice = diceOf(Math.imul(seed * 7919 + id, 1000003) ^ Math.imul(step + 1, 0x9e3779b1));
      const n = dice(3);
      const [a, b] = [home + "/" + n, home + "/" + ((n + 1 + dice(2)) % 3)];
      if (calls === engineAt && ways.includes("e")) startEngine();
      if (calls++ === exitAt && ways.includes("x")) {
        if (ending < 2) process.exit(0);
        if (ending < 3) throw new Error("end");
        process.nextTick(() => {
          throw new Error("end");
        });
      }
      const result = otherCall && dice(2) ? otherCall(dice, a, b) : usualCall(dice, a, b);
      if (!common(3)) churn(common);
      trace.push(await result.catch(error => error.code + " " + error.message));
      if (ways.includes("j")) {
        const path = "kept-" + id + "-" + step;
        const written = (dice(2) ? writeFile(path, textOf(dice)) : writeFile(path, bytesOf(dice))).then(() =>
          appendFileSync("journal", path + "\n"),
        );
        if (dice(2)) await written;
      }
      if (!common(40)) await sleep(common(3));
    }
    return (left--, trace.join("|"));
  }
  async function dam() {
    for (let round = 0; left && round < 6; round++) {
      const held = [];
      for (let n = 0; n < 40; n++) held.push(writeFile("../pipe", "a"));
      for (let n = 0; n < 8; n++)
        (await sleep(ways.includes("r") && round === 1 && n === 3 ? 12000 : 1), churn(common), churn(common));
      const fd = openSync("../pipe", "r+");
      (await Promise.all(held), closeSync(fd), await sleep(common(9)));
    }
  }
  const lanes = [];
  for (let id = 0; id < width; id++) lanes.push(lane(id));
  if (ways.includes("d")) dam();
  console.log((await Promise.all(lanes)).join("\n"));
}
