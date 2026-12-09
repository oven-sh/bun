"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { Ref } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec } from "../../../rust/vec.ts";
import { JSVALUE_UNDEFINED, type JSValue, jsValueAny } from "./js-value.ts";

export class CallFrame implements Value {
  constructor(readonly arguments_: Pinned<Vec<JSValue>>) {}

  argument(i: usize): JSValue {
    "use inline";
    return i < this.arguments_.length ? this.arguments_.room[i] : JSVALUE_UNDEFINED;
  }
}

export function called(host: (a: true | null, b: Gc<Ref<CallFrame>> | null) => JSValue, arguments_: Pinned<Vec<JSValue>>): Any {
  "use inline";
  return jsValueAny(host(true, boxed(new CallFrame(arguments_))));
}
