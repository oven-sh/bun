"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { callInternal, isUndefined, property, stringified } from "../../../rust/script.ts";
import { narrowUnits } from "../../../rust/texts.ts";
import { latin1, letters } from "dough";

function requestText(it: Any): Bytes {
  "use inline";
  return narrowUnits(stringified(it)) ?? NOTHING;
}

export function requestUrl(self: Any): Bytes {
  "use inline";
  return requestText(property(self, latin1(letters("url"))));
}

export function requestMethod(self: Any): Bytes {
  "use inline";
  return requestText(property(self, latin1(letters("method"))));
}

export function requestParameter(self: Any, given: u16): Bytes {
  "use inline";
  return requestText(property(self, latin1(letters("parameter"))));
}

export function requestHeader(self: Any, name: Bytes): Bytes | null {
  "use inline";
  const found = callInternal("fieldOfPage", [self, latin1(name)]);
  return !isUndefined(found) ? requestText(found) : null;
}
