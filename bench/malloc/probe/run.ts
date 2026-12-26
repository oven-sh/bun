import { $ } from "bun";
import { cpus, release, totalmem } from "node:os";
console.log("PROBE", release(), cpus()[0].model, cpus().length, totalmem() / 2 ** 30);
$.cwd(import.meta.dir);
const flags = process.platform === "darwin" ? ["-isysroot", (await $`xcrun --show-sdk-path`.text()).trim()] : [];
await $`clang -O2 -w ${flags} ${process.platform}.c -o probe.exe`;
await $`./probe.exe`;
if (process.platform === "darwin") await $`clang -O2 -w ${flags} mach.c -o mach.exe && ./mach.exe`;
