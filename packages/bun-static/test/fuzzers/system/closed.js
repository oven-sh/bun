// The host APIs of a closed program. kit.js would make it open.

import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

let [state, lines, root] = [0, [""], ""];
function int(n) {
  let z = (state = (state + 0x9e3779b9) | 0);
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return ((z ^ (z >>> 15)) >>> 0) % n;
}
const pick = list => list[int(list.length)];
function soup(words) {
  let s = "";
  for (let n = int(7); n--;) s += pick(words);
  return s;
}
const text = () => soup(["a", "é", "あ", "😀", "\n", "\ud800", "\ufeff", "\0"]).repeat(int(30) ? 1 : 9999);
const name = () =>
  `${root}/${pick(["a", "a", "b", "d", "d/e", "d/", "a/", "a/x", "n/o/p", "d/../a", "é😀", "d//e", "d/.", "x".repeat(300)])}`;
const route = () => soup(["/", "/", ".", "..", "a", ".js", "é"]);
const sum = s => createHash("md5").update(s).digest("hex");
const timers = [];
function later(depth) {
  const id = int(1000);
  const f = () => {
    lines.push(`ran ${id}`);
    for (let n = depth ? int(3) : 0; n--;) later(depth - 1);
  };
  const how = int(8);
  if (how === 0) process.nextTick(f);
  else if (how === 1) queueMicrotask(f);
  else if (how === 2) Promise.resolve().then(f);
  else if (how === 3) setImmediate(f);
  else if (how === 4) clearImmediate(setImmediate(f));
  else {
    if (how < 7 || !timers.length) timers.push(setTimeout(f, int(2)));
    else int(2) ? clearTimeout(timers.pop()) : timers.shift().refresh();
    // It is due by the next turn.
    for (const end = performance.now() + 1.2; performance.now() < end;);
  }
}
async function step(kind, a, b) {
  switch (kind) {
    case 0:
      return `${fs.writeFileSync(a, text())}`;
    case 1:
      return `${fs.appendFileSync(a, text())}`;
    case 2:
      return sum(fs.readFileSync(a, "utf8"));
    case 3:
      return sum(fs.readFileSync(a).toString("hex"));
    case 4:
      return `${fs.existsSync(a)}`;
    case 5:
      return `${fs.mkdirSync(a, { recursive: !int(2) })}`.replace(process.cwd(), "<cwd>");
    case 6:
      return fs
        .readdirSync(int(2) ? root : a)
        .sort()
        .join();
    case 7: {
      const s = fs.statSync(a);
      return `${s.isDirectory()} ${s.isFile() && s.size} ${s.mode}`;
    }
    case 8:
      return `${fs.unlinkSync(a)}`;
    case 9:
      return `${fs.renameSync(a, b)}`;
    case 10:
      return `${int(4) ? fs.statSync(a, { throwIfNoEntry: false })?.isFile() : fs.rmSync(a, { recursive: !int(2), force: !int(2) })}`;
    case 11:
      return sum(await fsp.readFile(a, "utf8"));
    case 12:
      return `${await fsp.writeFile(a, text())}`;
    case 13: {
      const [fd, bytes] = [fs.openSync(a, pick(["r", "r+", "w+", "a+", "wx"])), Buffer.alloc(16)];
      try {
        return `${int(2) && fs.writeSync(fd, text())} ${fs.readSync(fd, bytes, int(8), int(8), int(5))} ${bytes.toString("hex")}`;
      } finally {
        fs.closeSync(fd);
      }
    }
    case 14:
      return [
        path.join(route(), route()),
        path.resolve("/x", route(), route()),
        path.relative("/" + route(), "/" + route()),
        // With other suffixes, the answer of Bun depends on how the strings are stored.
        path.basename(route().replaceAll("é", "e"), route().replaceAll("é", "e")),
        path.dirname(route()),
        path.extname(route()),
        JSON.stringify(path.parse(route())),
      ].join(" ");
    case 15:
      return createHmac(pick(["sha1", "sha256", "sha512"]), text())
        .update(text())
        .update(new TextEncoder().encode(text()))
        .digest("base64");
    default:
      await new Promise(resolve => setImmediate(resolve));
      (later(2), later(2));
      for (let n = 30; n--;) await new Promise(resolve => setImmediate(resolve));
      while (timers.length) clearTimeout(timers.pop());
      return "";
  }
}
async function main(first, count, skipped) {
  for (let seed = first; seed < first + count; seed++) {
    [lines, root] = [[], `r${seed}`];
    fs.mkdirSync(`${root}/d`, { recursive: true });
    fs.writeFileSync(`${root}/a`, "0123456789");
    for (let n = 1; n <= 20; n++) {
      if (skipped.includes(`${n}`)) continue;
      state = (Math.imul(seed, 0x2545f491) + n) | 0;
      const [kind, a, b] = [int(17), name(), name()];
      lines.push(`>${kind} ${a.slice(0, 30)} ${b.slice(0, 30)}`);
      const label = String.fromCharCode(97 + kind);
      try {
        const result = await step(kind, a, b);
        lines.push(`${label} ${JSON.stringify(result)}`);
      } catch (error) {
        lines.push(`${label} throws ${error.code} ${error.errno} ${error.syscall} "${error.path}" ⟦${error.message}⟧`);
      }
    }
    console.log(`[${seed},20,${JSON.stringify(lines)}]`);
  }
  console.log(`[-1,${fs.readdirSync("/proc/self/fd").length},[]]`);
}
main(+process.argv[2], +process.argv[3], (process.argv[4] ?? "").split(","));
