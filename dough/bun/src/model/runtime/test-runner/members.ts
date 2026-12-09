"use on demand";
import { OfRefData } from "../../../ahead.ts";
import type { Alone } from "./expect.ts";

export function dropAlone(alone: Alone): void {
  alone.note.drop(OfRefData);
}
