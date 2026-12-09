"use on demand";
import { only } from "../../rust/vec.ts";
import { getThreadCount } from "../model/core/util.ts";
import { canResolveBeneath } from "../model/sys/linux-syscall.ts";

export const POOL: Lasting<(true | null)[]> = only<true | null>(null);

export function create(): void {
  "use cold";
  getThreadCount();
  canResolveBeneath();
}
