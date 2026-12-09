"use on demand";
import type { File } from "../sys/file.ts";

export class SendFile implements Value {
  constructor(
    readonly file: Inline<Pinned<File>>,
    readonly contentSize: usize,
  ) {}
}
