import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { join } from "node:path";

const script = `
  const fs = require("node:fs");
  const { kind, finish, options } = JSON.parse(process.argv[2]);
  if (options.fs === "node:fs") options.fs = fs;
  if (options.fs === "a copy") options.fs = { ...fs };
  const stream = fs[kind](null, { fd: 0, ...options });
  stream.on("error", error => console.log("error", error.message));
  stream.on("close", () => {
    const next = fs.openSync("next.txt", "w");
    console.log("the next file is stdin:", next === 0);
    const start = Buffer.alloc(5);
    fs.readSync(0, start, 0, 5, 0);
    console.log("stdin has", start.toString());
  });
  if (finish === "end") stream.resume();
  if (finish === "destroy") stream.destroy();
  if (finish === "error") stream.destroy(new Error("mine"));
`;

describe("a file stream over the caller's descriptor 0 does not close it", () => {
  test.concurrent.each([
    ["createReadStream", "end", {}],
    ["createReadStream", "end", { autoClose: true }],
    ["createReadStream", "end", { fs: "node:fs" }],
    ["createReadStream", "end", { fs: "a copy" }],
    ["createReadStream", "destroy", {}],
    ["createReadStream", "destroy", { autoClose: false }],
    ["createReadStream", "error", {}],
    ["createWriteStream", "destroy", {}],
    ["createWriteStream", "error", {}],
  ])("%s, %s, %j", async (kind, finish, options) => {
    using dir = tempDir("fs-stream-stdin", { "stdin.txt": "input", "main.js": script });
    await using proc = Bun.spawn({
      cmd: [bunExe(), "main.js", JSON.stringify({ kind, finish, options })],
      cwd: String(dir),
      env: bunEnv,
      stdin: Bun.file(join(String(dir), "stdin.txt")),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({
      stdout: `${finish === "error" ? "error mine\n" : ""}the next file is stdin: false\nstdin has input\n`,
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });
});
