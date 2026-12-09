import { unreachable } from "../rust/core.ts";
import { EString, TemplateContentsKind } from "./ast-e-2.ts";
import type { TemplateContents } from "./ast-e-2.ts";

/**
 * Write `parts` consecutively
 * into `dest` and return the written prefix as a mutable slice. Panics if
 * `sum(parts.len()) > dest.len()`.
 */
export function templateContentsCooked(templateContents: TemplateContents): EString {
  "use inline";
  if (templateContents.kind === TemplateContentsKind.Cooked) {
    const x = templateContents.value;
    return x;
  }
  unreachable();
}
