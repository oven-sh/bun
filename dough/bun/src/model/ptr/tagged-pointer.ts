"use on demand";
import { deadSocketTagUnionMember } from "../../ptr/index.ts";

export class Tagged {
  constructor(
    readonly first: unknown,
    readonly second: u16,
  ) {}
}

export function taggedPtrUnionInit<Type, U extends number>(ptr: Type | null, tag: () => U): Tagged | null {
  return new Tagged(ptr, tag());
}

export function taggedPtrUnionInit2(ptr: true | null): Tagged | null {
  return new Tagged(null, deadSocketTagUnionMember());
}

export function taggedPtrUnionFrom(ptr: unknown | null): Tagged | null {
  return ptr! as Tagged | null;
}

export function taggedPtrUnionPtr(self: Tagged | null): unknown {
  return self;
}

export function taggedPtrUnionIs<U extends number>(self: Tagged | null, tag: () => U): boolean {
  return self!.second === tag();
}

export function taggedPtrUnionAsUnchecked<Type>(self: Tagged | null): Type | null {
  return self!.first as Type | null;
}
