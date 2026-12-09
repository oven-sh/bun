"use on demand";
import { storeRefFromBump } from "../ahead.ts";
import type { Class } from "../ast/g.ts";
import type { Log } from "../ast/index.ts";

export function appendTo(it: Log, other: Log): void {
  if (it.msgs.length !== 0 || it.warnings > 0 || it.errors > 0) {
    other.msgs.add(it.msgs.all());
    it.msgs.length = 0;
    const old = it.warnings;
    it.warnings = 0;
    other.warnings = (other.warnings + old) >>> 0;
    const oldErrors = it.errors;
    it.errors = 0;
    other.errors = (other.errors + oldErrors) >>> 0;
  }
  if (it.lineColumnTracker !== null) it.lineColumnTracker = null;
}

export function stored<T>(value: T): T {
  return storeRefFromBump<T>(value);
}

export function stored_GClass(value: Pinned<Class>): Pinned<Class> {
  return storeRefFromBump<Pinned<Class>>(value.copy());
}
