"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { ch } from "dough";

/** The length of the JSON, the JSON, the text. */
export const FORMAT: u32 = 30;

/** A first byte of the call's result, in addition to those in `wire.rs`. It means `Unformatted.Message`. */
export const MESSAGE: u8 = ch("7");

/** Why Prettier didn't return formatted text. */
export const enum UnformattedKind {
  /** The project has no `prettier`. */
  NotInstalled,
  /** With `looksAtStdin`: the `error.message` of the error that `prettier.format` threw. */
  Message,
  /** The thrown error, formatted like `handleError` in Prettier's CLI. */
  Thrown,
}
export type Unformatted =
  | { readonly kind: UnformattedKind.NotInstalled }
  | { readonly kind: UnformattedKind.Message; readonly value: Pinned<Buf> }
  | { readonly kind: UnformattedKind.Thrown; readonly value: Pinned<Buf> };

export function unformattedFrom(thrown: Pinned<Buf>): Unformatted {
  return { kind: UnformattedKind.Thrown, value: thrown };
}

export class ThrownUnformatted {
  constructor(readonly error: Unformatted) {}
}
