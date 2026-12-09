"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { joinedPieces } from "../../../rust/script.ts";
import { Pieces, addBytes, addText, addUnit, newPieces } from "../../../rust/texts.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { string_TextOf } from "../core/string.ts";
import { type JSValue, jsValueOf } from "./js-value.ts";
import { callCheckSlow } from "./top-exception-scope.ts";

export function stringBuilderInit(): Pieces {
  return newPieces();
}

export function stringBuilderAppendLatin1(self: Pieces, value: Bytes): Pieces {
  "use inline";
  addBytes(self, value);
  return self;
}

export function stringBuilderAppendString(self: Pieces, value: CoreString): Pieces {
  "use inline";
  addText(self, string_TextOf(value));
  return self;
}

export function stringBuilderAppendLchar(self: Pieces, value: u8): Pieces {
  "use inline";
  addUnit(self, value);
  return self;
}

export function stringBuilderAppendUchar(self: Pieces, value: u16): Pieces {
  "use inline";
  addUnit(self, value);
  return self;
}

export function stringBuilderToString(self: Ref<Pieces>): JSValue {
  "use inline";
  return callCheckSlow<JSValue>(() => jsValueOf(joinedPieces(self.value)));
}
