"use on demand";
import { Buf } from "../../../rust/buf.ts";

export class Output implements Value {
  constructor(
    public first: Pinned<Buf>,
    readonly second: usize,
  ) {}

  static spareCapacity(vec: Pinned<Buf>, most: usize): Output {
    return new Output(vec, most);
  }
}
