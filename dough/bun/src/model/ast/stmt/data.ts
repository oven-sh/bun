"use on demand";
import { stored } from "../../ast.ts";

export function append<T>(value: T): T {
  return stored<T>(value);
}
