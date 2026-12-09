"use on demand";
import { Ref } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import type { FileRow } from "../../../aot/modules/graph.ts";
import type { LinkUnit } from "../link/unit.ts";

export function extendFromBoxes(
  list: Pinned<Vec<Pinned<FileRow>>>,
  boxes: Pinned<Vec<Pinned<FileRow>>>,
  given: (a: usize, b: (a: usize) => void) => void,
): void {
  "use inline";
  for (const boxe of boxes.all()) list.push(boxe);
}

export function extendFromBoxes_LinkUnit(
  list: Pinned<Vec<LinkUnit>>,
  boxes: Pinned<Vec<Gc<Ref<LinkUnit>>>>,
  given: (a: usize, b: (a: usize) => void) => void,
): void {
  "use inline";
  for (const boxe of boxes.all()) list.push(boxe.value);
}
