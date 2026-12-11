const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const v8 = require("node:v8");
const { spawn } = require("node:child_process");
const { PassThrough } = require("node:stream");
const { WASI } = require("node:wasi");

process.removeAllListeners("warning");
process.on("warning", () => {});
const codeOf = deed => {
  try {
    return typeof deed();
  } catch (error) {
    return error.code;
  }
};

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "permission-arms-"));
process.chdir(folder);
console.log("existsSync", fs.existsSync("\0"), fs.existsSync(Symbol()));
console.log("realpathSync", fs.realpathSync(".") === fs.realpathSync(folder));
fs.writeFileSync("from", "text");
console.log("cpSync", fs.cpSync("from", "to"), fs.readFileSync("to", "utf8"));
const lstat = fs.promises.lstat("to");
console.log("writeHeapSnapshot", fs.statSync(v8.writeHeapSnapshot()).size > 0);
console.log("setHeapSnapshotNearHeapLimit", codeOf(() => v8.setHeapSnapshotNearHeapLimit(1)));
console.log("WASI", codeOf(() => new WASI({ version: "preview1" })));
spawn(path.join(folder, "not-there")).on("error", async error => {
  console.log("spawn", error.code);
  console.log("lstat", (await lstat).size);
  const lines = readline.createInterface({ input: new PassThrough() });
  lines._writeToOutput = text => console.log("history", text.trim());
  lines._refreshLine = undefined;
  await new Promise(onHistoryFileLoaded => lines.setupHistoryManager({ filePath: "not/there", onHistoryFileLoaded }));
  lines.close();
  process.chdir(os.tmpdir());
  fs.rmSync(folder, { recursive: true });
});
