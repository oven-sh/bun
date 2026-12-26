// node:child_process.

import children from "node:child_process";
import { called, repeat } from "./common.js";

await repeat(60, n =>
  n % 2 ? children.execSync("echo") : called(done => children.execFile("/bin/sh", ["-c", "echo"], done)),
);
