"use dough";
import * as path from "typed:path/win32";
import { text } from "./path-arguments.ts";

export const sep = "\\", delimiter = ";";

export function isAbsolute(a) {
  return path.isAbsolute(text("path", a));
}

export function normalize(a) {
  return path.normalize(text("path", a));
}

export function join(...all) {
  all.forEach((it, i) => text(`paths[${i}]`, it));
  return path.join(...all);
}

export function resolve(...all) {
  all.forEach((it, i) => text(`paths[${i}]`, it));
  return path.resolve(...all);
}

export function relative(from, to) {
  return path.relative(text("from", from), text("to", to));
}

export function dirname(a) {
  return path.dirname(text("path", a));
}

export function basename(a, suffix) {
  return suffix === undefined ? path.basename(text("path", a)) : path.basename(text("path", a), text("ext", suffix));
}

export function extname(a) {
  return path.extname(text("path", a));
}

export function toNamespacedPath(a) {
  return typeof a === "string" ? path.toNamespacedPath(a) : a;
}

export function parse(a) {
  const { root, dir, base, ext, name } = path.parse(text("path", a));
  return { root, dir, base, ext, name };
}

export function format(parts) {
  if (typeof parts !== "object" || parts === null) text("pathObject", parts, "object");
  return path.format(parts);
}
