// What a tool for the command line does around its work.

import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { format, parseArgs, promisify } from "node:util";
import { directory, file, nothing, record, repeat, text } from "../common.js";

const options = { out: { type: "string", short: "o" }, quiet: { type: "boolean", default: false } };
const args = [...process.argv.slice(2), "run", "--quiet", "-o", file(0)];
const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
const env = { ...process.env, ...values };
const hasColors = !("NO_COLOR" in process.env) && process.env.TERM !== "dumb" && process.stdout.isTTY;
const [started, since] = [performance.now(), process.hrtime.bigint()];
for (const type of ["SIGINT", "SIGTERM", "exit"]) process.once(type, nothing);
writeFileSync(env.out, JSON.stringify(record(4), null, 2) + os.EOL);

await repeat(20, async n => {
  const name = path.resolve(path.join(directory, "..", path.basename(directory), positionals[0], n + ".json"));
  const parts = [path.dirname(name), path.extname(name), path.relative(directory, name), path.isAbsolute(name)];
  const settings = JSON.parse(readFileSync(fileURLToPath(pathToFileURL(env.out)), "utf8"));
  console.log(format("%s: %d", text(n), n), parts.join(path.sep), JSON.stringify(settings), hasColors ? 1 : 0);
  process.stdout.write([process.platform, process.versions.node, process.pid, Date.now(), Math.random()] + "\n");
  console.error((performance.now() - started).toFixed(1), Number(process.hrtime.bigint() - since) / 1e6);
  clearTimeout(setTimeout(nothing, 1000).unref());
  clearInterval(setInterval(nothing, 1000));
  await Promise.all([promisify(done => setTimeout(done, 1))(), new Promise(setImmediate)]);
  process.exitCode = 0;
});
