"use on demand";
"use among threads";
import { Prop } from "../ast/decl.ts";
import type { Jsx } from "../ast/expr.ts";
import { Span } from "../span.ts";

/**
 * `getTokenBeforeClosingBracket(node)` for `jsx`'s opening element: the last attribute, or else
 * the name. A fragment has neither, so its `<` is returned, but upstream never passes one.
 */
export function getTokenBeforeClosingBracket(jsx: Jsx): Span {
  const attribute = jsx.attrs().last(Prop);
  const name = jsx.tag();
  if (attribute !== null) return attribute.span();
  if (attribute === null && name !== null) return name.span();
  const opening = jsx.openingSpan();
  return Span.new(opening.start, (opening.start + 1) >>> 0);
}
