"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { FileId } from "../../../sema/program.ts";

export class LinkUnit implements Value {
  constructor(
    readonly file: FileId,
    readonly text: Pinned<Buf>,
    readonly cuts: Pinned<Buf>,
    readonly isLeftOut: boolean,
    readonly isRefused: boolean,
    readonly isAsWritten: boolean,
  ) {}
}
