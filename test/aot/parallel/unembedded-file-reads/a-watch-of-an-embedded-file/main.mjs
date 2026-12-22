// fs.watch() of a file that the executable holds gives a watcher. Nothing ever happens to the file.
// Flags: --asset ./data.txt
import fs from "node:fs";
import path from "node:path";

const held = path.join(import.meta.dirname, "data.txt");
const watcher = fs.watch(held);
watcher.on("close", () => console.log("closed"));
watcher.close();

try {
  fs.watch(path.join(import.meta.dirname, "missing.txt"));
} catch (error) {
  console.log(error.code, error.syscall);
}
