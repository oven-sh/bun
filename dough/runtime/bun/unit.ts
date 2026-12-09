import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { identityOf } from "../../compiler/identity.ts";

// All the Dough modules that a program imports are compiled together.

export const root = resolve(import.meta.dir, "../..");
const doughc = process.env.DOUGHC ? [process.env.DOUGHC] : [process.execPath, root + "/compiler/main.ts"];
const read = (path: string) => readFileSync(path, "utf8");

export function isDough(text: string): boolean {
  const skipped = /\s+|\/\/.*|\/\*[^]*?\*\/|^#!.*/y, mark = /(["'])use dough\1[ \t]*([;\r\n]|\/[/*]|$)/y;
  while (skipped.test(text)) mark.lastIndex = skipped.lastIndex;
  return mark.test(text);
}

/** What is there is executed, so nobody else may write to it, or put something else in its place. As `safePlace` of the engine. */
function safePlace(path: string, links = 8): string {
  const me = process.geteuid!(), top = lstatSync("/").uid;
  for (let start = 0, end = 0; end < path.length; start = end) {
    const next = path.indexOf("/", start + 1);
    end = next < 0 ? path.length : next;
    const it = lstatSync(path.slice(0, end));
    if (it.uid !== me && it.uid !== top) return "";
    if (it.isSymbolicLink()) {
      const to = readlinkSync(path.slice(0, end));
      return links === 0 ? "" : safePlace((to.startsWith("/") ? "" : path.slice(0, start + 1)) + to + path.slice(end), links - 1);
    }
    const isOpen = (it.mode & (it.gid === me ? 0o2 : 0o22)) !== 0 && (it.mode & 0o1000) === 0;
    if (end < path.length ? isOpen : it.uid !== me || (it.mode & 0o77) !== 0) return "";
  }
  return path;
}

function madeSafe(path: string): string {
  try {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return safePlace(resolve(path));
  } catch {
    return "";
  }
}

function placeOfCache(): string {
  const { DOUGH_CACHE, XDG_CACHE_HOME, HOME } = process.env, caches = XDG_CACHE_HOME || (HOME && HOME + "/.cache"), usual = DOUGH_CACHE || (caches && caches + "/dough");
  const other = `${tmpdir()}/dough-${process.geteuid!()}`, safe = (usual && madeSafe(usual)) || madeSafe(other);
  if (safe) return safe;
  throw new Error(`Neither ${usual || "a home"} nor ${other} can keep compiled Dough modules. DOUGH_CACHE names a directory with mode 700. With DOUGH_NATIVE=0 they run as TypeScript.`);
}

let cache: string | undefined;

export function tell(what: string): void {
  if (process.env.DOUGH_TELL !== undefined) console.error(`dough: ${performance.now().toFixed(1)} ms: ${what}`);
}

/** All, and those that JavaScript imports. The compiler finds the others. */
function modulesBelow(entries: string[]): [string[], string[]] {
  const seen = new Set(entries), wanted = new Set(entries), found: string[] = [], scanner = new Bun.Transpiler({ loader: "tsx" }), plain = new Bun.Transpiler({ loader: "ts" });
  for (const path of seen) {
    if (!/\.[cm]?[jt]sx?$/.test(path) || path.includes("/node_modules/") || !existsSync(path)) continue;
    const text = read(path).replace(/^#!.*/, "");
    if (isDough(text)) found.push(path);
    try {
      for (const i of (path.endsWith("x") ? scanner : plain).scanImports(text)) {
        if (i.kind === "dynamic-import" || !/^[./]/.test(i.path)) continue;
        const other = Bun.resolveSync(i.path, dirname(path));
        seen.add(other);
        if (found.at(-1) !== path) wanted.add(other);
      }
    } catch {}
  }
  return [found, found.filter(path => wanted.has(path))];
}

let complaints = "";

function run(args: string[]): number {
  const made = Bun.spawnSync({ cmd: [...doughc, ...args], stdio: ["ignore", 2, "pipe"] as any });
  complaints = String(made.stderr);
  return made.exitCode;
}

/** Of a program that is no guest. */
function isFineByItself(path: string, work: string): boolean {
  const asGuest = complaints, isFine = run([root, path, work]) === 0;
  rmSync(work, { force: true });
  if (!/error\[(module|trusted)\]/.test(asGuest)) complaints = asGuest;
  return isFine;
}

/** What Bun's compiler makes of a C file for a bundle can be imported in its place. */
function makeImage(work: string, name: string): void {
  writeFileSync(work + ".js", `export * from ${JSON.stringify(name + ".c")}`);
  Bun.spawnSync([process.execPath, "build", work + ".js", "--target=bun", "--outdir", work + ".d", "--asset-naming=image.c"]);
  renameSync(work + ".d/image.c", name + ".image.c");
  rmSync(work + ".d", { recursive: true }), rmSync(work + ".js");
}

let known: string | undefined;

/** Without the extension. */
export function hostForBun(): string {
  if (known !== undefined) return known;
  const parts = ["/nucleus", "/lib", "/lib/guest", "/runtime/bun", ...(doughc.length > 1 ? ["/compiler"] : [])].flatMap(dir => readdirSync(root + dir).map(file => `${root}${dir}/${file}`));
  const name = `${cache}/host-${Bun.hash(Bun.revision + [doughc[0], ...parts].map(path => path + statSync(path).mtimeMs)).toString(36)}`;
  if (existsSync(name + ".image.c")) return (known = name);
  tell("compiling " + name);
  const work = `${name}.${process.pid}`;
  if (run([root, root + "/runtime/bun/guest.ts", work + ".c", "--host"]) !== 0) throw new Error("The host for Dough modules cannot be made\n" + complaints);
  renameSync(work + ".abi", name + ".abi");
  renameSync(work + ".c", name + ".c");
  makeImage(work, name);
  return (known = name);
}

function isFresh(name: string): boolean {
  if (!existsSync(name + ".about")) return false;
  const found = (how: string, path: string): string => (!existsSync(path) ? "" : how === "real" ? realpathSync(path) : statSync(path).isFile() ? read(path) : "");
  const notes = read(name + ".about").split("\nmodule ")[0].split("\n").filter(line => /^rea[dl] /.test(line));
  return notes.every(line => identityOf(found(line.slice(0, 4), line.slice(line.indexOf(" ", 5) + 1))) === line.slice(5, line.indexOf(" ", 5)));
}

let from = [0, 0, 0, 0], last = "";
/** What is evaluated in the place of each module, unless it runs as TypeScript. */
export const stubs = new Map<string, string | null>();

/** It throws if the checker refuses. */
export function compile(entries: string[]): void {
  const [all, modules] = modulesBelow(entries), whole = String(Bun.hash(all.map(read).join("\0")));
  if (modules.length === 0) return;
  if (!existsSync(doughc[0])) return leave(all);
  cache ??= placeOfCache();
  const host = hostForBun(), name = `${cache}/${Bun.hash(host + last + modules.map(path => path + "\0" + read(path)).join("\0")).toString(36)}`;
  if (existsSync(name + ".whole") && read(name + ".whole") === whole) return leave(all);
  if (!isFresh(name)) {
    tell("compiling " + name);
    const work = `${name}.${process.pid}.c`, code = run(["--guest", host + ".abi", from.join(), work, ...modules]);
    if (code === 65 && modules[0] === Bun.main && isFineByItself(Bun.main, work)) return writeFileSync(name + ".whole", whole), leave(all);
    process.stderr.write(complaints);
    if (code === 65) throw Object.assign(new SyntaxError("The checker has refused " + modules.join(", ")), { code: "ERR_DOUGH_REFUSED" });
    if (code !== 0) return leave(all);
    writeFileSync(work + ".faces", require("./faces.ts").faces(read(work + ".sketch"), "dough:" + name, import.meta.dir + "/bridge.ts", last));
    renameSync(work, name + ".c");
    makeImage(work, name);
    for (const [end, to] of [[".faces", ".js"], [".sketch", ".sketch"], [".about", ".about"]]) renameSync(work + end, name + to);
  }
  const [head, ...each] = read(name + ".about").split("\nmodule "), paths = each.map(part => part.slice(0, part.indexOf("\n")));
  if (paths.some(path => stubs.has(path))) return leave(paths);
  for (const line of head.split("\n")) if (line.startsWith("closed ")) tell(line);
  each.forEach((part, i) => stubs.set(paths[i], part.slice(paths[i].length + 1).replace('"dough:guest"', JSON.stringify(name + ".js"))));
  from = read(name + ".sketch").split("\n")[1].split(" ").slice(1).map(Number);
  last = name + ".js";
  tell("loaded " + name);
}

function leave(paths: string[]): void {
  tell("not loaded: " + paths);
  for (const path of paths) if (!stubs.has(path)) stubs.set(path, null);
}
