// A library may block or take the signal that would wake a page, so none sleeps once there is one.
import { dlopen } from "bun:ffi";
import assert from "node:assert";
import { asleep, check, sleep, work } from "./resting.mjs";

if (process.argv[2] === "late") await sleep();
const { syscall } = dlopen("libc.so.6", {
  syscall: { args: ["i64", "i64", "ptr", "ptr", "i64"], returns: "i32" },
}).symbols;
const [SIGACTION, SIGSEGV, DEFAULT] = [process.arch === "x64" ? 13 : 134, 11, Buffer.alloc(32)];
if (process.argv[2] === "early") (work(), await Bun.sleep(12_000));
assert(syscall(SIGACTION, SIGSEGV, DEFAULT, null, 8) === 0);
assert(asleep() < 1);
check();
console.log("done");
