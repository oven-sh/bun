// The immediates that follow a key come before other work, which still gets its turn.
import { stat } from "node:fs/promises";
import { checkpoint, log } from "./common.js";

const isPlain = process.execPath === process.env.PLAIN_BUN;
if (process.env.TYPIST) {
  let [steps, ticks, overtaken] = [0, 0, 0];
  process.on("uncaughtException", () => {});
  process.stdin.setRawMode(true).on("data", key => {
    const before = steps;
    // A timeout that is due still comes first, unless the engine's loop leads.
    if (`${key}` === "t" && process.env.ENGINE_AT !== "1") (setTimeout(() => (key = "T")), Bun.sleepSync(3));
    if (`${key}` === ".") setTimeout(() => ticks++);
    setImmediate(() => {
      if (/[a-f]/.test(key)) overtaken += steps - before;
      if (`${key}` === "c") checkpoint();
      // In Bun's loop, this depends on the threads.
      const isInOrder = isPlain || !!process.env.ENGINE_AT || !overtaken;
      process.stdout.write(`${key}` !== "." ? key : steps > 99 && ticks > 9 ? ` ${isInOrder}` : ".");
      if (`${key}` === "b") throw new Error("in an immediate");
    });
  });
  process.stdout.write(">");
  for (; ; steps++) await stat(".");
}

let text = "";
const keys = [..."tabcdef"];
const terminal = new Bun.Terminal({
  data: (_, bytes) => (/true|false/.test((text += bytes)) ? child.kill() : terminal.write(keys.shift() ?? ".")),
});
const env = { ...process.env, TYPIST: "1", BUN_STATIC_STATS: undefined };
const child = Bun.spawn(isPlain ? [process.execPath, process.argv[1]] : [process.execPath], { terminal, env });
await child.exited;
(terminal.close(), log(text.replaceAll(".", "")));
