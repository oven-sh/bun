import { $stackIsLow } from "../primitives.ts";

export declare class Error {
  name: string;
  message: string;
  stack: string | undefined;
  cause: unknown;
  constructor(message?: string, options?: { readonly cause: unknown });
  toString(): string;
}

export declare class TypeError extends Error {}
export declare class RangeError extends Error {}
export declare class SyntaxError extends Error {}

export declare class SuppressedError extends Error {
  error: unknown;
  suppressed: unknown;
  constructor(error: unknown, suppressed: unknown, message?: string);
}

export function $suppressed(error: unknown, suppressed: unknown): unknown {
  return new SuppressedError(error, suppressed, "An error was suppressed during disposal");
}

function overflowed(): never {
  "use cold";
  throw $H.rangeError("Maximum call stack size exceeded.");
}

export function stackGuard(): void {
  if ($stackIsLow(0)) overflowed();
}
