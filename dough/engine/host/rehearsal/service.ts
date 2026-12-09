"use dough";
import { Socket } from "../../../bun/net/socket.ts";
import { curiosity } from "../../index.ts";
import { sourcesRead } from "../loader.ts";
import { Clues } from "./clues.ts";
import { below, How, Lines, probing } from "./lines.ts";

export const mood = { isBad: false };

export function readSources(clues: Clues): void {
  for (const [path, source] of sourcesRead) if (!path.includes("/node_modules/")) clues.readText(source.text);
}

let shared: Lines | null = null;

export function answers(): Lines {
  if (shared !== null) return shared;
  const clues = new Clues();
  readSources(clues);
  return (shared = new Lines(clues));
}

export function howToAnswer(): How {
  return curiosity.isOn ? How.Probing : mood.isBad ? How.Some : How.Full;
}

/** Whether what has been asked for, and was never stored, is not there */
export function hasNothing(): boolean {
  return curiosity.isOn ? (probing.turn & 1) === 1 : below(3) === 0;
}

/** `value` in `size` bytes, the most significant first */
export function big(value: int, size: int): string {
  return size === 0 ? "" : big(Math.floor(value / 256), size - 1) + String.fromCharCode(value & 255);
}

export function bigAt(text: string, at: int, size: int): int {
  let value = 0;
  for (let i = at; i < Math.min(at + size, text.length); i++) value = value * 256 + text.charCodeAt(i);
  return value;
}

/** All text has a unit for each byte. */
export abstract class Service {
  expectsTls = false;

  constructor(protected readonly socket: Socket) {}

  /** How much of `text` has been dealt with */
  abstract serve(text: string): int;

  protected say(text: string): void {
    this.socket.out.addLatin1(text);
  }
}
