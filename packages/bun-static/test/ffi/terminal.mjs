import { dlopen } from "bun:ffi";
import { LIBC } from "./common.mjs";

const libc = dlopen(LIBC, {
  tcgetattr: { args: ["i32", "ptr"] },
  cfmakeraw: { args: ["ptr"] },
  tcsetattr: { args: ["i32", "i32", "ptr"], returns: "i32" },
  raise: { args: ["i32"] },
}).symbols;
const modes = new Uint8Array(128);
libc.tcgetattr(0, modes);
libc.cfmakeraw(modes);
process.exitCode = libc.tcsetattr(0, 0, modes) + 3;
if (process.argv.includes("engine")) new Float16Array(1);
if (process.argv.includes("signal")) libc.raise(15);
