"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import type { Mutations } from "../mutations.ts";

export class Doctype implements Value {
  constructor(
    readonly raw: Bytes,
    readonly mutations: Inline<Pinned<Mutations>>,
  ) {}
}
