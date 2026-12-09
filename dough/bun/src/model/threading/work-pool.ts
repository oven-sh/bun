"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import type { File } from "../../sys/file.ts";

export function go(context: [Bytes, true], function_: (a: [Bytes, true]) => void): void {
  function_(context);
}

export function go_FileFile(context: Pinned<File>, function_: (a: Pinned<File>) => void): void {
  "use inline";
  function_(context);
}
