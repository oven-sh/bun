// Takes a directory and the arguments that a test gives Bun, and records the script.
// If that has been compiled, this prints its key and its order for bun.sh. Otherwise it fails.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";

const [directory, ...args] = process.argv.slice(2);
const execArgv: string[] = [];
while (/^(run|--smol|--bun|--no-install|--expose-gc)$/.test(args[0]))
  if (args.shift() === "--smol") execArgv.push("--smol");
const isText = /^(-e|--eval)$/.test(args[0]) && !!args.shift();
const script = args.shift() ?? "";
if (!isText && !/^[^-].*\.[cm]?[jt]s$/.test(script)) process.exit(1);
const path = resolve(directory, isText ? "[eval]" : script);
const text = isText ? script : readFileSync(path, "utf8").replace(/^#!.*/, "");
// The files next to it will be gone when it is compiled.
const hasNeighbors = path.startsWith("/tmp/") && /(from |import ?\(?|require\()["'](\.|\/tmp)/.test(text);
if (hasNeighbors || text.length > 2e5) process.exit(1);
new Bun.Transpiler({ loader: "ts" }).scan(text);
const beside = (name: string) => resolve(path, "..", name);
const isConfigured = path.startsWith("/tmp/") && existsSync(beside("tsconfig.json"));
const configs = (isConfigured ? readdirSync(dirname(path)).sort() : [])
  .filter(name => name.endsWith(".json") && name !== "package.json")
  .map(name => [name, readFileSync(beside(name), "utf8")]);

// Temporary directories and ports differ from run to run.
const holes: string[] = [];
const isPort = (n: number) => n > 32768 && n < 61000 && n % 1000 !== 0;
const withHoles = (text: string) =>
  text.replace(/\/tmp\/[\w.-]+|(?<![\w.])\d{5}(?![\w.])/g, all =>
    all[0] === "/" || isPort(+all) ? `__hole${holes.push(all) - 1}__` : all,
  );
const source = path.startsWith("/tmp/") || isText ? [path, text].map(withHoles) : [path, text];
const child = JSON.stringify([...source, execArgv, configs]);
const key = Bun.hash(child).toString(36) + (isText ? ".ts" : extname(path));
writeFileSync(`/tmp/.run/started/${key}`, child);
if (!existsSync(`/tmp/.run/children/${key}`)) process.exit(1);
console.log(key, JSON.stringify({ key, holes, argv: ["/tmp/.run/bin/bun", ...(isText ? [] : [path]), ...args] }));
