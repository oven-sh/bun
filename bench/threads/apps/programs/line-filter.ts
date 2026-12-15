// A filter from stdin to a slow stdout, which runs itself once for each way to read and write.
import readline from "node:readline";
import { once } from "node:events";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Channel, eq, ok, par, range, rounds } from "./lib/shared.ts";

const { INPUT: inp = "", OUTPUT: out } = process.env;
const ch = new Channel<string>(64);
const read = async () => {
  for await (const l of inp.endsWith("console") ? console : readline.createInterface({ input: process.stdin }))
    if (l) await ch.send(l);
  await ch.close();
};
const f = (l: string) => l + " " + "x".repeat(200);
const writers: Record<string, () => unknown> = {
  log() {
    for (let l; (l = ch.recvSync());) console.log(f(l));
  },
  write() {
    for (let l; (l = ch.recvSync());) process.stdout.write(f(l) + "\n");
  },
  async drain() {
    for await (const l of ch) if (!process.stdout.write(f(l) + "\n")) await once(process.stdout, "drain");
  },
  async cb() {
    for await (const l of ch) await new Promise(r => process.stdout.write(f(l) + "\n", r));
  },
  async bunwrite() {
    for await (const l of ch) await Bun.write(Bun.stdout, f(l) + "\n");
  },
  async sink() {
    const w = Bun.stdout.writer();
    for await (const l of ch) {
      w.write(f(l) + "\n");
      await w.flush();
    }
  },
  async pipe() {
    const r = Readable.from(ch).map(l => f(l) + "\n");
    r.pipe(process.stdout, { end: false });
    await once(r, "end");
  },
  async pipeline() {
    await pipeline(
      Readable.from(ch).map(l => f(l) + "\n"),
      process.stdout,
      { end: false },
    );
  },
  mixed() {
    let n = 0;
    for (let l; (l = ch.recvSync());) n++ & 1 ? console.log(f(l)) : process.stdout.write(f(l) + "\n");
  },
};
if (out) {
  process.stdout.setMaxListeners(100);
  await Promise.all([inp.startsWith("thread") ? new Thread(read).asyncJoin() : read(), par(4, writers[out])]);
  console.log("END");
} else {
  const cmd = Bun.main.includes("$bunfs") ? [process.execPath] : [process.execPath, "--useJSThreads", Bun.main];
  const lines = range(2000).map(String),
    outputs = Object.keys(writers);
  for await (const r of rounds()) {
    const OUTPUT = outputs[r % outputs.length],
      INPUT = ["readline", "thread readline", "thread console"][Math.floor(r / outputs.length) % 3];
    const child = Bun.spawn(["sh", "-c", `{ "$@"; echo $?; } | { sleep 0.1; cat; }`, "sh", ...cmd], {
      env: { ...process.env, INPUT, OUTPUT },
      stdin: Buffer.from(lines.join("\n") + "\n"),
    });
    const got = (await child.stdout.text()).split("\n");
    eq(got.splice(-3).join(), "END,0,", `${INPUT} ${OUTPUT}`);
    ok(got.sort().join() == lines.map(f).sort().join(), `${INPUT} ${OUTPUT}`);
    await child.exited;
  }
}
