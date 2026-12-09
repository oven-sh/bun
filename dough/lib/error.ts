import { $allowStack, $askAfter, $askedIn, $stackIsLow, $stackLeft } from "./primitives.ts";

export class Error {
  name = "Error";
  constructor(public message: string = "") {}

  toString(): string {
    return this.message === "" || this.name === "" ? this.name + this.message : this.name + ": " + this.message;
  }
}

export class TypeError extends Error {
  constructor(message: string = "") {
    super(message);
    this.name = "TypeError";
  }
}

export class RangeError extends Error {
  constructor(message: string = "") {
    super(message);
    this.name = "RangeError";
  }
}

export class SyntaxError extends Error {
  constructor(message: string = "") {
    super(message);
    this.name = "SyntaxError";
  }
}

export class SuppressedError extends Error {
  constructor(
    public error: unknown,
    public suppressed: unknown,
    message: string = "",
  ) {
    super(message);
    this.name = "SuppressedError";
  }
}

export function $suppressed(error: unknown, suppressed: unknown): unknown {
  return new SuppressedError(error, suppressed);
}

function overflowed(): never {
  "use cold";
  throw new RangeError("Maximum call stack size exceeded.");
}

export function stackGuard(): void {
  if ($stackIsLow(0)) overflowed();
}

/** Until `stackGuard` throws */
export function roomOnStack(): u32 {
  return $stackLeft();
}

/** How deep `stackGuard` lets the thread go from now on */
export function allowStack(bytes: u32): void {
  $allowStack(bytes);
}

/** The stack is low, or the thread has run for as long as `askAfter` has said. */
export function isAsked(): boolean {
  "use inline";
  return $stackIsLow(1);
}

/** 0: never */
export function askAfter(ms: u32): void {
  $askAfter(ms);
}

/** What was running when the time was up. 1: woven code. 2: the program. 0: an addition, or a library of the system. */
export function askedIn(): u32 {
  return $askedIn();
}

/** Further than what has passed `stackGuard` gets before it calls something else that is guarded */
export function isBeyondGuard(): boolean {
  "use inline";
  return $stackIsLow(16384);
}

/** For what must not be interrupted just because it is called from deep down. */
export function isFarTooDeep(): boolean {
  "use inline";
  return $stackIsLow(32 << 20);
}
