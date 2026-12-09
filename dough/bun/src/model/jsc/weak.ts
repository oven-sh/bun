"use on demand";
import { JSVALUE_ZERO, type JSValue } from "./js-value.ts";

export function weakDefault(): JSValue {
  return JSVALUE_ZERO;
}

export function weakGet(self: JSValue): JSValue | null {
  return !self.isEmpty() ? self : null;
}
