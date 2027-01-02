// spawnSync() goes through `internal/child_process` under `bun run` and straight to the binding when compiled. Both hand on the options and the result.
const { spawnSync } = require("node:child_process");

const [shell, ...args] =
  process.platform === "win32"
    ? ["cmd.exe", "/d", "/c", "echo %WORD%& exit 3"]
    : ["/bin/sh", "-c", "echo $WORD; exit 3"];
const ran = spawnSync(shell, args, { encoding: "utf8", env: { ...process.env, WORD: "handed-on" } });
console.log(ran.status, ran.signal, ran.stdout.trim());

const { error } = spawnSync("./not-there", ["a"]);
console.log(error.code, error.syscall, error.spawnargs.join());
