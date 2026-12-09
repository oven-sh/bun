"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import type { Step } from "../../bun-core/current-work.ts";
import type { Checked } from "../../sema/check/errors.ts";

export function workingOn_CheckedFn(given: Step, given2: Bytes, work: () => Pinned<Checked>): Checked {
  return work().moved();
}

export function workingOn<R>(given: Step, given2: Bytes, work: () => R): R {
  return work();
}
