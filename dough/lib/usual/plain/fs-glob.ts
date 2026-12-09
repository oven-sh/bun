"use dough";
import { matchesGlob } from "node:path/glob";
import { basename, isAbsolute, join, resolve } from "typed:path";
import { Dirent, lstatSync, pathOf, readdirSync, statSync } from "./fs-sync.ts";

function expanded(pattern) {
  const open = pattern.indexOf("{"), parts = [];
  let depth = 0, from = open + 1;
  for (let i = open; open >= 0 && i < pattern.length; i++) {
    if (pattern[i] === "{") depth++;
    if ((pattern[i] === "," && depth === 1) || (pattern[i] === "}" && --depth === 0)) parts.push(pattern.slice(from, i)), (from = i + 1);
    if (depth === 0) return parts.length < 2 ? [pattern] : parts.flatMap(part => expanded(pattern.slice(0, open) + part + pattern.slice(i + 1)));
  }
  return [pattern];
}

const isPlain = part => ![..."*?[]{}!(\\"].some(c => part.includes(c));

export function globSync(patterns, options) {
  const cwd = resolve(options?.cwd === undefined ? "." : pathOf(options.cwd, "cwd")), found = new Map(), { exclude, withFileTypes } = options ?? {};
  const entryFor = (path, it) => new Dirent(basename(resolve(cwd, path)), it.isDirectory() ? 2 : it.isSymbolicLink() ? 3 : 1, resolve(cwd, path, ".."));
  const nameOf = path => path.slice(path.lastIndexOf("/") + 1), says = (path, it, text) => exclude(withFileTypes ? entryFor(path, it) : text);
  /** A function is asked about what two stars stand for, and about where the search goes on. */
  const isOut = (path, it, isStarred, goesOn) =>
    typeof exclude !== "function" ? exclude?.some(each => matchesGlob(path, each)) : (isStarred && says(path, it, nameOf(path))) || (goesOn && isDirectory(path, it) && says(path, it, path));
  const list = path => {
    try {
      return readdirSync(resolve(cwd, path), { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const isDirectory = (path, it) => it.isDirectory() || (it.isSymbolicLink() && statSync(resolve(cwd, path), { throwIfNoEntry: false })?.isDirectory());
  const walk = (path, it, parts, isStarred) => {
    const [part, ...rest] = parts;
    if (part === undefined || (part === "" && isDirectory(path, it))) return void found.set(path, it);
    if (part === "" || !isDirectory(path, it)) return;
    if (isPlain(part)) {
      const next = join(path, part), there = lstatSync(resolve(cwd, next), { throwIfNoEntry: false });
      return void (there && !isOut(next, there, isStarred, rest.length > 0) && walk(next, there, rest));
    }
    if (part === "**") walk(path, it, rest, !(isStarred && rest[0] && matchesGlob(nameOf(path), rest[0])));
    for (const each of list(path)) {
      const next = join(path, each.name);
      if ((each.name[0] === "." && part[0] !== ".") || (part !== "**" && !matchesGlob(each.name, part)) || isOut(next, each, isStarred || part === "**", rest.length > 0 || part === "**")) continue;
      if (part !== "**") walk(next, each, rest);
      else if (each.isDirectory()) walk(next, each, parts, true);
      else if (rest.length === 0) found.set(next, each);
    }
  };
  for (const pattern of [patterns].flat().flatMap(expanded)) {
    if (join(pattern) === "." && !pattern.includes("**")) continue;
    const root = isAbsolute(pattern) ? "/" : ".";
    walk(root, lstatSync(resolve(cwd, root)), pattern.split("/").filter((part, i, all) => part !== "" || (i > 0 && i === all.length - 1)));
  }
  return [...found].map(([path, it]) => (withFileTypes ? entryFor(path, it) : path));
}

export function glob(patterns, options, done) {
  if (typeof options === "function") (done = options), (options = undefined);
  $$offThread(() => globSync(patterns, options)).then(all => done(null, all), done);
}

export async function* globbing(patterns, options) {
  yield* await $$offThread(() => globSync(patterns, options));
}
