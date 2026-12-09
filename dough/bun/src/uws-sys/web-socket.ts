"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import type { Opcode } from "../websocket/frame.ts";

export const enum EventKind {
  Open,
  Message,
  Drain,
  Ping,
  Pong,
  Close,
}
export type Event =
  | { readonly kind: EventKind.Open }
  | { readonly kind: EventKind.Message; readonly first: Bytes; readonly second: Opcode }
  | { readonly kind: EventKind.Drain }
  | { readonly kind: EventKind.Ping; readonly value: Bytes }
  | { readonly kind: EventKind.Pong; readonly value: Bytes }
  | { readonly kind: EventKind.Close };
