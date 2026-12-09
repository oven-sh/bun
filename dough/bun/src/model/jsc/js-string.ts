"use on demand";
import { stringified } from "../../../rust/script.ts";
import type { CoreString } from "../../bun-core/string/index.ts";
import { ofText } from "../core/string.ts";

export class JSStringView implements Value {
  constructor(readonly view: CoreString) {}
}

export function view(it: string): JSStringView {
  "use inline";
  const text = stringified(it);
  return new JSStringView(ofText(text));
}
