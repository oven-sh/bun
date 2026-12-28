import fs from "node:fs";
import { WASI } from "node:wasi";
import path from "./wasi.wasm" with { type: "file" };

const [, , directory, isUnseen] = process.argv;
const { log } = console;
const module = new WebAssembly.Module(
  Buffer.concat([fs.readFileSync(path), Buffer.from(isUnseen ? [0, 2, 1, 120] : [])]),
);
const wasi = new WASI({
  args: ["a", "é"],
  env: { NAME: "value" },
  preopens: { "/": directory },
});
const instance = new WebAssembly.Instance(module, wasi.getImports(module));
const e = instance.exports;
const bytes = () => Buffer.from(e.memory.buffer);
const text = (at, size) => JSON.stringify(bytes().toString("utf8", at, at + size));
const [RESULT, DATA, NAME] = [16, 100, 200];

log("before");
wasi.start(instance);
log(e.args_get(RESULT, DATA), text(DATA, 5));
log(e.environ_get(RESULT, DATA), text(DATA, 11));

const open = flags => e.path_open(3, 0, NAME, bytes().write("file", NAME), flags, -1n, -1n, 0, RESULT);
log(open(0), open(1));
const fd = bytes().readUInt32LE(RESULT);
log(e.fd_write(fd, 0, 1, RESULT), fs.readFileSync(directory + "/file", "utf8"));
log(e.fd_pread(fd, 0, 1, 2n, RESULT), text(8, 6));
log(e.fd_close(fd), e.fd_close(fd), e.path_unlink_file(3, NAME, 4), fs.readdirSync(directory));

log(e.clock_time_get(0, 0n, RESULT), Math.abs(Number(bytes().readBigUInt64LE(RESULT)) / 1e6 - Date.now()) < 60_000);
log(e.random_get(300, 32), bytes().subarray(300, 332).some(Boolean), bytes()[332]);
// A subscription of 2 ms.
bytes().writeUInt32LE(7, 400);
bytes().writeUInt32LE(2e6, 424);
log(e.poll_oneoff(400, 500, 1, RESULT), bytes()[RESULT], bytes()[500]);

for (const _start of [e.trap, () => e.args_get(-4, 0)])
  try {
    wasi.start({ exports: { ...e, _start } });
  } catch (error) {
    log(error.name);
  }
process.on("exit", code => log("exit", code));
process.exitCode = 1;
e.exit();
