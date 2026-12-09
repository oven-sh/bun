"use on demand";
import { dropBindgenPinnedBytes } from "../../common/members.ts";
import { type Input, InputKind } from "./node-zip-binding.ts";

export function dropNodeZipBindingInput(input: Input): void {
  if (input.kind === InputKind.Bytes) dropBindgenPinnedBytes(input.value);
}
