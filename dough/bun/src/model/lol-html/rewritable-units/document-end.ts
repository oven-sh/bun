"use on demand";
import { Buf } from "../../../../rust/buf.ts";

export class DocumentEnd implements Value {
  constructor(readonly added: Inline<Pinned<Buf>>) {}
}
