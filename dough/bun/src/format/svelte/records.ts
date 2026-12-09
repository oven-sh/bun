"use on demand";
"use among threads";
import type { SyntaxError } from "../syntax-error.ts";

export class ThrownOptionSyntaxErrorSyntaxError implements Value {
  constructor(readonly error: SyntaxError | null) {}
}
