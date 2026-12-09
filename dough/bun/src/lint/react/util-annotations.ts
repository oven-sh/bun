"use on demand";
"use among threads";
import { stripPrefix } from "../../../rust/buf.ts";
import { isText } from "../../../rust/bytes.ts";
import { type Func, Param } from "../ast/decl.ts";
import { type Iter, slice } from "../ast/index.ts";
import { PatTag } from "../ast/pat.ts";
import type { File } from "../runner.ts";
import type { Span } from "../span.ts";
import { nextToken } from "../tokens/index.ts";

/**
 * `tokens[0].value === "props" || tokens[1].value === "props"`, where `tokens` are the first two
 * tokens of a node that starts at `start` and has more than two.
 */
export function isProps(file: File, start: u32): boolean {
  const first = nextToken(file.hir.text, start);
  const second = nextToken(file.hir.text, first.end);
  // The `value` of a `PrivateIdentifier` has no `#`.
  const all: Lasting<Span[]> = [first, second];
  return all.some(x => {
    const tokenText = slice(file, x);
    return isText(stripPrefix(tokenText, "#") ?? tokenText, "props");
  });
}

/**
 * `isAnnotatedFunctionPropsDeclaration`. True if the first parameter has a type annotation and is
 * an object pattern or starts with `props`, which includes `...props` and `[props]`.
 */
export function isAnnotatedFunctionPropsDeclaration(func: Func): boolean {
  func.thisParam();
  const iterator = func.params().intoIter();
  const thisParam = func.thisParam();
  const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
  let found: Param | null = null;
  outer: {
    for (const param of params) {
      found = param;
      break outer;
    }
    for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
      found = next;
      break outer;
    }
  }
  if (found === null) return false;
  // A `TSParameterProperty` has no `typeAnnotation`.
  if (found.ty() === null || found.isParameterProperty()) return false;
  // The annotation of `...props: Props` belongs to the `RestElement`.
  if (found.isRest()) return isProps(func.file, found.span().start);
  const typeNode = found.pat();
  return typeNode.tag() === PatTag.Object || isProps(func.file, typeNode.span().start);
}
