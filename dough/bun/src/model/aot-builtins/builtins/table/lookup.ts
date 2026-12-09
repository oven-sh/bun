"use on demand";
import { Ref } from "../../../../../rust/core.ts";
import { latin1 } from "dough";
import type { BuiltinName } from "../../../../codegen/aot-builtin-ids.ts";
import { FIRST_REGISTERED_SYMBOL_NAME, isSymbolName, textOfName } from "../../../../codegen/aot-builtin-table.ts";

export function pushComponent(text: Ref<string>, name: BuiltinName): void {
  let before: string;
  let after: string;
  if (name >= FIRST_REGISTERED_SYMBOL_NAME) {
    before = '[Symbol.for("';
    after = '")]';
  } else if (isSymbolName(name)) {
    before = "[Symbol.";
    after = "]";
  } else {
    before = text.value === "" ? "" : ".";
    after = "";
  }
  text.value += before;
  const bytes = textOfName(name);
  text.value += latin1(bytes);
  text.value += after;
}
