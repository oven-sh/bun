"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { indexWindow } from "../../../rust/structure.ts";
import { pinned } from "../../../rust/vec.ts";
import { StructuralIndex } from "../../parsers/json-index.ts";

export function StructuralIndexNew(contents: Bytes): StructuralIndex {
  "use inline";
  const it = pinned(StructuralIndex.withProducer(contents, false));
  it.win.become(indexWindow(it.win.capacity()));
  return it.moved();
}
