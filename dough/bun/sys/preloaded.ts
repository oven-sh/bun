"use dough";
// Functions of libc that are no system calls, where LD_PRELOAD has put others in their place: nucleus/README.md, "Foreign code"
import { isWithThreads } from "dough";

export class Found {
  constructor(
    /** What the function has returned */
    readonly status: i32,
    readonly errno: i32,
    /** Each `struct sockaddr`, or else the host and the service */
    readonly parts: Uint8Array[],
  ) {}
}

export abstract class Seeker {
  abstract found(found: Found): void;
}

export abstract class Preloaded {
  abstract has(name: string): boolean;
  /** `hints`: flags, family, type and protocol, or nothing. Without a seeker it waits for the answer. */
  abstract addressesOf(host: string, port: u16 | null, hints: i32[], seeker: Seeker | null): Found | null;
  abstract nameOf(address: Uint8Array, seeker: Seeker): void;
  abstract contentsOf(path: string): Uint8Array | null;
  /** What is not there is empty. */
  abstract eachInterface(use: (name: Uint8Array, flags: u32, address: Uint8Array, mask: Uint8Array) => void): int;
}

/** Foreign code is not for where there are threads. */
/** A type of its own, so that the checker knows what can be meant */
export type Errand = (alone: Solitude) => void;

export class Solitude {
  /** If there is a way */
  seek(run: Errand): void {
    if (!isWithThreads()) this.enjoy(run);
  }

  private enjoy(run: Errand): void {
    "use alone";
    run(this);
  }
}

export const preloaded: { all: Preloaded | null; solitude: Solitude } = { all: null, solitude: new Solitude() };

export function inPlaceOf(name: string): Preloaded | null {
  const all = preloaded.all;
  return all !== null && all.has(name) ? all : null;
}
