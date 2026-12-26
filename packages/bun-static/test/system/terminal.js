import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { checkpoint, log } from "./common.js";

const attempt = f => Promise.try(f).catch(e => [e.name, e.code, e.message]);
let [text, wake] = [""];
const drained = Promise.withResolvers();
const terminal = new Bun.Terminal({
  cols: 33,
  data: (given, bytes) => ((text += given === terminal && bytes), wake?.()),
  drain: () => drained.resolve("drain"),
  exit: (_, ...facts) => log("exit", facts),
});
async function until(end) {
  while (!text.endsWith(end)) await new Promise(resolve => (wake = resolve));
  return [text, (text = "")][0];
}
const child = Bun.spawn(["sh", "-c", "stty size; read x; stty size; echo $x! >&2"], { terminal });
log(await until("\n"), child.terminal === terminal, child.stdin, child.stdout, terminal instanceof Bun.Terminal);
checkpoint();
log(terminal.resize(50, 7), terminal.write("é\n"), await until("!\r\n"), await child.exited);
const flags = () => ["input", "output", "control", "local"].map(name => terminal[`${name}Flags`]);
log(flags(), (terminal.localFlags &= ~8), flags(), terminal.setRawMode(true), flags());
terminal.write(new Uint8Array(3e5));
Bun.spawn({ cmd: ["sh", "-c", "head -c 300000 | wc -c"], terminal, ...(process.env.ENGINE_AT && { ipc() {} }) });
log(await until("\n"), await drained.promise);
const misuses = [() => terminal.write(1), () => terminal.resize(1, 0), () => Bun.spawn(["true"], { terminal }).exited];
for (const f of [...misuses, () => terminal.close(), ...misuses]) log(await attempt(f), terminal.closed);
new Bun.Terminal({}).unref();
const short = await new Promise(drain => new Bun.Terminal({ drain }).write("short"));
log(((short.inputFlags = NaN), short.inputFlags), short[Symbol.asyncDispose].name, short.close());

const [out, err] = [resolve("out"), resolve("err")];
writeFileSync(out, "0123456789");
const writer = Bun.spawn(["sh", "-c", "echo a; echo b >&2"], { stdio: ["ignore", Bun.file(out), Bun.file(err)] });
log(writer.stdout, writer.stderr, await writer.exited, readFileSync(out, "utf8"), readFileSync(err, "utf8"));
