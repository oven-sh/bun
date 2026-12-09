"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";

export const enum TargetImageForm {
  Absolute,
  PositionIndependent,
}

export class RejectedOptionWord implements Value {
  constructor(
    readonly word: Pinned<Buf>,
    readonly sentence: Pinned<Buf>,
  ) {}
}

export class ThrownRejectedOptionWord {
  constructor(readonly error: RejectedOptionWord) {}
}
