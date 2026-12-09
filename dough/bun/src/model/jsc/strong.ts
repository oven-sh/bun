"use on demand";
import { Ref } from "../../../rust/core.ts";
import { JSVALUE_ZERO, type JSValue } from "./js-value.ts";

export function implSet(self: Gc<Ref<JSValue>> | null, value: JSValue): void {
  self!.value = value;
}

export function implClear(self: Gc<Ref<JSValue>> | null): void {
  self!.value = JSVALUE_ZERO;
}
