"use on demand";
import { u64 } from "dough";
import { fastRandom } from "../../core/util.ts";
import type { Wyhash } from "../../../wyhash/index.ts";

export type RandomState = u64;

export class DefaultHasher implements Value {
  constructor(readonly value: Inline<Pinned<Wyhash>>) {}
}

export function randomStateDefault(): RandomState {
  return fastRandom();
}
