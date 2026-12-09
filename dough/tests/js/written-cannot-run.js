// As with MemoryDenyWriteExecute of systemd
const { prctl } = require("bun:ffi").dlopen("libc.so.6", { prctl: { args: ["int", "u64", "u64", "u64", "u64"], returns: "int" } }).symbols;
prctl(65 /* PR_SET_MDWE */, 1n, 0n, 0n, 0n);
const hot = "let s = 0; for (let i = 0; i < 3e6; i++) s = (s + i * 3) | 0; console.log(s, /(a|b)+c/.test('ab'.repeat(1e4) + 'c'))";
console.log(String(require("child_process").spawnSync(process.execPath, ["-e", hot]).stdout));
