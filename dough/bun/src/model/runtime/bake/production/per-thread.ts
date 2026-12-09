"use on demand";
import type { Any } from "../../../../../../bun/rust/script.ts";
import { callInternal, functionOf, stringified } from "../../../../../rust/script.ts";
import type { CoreString } from "../../../../bun-core/string/index.ts";
import { ofText } from "../../../core/string.ts";
import { modelOutsideStringGiven } from "../../../outside.ts";
import { BakeProdLoad, BakeProdResolve } from "../../../../runtime/bake/production/ffi.ts";
import type { PerThreadPerThread } from "../../../../runtime/bake/production/per-thread.ts";

export function BakeGlobalObject__attachPerThreadData(built: Pinned<PerThreadPerThread> | null): void {
  const text = (it: Any): CoreString => ofText(stringified(it));
  const resolve = functionOf(given => modelOutsideStringGiven(BakeProdResolve(text(given[0]), text(given[1]))));
  const load = functionOf(given => {
    const stringString = BakeProdLoad(built, text(given[0]));
    return !stringString.isDead() ? modelOutsideStringGiven(stringString) : undefined;
  });
  if (built !== null) callInternal("serveModulesOfApp", [resolve, load]);
}
