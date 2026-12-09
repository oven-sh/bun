"use on demand";
import { fillSlot, held, newWrapper, onceCollected, setHeld, slotOf } from "../../../../rust/script.ts";
import { ParkedBuild } from "../../../ahead.ts";
import { type JSValue, jsValueAny, jsValueOf } from "../../jsc/js-value.ts";
import { RefPtr } from "../../../ptr/index.ts";

class NativePromiseContextClaim {
  constructor(public context: unknown) {}
}

export function Bun__NativePromiseContext__create(context: unknown, tag: u8, held: JSValue): JSValue {
  const cell = newWrapper(null, 0x7fffffff, 1, 0);
  const claim: NativePromiseContextClaim | null = new NativePromiseContextClaim(context);
  if (tag === 11) {
    onceCollected(cell, () => {
      const left = claim.context;
      if (left !== null) {
        RefPtr.fromRaw(left as ParkedBuild | null).drop(ParkedBuild);
        return;
      }
    });
  }
  setHeld(cell, claim);
  fillSlot(cell, 0, jsValueAny(held));
  return jsValueOf(cell);
}

export function Bun__NativePromiseContext__take(cell: JSValue): unknown {
  "use inline";
  const held2 = held(jsValueAny(cell));
  const old = (held2 as NativePromiseContextClaim | null)!.context;
  (held2 as NativePromiseContextClaim | null)!.context = null;
  return old;
}

export function Bun__NativePromiseContext__takeHeld(cell: JSValue): JSValue {
  "use inline";
  const held = slotOf(jsValueAny(cell), 0);
  fillSlot(jsValueAny(cell), 0, undefined);
  return jsValueOf(held);
}
