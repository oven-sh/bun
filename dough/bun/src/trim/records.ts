"use on demand";
import { u64 } from "dough";

export class Room8U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 8>) {}
}
