import * as strings from "../../bun/path/strings.ts";
import { Parsed } from "../../bun/path/strings.ts";
import { $pathAsked as $textAsked, $pushAsked, $spreadAsked } from "./asked.ts";

export const sep = "\\";
export const delimiter = ";";

export function isAbsolute($path: string): boolean {
  return strings.isAbsolute(true, $path);
}

export function normalize($path: string): string {
  return strings.normalize(true, $path);
}

export function join(...$paths: string[]): string {
  return strings.join(true, $paths.length, i => $paths[i]);
}

export function resolve(...$paths: string[]): string {
  return strings.resolve(true, $paths.length, i => $paths[i]);
}

export function relative($from: string, $to: string): string {
  return strings.relative(true, $from, $to);
}

export function dirname($path: string): string {
  return strings.dirname(true, $path);
}

export function basename($path: string, $ext?: string): string {
  return $ext === undefined ? strings.basename(true, $path) : strings.basenameWithout(true, $path, $ext);
}

export function extname($path: string): string {
  return strings.extname(true, $path);
}

export function toNamespacedPath(path: string): string {
  return strings.toNamespacedPathWindows(path);
}

export function parse($path: string): $Placed<{ root: string; dir: string; base: string; ext: string; name: string }> {
  return strings.parse(true, $path, (root, dir, base, ext, name) => ({ root, dir, base, ext, name }));
}

export function format(parts): string {
  const text = (name): string => (name in parts ? parts[name] : undefined) ?? "";
  return strings.format(true, new Parsed(text("root"), text("dir"), text("base"), text("ext"), text("name")));
}
