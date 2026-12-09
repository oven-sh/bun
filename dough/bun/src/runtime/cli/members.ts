"use on demand";
import { pinned } from "../../../rust/vec.ts";
import { Room9Usize } from "./records.ts";

export function filled9Usize(x: usize): Lasting<usize[]> {
  "use inline";
  return pinned(new Room9Usize(new Array<usize>(9).fill(x))).all;
}
