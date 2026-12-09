"use on demand";
import { persistCompileCache } from "../../../rust/testing.ts";

export function persistNow(): void {
  persistCompileCache();
}
