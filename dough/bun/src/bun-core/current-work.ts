"use on demand";
import { repeated } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { saturatingSubU64 } from "../../rust/integers.ts";
import { nanoseconds } from "../../rust/system.ts";
import { makeOnce } from "../../rust/threads.ts";
import { only } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { catchUp, u64 } from "dough";

/** By the names that an internal error of a build has for them. */
export const enum Step {
  Load = 1,
  BindModules,
  Check,
  Lower,
  LinkAndEmit,
}

/** The step that the build as a whole is at, and since when. */
const STEP_OF_BUILD: Bytes = repeated(0, 1);

const STEP_OF_BUILD_STARTED_AT: Lasting<u64[]> = only<u64>(0n);

function millisecondsNow(): u64 {
  makeOnce(START, 0, () => nanoseconds(true));
  catchUp();
  return new Wide(saturatingSubU64(nanoseconds(true), START[0]!) / 0xf4240n, 0n).low;
}

const START: Lasting<(u64 | null)[]> = only<u64 | null>(null);

/** The step that a build is at as a whole, on whichever threads. */
export function setStepOfBuild(step: Step | null): void {
  "use inline";
  const given = millisecondsNow();
  STEP_OF_BUILD_STARTED_AT[0] = given;
  const given2 = step ?? 0;
  STEP_OF_BUILD[0] = given2;
}
