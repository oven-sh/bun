// usage: bun tools/readable.ts program [arguments]     what it may read while it is rehearsed: its package, those that it can find from there, and what the arguments name
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";

const isFile = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
/** It has the home of the user in it, or is like `/tmp`. */
const isCommon = (dir: string): boolean => (homedir() + "/").startsWith(dir.replace(/\/?$/, "/")) || (statSync(dir).mode & 0o1002) === 0o1002;

function above(path: string): string[] {
  return path === "/" ? [] : [dirname(path), ...above(dirname(path))];
}

function linksIn(modules: string): string[] {
  return readdirSync(modules, { withFileTypes: true }).flatMap(entry => {
    const path = modules + "/" + entry.name;
    if (entry.isSymbolicLink()) return isFile(path + "/package.json") ? [realpathSync(path)] : [];
    return entry.isDirectory() && entry.name.startsWith("@") ? linksIn(path) : [];
  });
}

/** For DOUGH_READS. Names that begin with a dot are left out, like `.env`, `.npmrc` and `.git`. A link is only followed from `node_modules` to a package, or to another `node_modules`. */
export function readableBy(program: string, args: string[] = []): string[] {
  const found = new Set<string>(), packages = new Set<string>();
  const real = realpathSync(program);
  packages.add(above(real).find(dir => isFile(dir + "/package.json") && !isCommon(dir)) ?? dirname(real));
  for (const path of args.map(arg => arg.slice(arg.indexOf("=") + 1)).filter(path => path.startsWith("/") && existsSync(path))) {
    if (statSync(path).isDirectory()) packages.add(realpathSync(path));
    else if (statSync(path).isFile()) found.add(path);
  }
  const isCovered = (path: string): boolean => [path, ...above(path)].some(tree => found.has(tree));
  for (const root of packages) {
    for (const dir of [root, ...above(root)].reverse()) {
      const modules = existsSync(dir + "/node_modules") ? realpathSync(dir + "/node_modules") : null;
      if (!isCovered(dir)) for (const name of ["package", "tsconfig", "jsconfig"]) if (isFile(`${dir}/${name}.json`)) found.add(`${dir}/${name}.json`);
      if (!modules?.endsWith("/node_modules") || isCovered(modules) || isCommon(modules)) continue;
      found.add(modules);
      for (const target of linksIn(modules)) packages.add(target);
    }
    if (isCovered(root) || isCommon(root)) continue;
    found.add(root + "/");
    for (const entry of readdirSync(root, { withFileTypes: true })) if (!entry.name.startsWith(".") && !entry.isSymbolicLink()) found.add(root + "/" + entry.name);
  }
  const all = [real, ...found].filter(path => !path.includes(":")), trees = all.filter(path => !path.endsWith("/"));
  const odd = Bun.spawnSync(["find", ...trees, "(", "-type", "p", "-o", "-type", "c", "-o", "-type", "b", ")", "-print", "-quit"]).stdout.toString();
  if (odd !== "") throw new Error("To read this would change it: " + odd.trim());
  return all;
}

if (import.meta.main) console.log(readableBy(process.argv[2], process.argv.slice(3)).join(":"));
