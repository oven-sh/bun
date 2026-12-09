"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import type { Mutations } from "../mutations.ts";

export class Comment implements Value {
  constructor(
    readonly text: Bytes,
    readonly raw: Bytes | null,
    readonly mutations: Inline<Pinned<Mutations>>,
  ) {}
}
