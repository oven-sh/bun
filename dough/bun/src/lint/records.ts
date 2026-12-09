"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec } from "../../rust/vec.ts";
import { u64 } from "dough";
import type { SyntaxError } from "./languages.ts";

export class Room24U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 24>) {}
}

export class ThrownU8s {
  constructor(readonly error: Bytes) {}
}

export class ThrownVecLanguagesSyntaxError {
  constructor(readonly error: Pinned<Vec<SyntaxError>>) {}
}
