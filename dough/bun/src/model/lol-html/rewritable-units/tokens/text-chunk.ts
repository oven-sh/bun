"use on demand";
import type { Mutations } from "../mutations.ts";

export class TextChunk implements Value {
  constructor(
    readonly text: string,
    readonly mutations: Inline<Pinned<Mutations>>,
  ) {}
}
