"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { Ref } from "../../../../rust/core.ts";
import { callInternal, itemsOf } from "../../../../rust/script.ts";
import { TestFailure } from "../../../ahead.ts";
import { utf8BytesSlice } from "../../../bun-core/string/index.ts";
import { type JSValue, jsValueAny } from "../../jsc/js-value.ts";
import { stringTaken } from "../../outside.ts";

export function recordLogMessage(slot: Ref<Pinned<TestFailure> | null>, thrown: JSValue): void {
  const parts = itemsOf(callInternal("partsOfLogMessage", [jsValueAny(thrown)]));
  if (parts.length === 0) return;
  const add = (to: Pinned<Buf>, i: usize): void => {
    to.add(utf8BytesSlice(stringTaken(parts[i]).toUtf8()));
  };
  if (slot.value === null) slot.value = TestFailure.default();
  const failure = slot.value;
  if (failure.name.length === 0) add(failure.name, 0);
  if (failure.message.length === 0) add(failure.message, 1);
  if (failure.body.length !== 0) failure.body.push(10);
  add(failure.body, 2);
  failure.body.push(10);
}
