"use on demand";
import { unreachable } from "../../../../../rust/core.ts";
import { ExpectPromise, SettledKind, flagsPromise_189, getValueOfSettled } from "../../../../ahead.ts";
import { capturedValueGetCached } from "../../../../codegen/generated-bindgen-bun-runtime.ts";
import type { JSValue } from "../../../jsc/js-value.ts";
import type { Matcher } from "../../../../runtime/test-runner/expect/matcher.ts";

export function received(it: Pinned<Matcher>): JSValue {
  const value = capturedValueGetCached(it.call.this_);
  const promise2 = flagsPromise_189(it.call.flags);
  const settled = it.call.settled;
  if (
    (value !== null && promise2 === ExpectPromise.None) ||
    (value !== null && promise2 === ExpectPromise.Resolves && settled.kind === SettledKind.Fulfilled) ||
    (value !== null && promise2 === ExpectPromise.Rejects && settled.kind === SettledKind.Rejected)
  ) {
    const value2 =
      value !== null && promise2 === ExpectPromise.None
        ? value
        : value !== null && promise2 === ExpectPromise.Resolves && settled.kind === SettledKind.Fulfilled
          ? getValueOfSettled(settled)
          : value !== null && promise2 === ExpectPromise.Rejects && settled.kind === SettledKind.Rejected
            ? getValueOfSettled(settled)
            : unreachable();
    return value2;
  }
  return it.received2();
}
