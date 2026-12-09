"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";

export abstract class AsRef {
  abstract asRef(): Bytes;
}
