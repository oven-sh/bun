// Stands in for the program that it is named after.
import { execSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const name = basename(process.execPath, ".exe");
const args = process.argv.slice(2);
if (process.env.PARENTS) appendFileSync(process.env.PARENTS, `${name} ${process.ppid}\n`);

if (name === "node-gyp") {
  console.log(`the package: ${args.join(" ")}`);
  process.exit(0);
}
if (["node", "py", "python", "python3"].includes(name)) {
  const next = (file: string) => resolve(process.execPath, "..", file);
  appendFileSync(next("../ran"), `${args[1]}\n`);
  if (existsSync(next(name + ".txt"))) {
    writeFileSync(next(name + ".args"), args.join(" "));
    console.log(readFileSync(next(name + ".txt"), "utf8"));
    process.exit(existsSync(next(name + ".fails")) ? 1 : 0);
  }
  process.exit(spawnSync(process.env.BUN_EXE!, args, { stdio: "inherit" }).status);
}

const line = args[0].startsWith("@")
  ? readFileSync(args[0].slice(1), "utf16le").slice(1)
  : args.map(it => `"${it}"`).join(" ");
const after = (prefix: string) => new RegExp(`${prefix}"?([^"]*)"`).exec(line)![1];

if (name !== "cl") {
  writeFileSync(after(name === "armasm64" ? '"-o" ' : "/(?:OUT:|[Ff]o)"), line);
  process.exit(0);
}
if (args.includes("/P")) {
  writeFileSync(after("/Fi"), line);
  process.exit(0);
}
const source = /(?:"([^"]*)"|(\S+))$/.exec(line)!.slice(1).join("");
const includes = [];
for (const text of readFileSync(source, "utf8").split("\n")) {
  const [, directive, rest] = /^#(error|hang|include|run) (?![<"])(.*)/.exec(text) ?? [];
  if (directive === "include") includes.push(resolve(source, "..", rest).toLowerCase());
  if (directive === "run") execSync(rest, { stdio: "inherit" });
  if (directive === "error") {
    console.log(`${source}: error: ${rest}`);
    process.exit(2);
  }
  if (directive === "hang") {
    writeFileSync(rest, "");
    console.log("started");
    setInterval(() => {}, 1000);
    await new Promise(() => {});
  }
}
const object = after("/Fo");
writeFileSync(object.endsWith("\\") ? object + basename(source).replace(/\.\w+$/, ".obj") : object, line);
if (line.includes(" /Yc")) writeFileSync(after("/Fp"), "");
writeFileSync(after("/sourceDependencies "), process.env.DEPENDENCIES ?? JSON.stringify({ Data: { Includes: includes } }));
