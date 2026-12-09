"use on demand";
import type { Bytes } from "../../../../../rust/bytes.ts";
import type { ContentType, Mutations } from "../mutations.ts";

export class EndTag implements Value {
  constructor(
    public name: Bytes,
    public raw: Bytes | null,
    readonly mutations: Inline<Pinned<Mutations>>,
  ) {}

  before(this: Pinned<EndTag>, content: string, how: ContentType): void {
    this.mutations.addBefore(content, how);
  }
}
