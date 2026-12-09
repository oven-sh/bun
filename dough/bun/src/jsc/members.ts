"use on demand";
import { type BindgenPinned, PinnedKind } from "./bindgen.ts";

export function dropBindgenPinned(pinned: BindgenPinned): void {
  if (pinned.kind === PinnedKind.Buffer) pinned.value.drop();
}
