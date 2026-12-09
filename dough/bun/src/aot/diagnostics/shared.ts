"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Stage } from "../../codegen/aot-schema-interface.ts";
import { Category } from "../../sema/messages.ts";

export const enum Severity {
  Error,
  Warning,
  Note,
}

export function severityCategory(self: Severity): Category {
  "use inline";
  if (self === Severity.Error) return Category.Error;
  return Category.Warning;
}

export class InternalError implements Value {
  constructor(
    readonly stage: Stage,
    readonly message: Inline<Pinned<Buf>>,
  ) {}
}

export class ThrownInternalError {
  constructor(readonly error: Pinned<InternalError>) {}
}
