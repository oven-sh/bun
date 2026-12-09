"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import type { FileWriter } from "../../../../sys/index.ts";

/** Who has one flushes it. */
export class BufWriter implements Value {
  constructor(
    readonly written: Inline<Pinned<Buf>>,
    public to: FileWriter,
  ) {}
}
