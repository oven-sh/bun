import { $pathAsked as $textAsked, $pushAsked, $spreadAsked } from "./asked.ts";

export const sep = "/";
export const delimiter = ":";

function tidy(path: string, keepsAbove: boolean): string {
  const parts: string[] = [];
  check(path.isWellFormed());
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop();
    else if (keepsAbove) parts.push(part);
  }
  return parts.join("/");
}

export function isAbsolute($path: string): boolean {
  return $path.startsWith("/");
}

export function normalize($path: string): string {
  if ($path === "") return ".";
  const inner = tidy($path, !isAbsolute($path)), end = $path.endsWith("/") ? "/" : "";
  if (inner === "") return isAbsolute($path) ? "/" : "." + end;
  return (isAbsolute($path) ? "/" : "") + inner + end;
}

export function join(...$paths: string[]): string {
  return normalize($paths.filter(part => part !== "").join("/"));
}

export function resolve(...$paths: string[]): string {
  let all = "";
  for (let i = $paths.length - 1; i >= 0 && !isAbsolute(all); i--) if ($paths[i] !== "") all = $paths[i] + "/" + all;
  return "/" + tidy(isAbsolute(all) ? all : process.cwd() + "/" + all, false);
}

export function relative($from: string, $to: string): string {
  const a = resolve($from).split("/").filter(part => part !== ""), b = resolve($to).split("/").filter(part => part !== "");
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}

function endOfName(path: string): int {
  let end = path.length;
  check(path.isWellFormed());
  while (end > 0 && path.charCodeAt(end - 1) === 47) end--;
  return end;
}

export function dirname($path: string): string {
  const cut = $path.lastIndexOf("/", endOfName($path) - 1);
  if (cut < 1 || endOfName($path) === 0) return isAbsolute($path) ? "/" : ".";
  return cut === 1 && isAbsolute($path) ? "//" : $path.slice(0, cut);
}

export function basename($path: string, $ext: string = ""): string {
  check($ext.isWellFormed());
  if ($ext !== "" && $ext === $path) return "";
  const end = endOfName($path), start = end === 0 ? 0 : $path.lastIndexOf("/", end - 1) + 1, name = $path.slice(start, end);
  if ($ext.length <= $path.length && $ext.length > name.length && $ext.endsWith(name)) return $path.slice(start);
  return $ext !== "" && name !== $ext && name.endsWith($ext) ? name.slice(0, name.length - $ext.length) : name;
}

export function extname($path: string): string {
  const name = basename($path), dot = name.lastIndexOf(".");
  return dot < 1 || name === ".." ? "" : name.slice(dot);
}

export interface ParsedPath {
  root: string;
  dir: string;
  base: string;
  ext: string;
  name: string;
}

export function parse($path: string): $Placed<ParsedPath> {
  const root = isAbsolute($path) ? "/" : "", base = basename($path), ext = extname($path), cut = $path.lastIndexOf("/", endOfName($path) - 1);
  return { root, dir: cut > 0 ? $path.slice(0, cut) : root, base, ext, name: base.slice(0, base.length - ext.length) };
}

export function format(parts): string {
  const text = (key): string => (key in parts ? (parts[key] ?? "") : "");
  const ext = text("ext"), dir = text("dir") || text("root"), base = text("base") || text("name") + (ext === "" || ext.startsWith(".") ? ext : "." + ext);
  check(dir.isWellFormed() && base.isWellFormed());
  return dir === "" ? base : dir === text("root") ? dir + base : dir + "/" + base;
}

export function toNamespacedPath<T>(path: T): T {
  return path;
}

export * as posix from "./node-path.ts";
