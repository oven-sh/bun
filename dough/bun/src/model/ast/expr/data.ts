"use on demand";
import type { Class } from "../../../ast/g.ts";
import { stored, stored_GClass } from "../../ast.ts";

export function append<T>(value: T): T {
  return stored<T>(value);
}

export function append_GClass(value: Pinned<Class>): Pinned<Class> {
  return stored_GClass(value);
}
