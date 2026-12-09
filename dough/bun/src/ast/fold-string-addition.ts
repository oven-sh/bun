"use on demand";
import { pinned, roomy } from "../../rust/vec.ts";
import {
  type EString,
  Template,
  type TemplateContents,
  TemplateContentsKind,
  TemplatePart,
  templateContentsCooked,
  templateContentsIsUtf8,
  templateContentsShallowClone,
} from "./e.ts";
import { DataKind, Expr, PrimitiveType, dataAsEString } from "./expr.ts";
import { storeRefAsPtr, storeRefGet } from "./nodes.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { len } from "../model/ast/e.ts";
import { append } from "../model/ast/expr/data.ts";

/** Links both ropes into the result (see `EString.push`); sound because shared strings are never ropes. */
function joinStrings(left: Pinned<EString>, right: Pinned<EString>): EString {
  const new_ = pinned(left.shallowClone());
  const rhs = append<Pinned<EString>>(right.shallowClone());
  new_.push(storeRefAsPtr<Pinned<EString>>(rhs)!);
  new_.preferTemplate = new_.preferTemplate || right.preferTemplate;
  return new_.moved();
}

/**
 * Concat two `TemplatePart` slices into the bump arena.
 * `TemplatePart` is POD-shaped (no Drop) but not `Copy` because
 * `EString` opted out; mirror `Template.fold`'s field-wise copy via
 * `shallowClone` instead of raw `copy_nonoverlapping`.
 */
function concatParts(a: Lasting<Pinned<TemplatePart>[]>, b: Lasting<Pinned<TemplatePart>[]>): Lasting<Pinned<TemplatePart>[]> {
  const v = pinned(roomy<Pinned<TemplatePart>>(a.length + b.length));
  for (const p of a) {
    // Field-wise copy (all fields structurally `Copy`).
    v.push(new TemplatePart(p.value, p.tailLoc, templateContentsShallowClone(p.tail)));
  }
  for (const p of b) v.push(new TemplatePart(p.value, p.tailLoc, templateContentsShallowClone(p.tail)));
  return v.all();
}

/**
 * Transforming the left operand into a string is not safe if it comes from a
 * nested AST node.
 */
export const enum FoldStringAdditionKind {
  /**
   * "x" + "y" -> "xy"
   * 1 + "y" -> "1y"
   */
  Normal,
  /**
   * a + "x" + "y" -> a + "xy"
   * a + 1 + "y" -> a + 1 + y
   */
  NestedLeft,
}

/**
 * NOTE: unlike esbuild's js_ast_helpers.FoldStringAddition, this does mutate
 * the input AST in the case of rope strings
 */
export function foldStringAddition(l: Expr, r: Expr, kind: FoldStringAdditionKind): Expr | null {
  // "See through" inline enum constants
  // TODO: implement foldAdditionPreProcess to fold some more things :)
  let lhs = l.unwrapInlined();
  let rhs = r.unwrapInlined();
  if (kind !== FoldStringAdditionKind.NestedLeft) {
    // See comment on `FoldStringAdditionKind` for examples
    const data = rhs.data;
    if (data.kind === DataKind.EString || data.kind === DataKind.ETemplate) {
      const str = lhs.toStringExprWithoutSideEffects();
      if (str !== null) lhs = str;
    }
  }
  // other constant-foldable ast nodes would have been converted to .e_string
  const data = lhs.data;
  if (data.kind === DataKind.EString) {
    const left = data.value;
    const str = rhs.toStringExprWithoutSideEffects();
    if (str !== null) rhs = str;
    if (storeRefAsPtr<Pinned<EString>>(left)!.isUtf8()) {
      // other constant-foldable ast nodes would have been converted to .e_string
      const data = rhs.data;
      if (data.kind === DataKind.EString) {
        const right = data.value;
        // "bar" + "baz" => "barbaz"
        if (storeRefAsPtr<Pinned<EString>>(right)!.isUtf8()) {
          return Expr.init(pinned(joinStrings(storeRefGet(left), storeRefGet(right))), lhs.loc, ownIntoDataStore);
        }
      } else if (data.kind === DataKind.ETemplate) {
        const right = data.value;
        // "bar" + `baz${bar}` => `barbaz${bar}`
        if (templateContentsIsUtf8(storeRefAsPtr<Pinned<Template>>(right)!.head)) {
          return Expr.init(
            pinned(
              new Template(null, storeRefAsPtr<Pinned<Template>>(right)!.parts, {
                kind: TemplateContentsKind.Cooked,
                value: joinStrings(storeRefGet(left), templateContentsCooked(storeRefAsPtr<Pinned<Template>>(right)!.head)),
              }),
            ),
            l.loc,
            ownIntoDataStore,
          );
        }
      }
      // "'x' + `y${z}`" => "`xy${z}`"
      const rhsData = rhs.data;
      if (rhsData.kind === DataKind.ETemplate) {
        // (intentionally empty)
        if (storeRefAsPtr<Pinned<Template>>(rhsData.value)!.tag === null) {
        }
      }
    }
    if (len(storeRefAsPtr<Pinned<EString>>(left)!) === 0 && rhs.knownPrimitive() === PrimitiveType.String) return rhs;
    return null;
  }
  if (data.kind === DataKind.ETemplate) {
    const left = data.value;
    // "`${x}` + 0" => "`${x}` + '0'"
    const str = rhs.toStringExprWithoutSideEffects();
    if (str !== null) rhs = str;
    if (storeRefAsPtr<Pinned<Template>>(left)!.tag === null) {
      // other constant-foldable ast nodes would have been converted to .e_string
      const data = rhs.data;
      if (data.kind === DataKind.EString) {
        const right = data.value;
        // `foo${bar}` + "baz" => `foo${bar}baz`
        if (storeRefAsPtr<Pinned<EString>>(right)!.isUtf8()) {
          // Mutation of this node is fine because it will be not
          // be shared by other places. Note that e_template will
          // be treated by enums as strings, but will not be
          // inlined unless they could be converted into
          // .e_string.
          // `parts` is `StoreSlice<T>` (arena-owned, mutable
          // provenance) — write through `partsMut()`.
          if (storeRefAsPtr<Pinned<Template>>(left)!.getParts().length !== 0) {
            const i = storeRefAsPtr<Pinned<Template>>(left)!.getParts().length - 1;
            const lastTail = storeRefAsPtr<Pinned<Template>>(left)!.getParts()[i].tail;
            if (templateContentsIsUtf8(lastTail)) {
              const newTail: TemplateContents = {
                kind: TemplateContentsKind.Cooked,
                value: joinStrings(templateContentsCooked(lastTail), storeRefGet(right)),
              };
              storeRefAsPtr<Pinned<Template>>(left)!.partsMut()[i].tail = newTail;
              return lhs;
            }
          } else if (templateContentsIsUtf8(storeRefAsPtr<Pinned<Template>>(left)!.head)) {
            const newHead = pinned(joinStrings(templateContentsCooked(storeRefAsPtr<Pinned<Template>>(left)!.head), storeRefGet(right)));
            const next: TemplateContents = { kind: TemplateContentsKind.Cooked, value: newHead };
            storeRefAsPtr<Pinned<Template>>(left)!.head = next;
            return lhs;
          }
        }
      } else if (data.kind === DataKind.ETemplate) {
        const right = data.value;
        // `foo${bar}` + `a${hi}b` => `foo${bar}a${hi}b`
        if (storeRefAsPtr<Pinned<Template>>(right)!.tag === null && templateContentsIsUtf8(storeRefAsPtr<Pinned<Template>>(right)!.head)) {
          if (storeRefAsPtr<Pinned<Template>>(left)!.getParts().length !== 0) {
            const i = storeRefAsPtr<Pinned<Template>>(left)!.getParts().length - 1;
            const lastTail = storeRefAsPtr<Pinned<Template>>(left)!.getParts()[i].tail;
            if (templateContentsIsUtf8(lastTail) && templateContentsIsUtf8(storeRefAsPtr<Pinned<Template>>(right)!.head)) {
              const newTail: TemplateContents = {
                kind: TemplateContentsKind.Cooked,
                value: joinStrings(templateContentsCooked(lastTail), templateContentsCooked(storeRefAsPtr<Pinned<Template>>(right)!.head)),
              };
              storeRefAsPtr<Pinned<Template>>(left)!.partsMut()[i].tail = newTail;
              const newParts =
                storeRefAsPtr<Pinned<Template>>(right)!.getParts().length === 0
                  ? storeRefAsPtr<Pinned<Template>>(left)!.parts
                  : concatParts(storeRefAsPtr<Pinned<Template>>(left)!.getParts(), storeRefAsPtr<Pinned<Template>>(right)!.getParts());
              storeRefAsPtr<Pinned<Template>>(left)!.parts = newParts;
              return lhs;
            }
          } else if (
            templateContentsIsUtf8(storeRefAsPtr<Pinned<Template>>(left)!.head) &&
            templateContentsIsUtf8(storeRefAsPtr<Pinned<Template>>(right)!.head)
          ) {
            const newHead = pinned(
              joinStrings(
                templateContentsCooked(storeRefAsPtr<Pinned<Template>>(left)!.head),
                templateContentsCooked(storeRefAsPtr<Pinned<Template>>(right)!.head),
              ),
            );
            const next: TemplateContents = { kind: TemplateContentsKind.Cooked, value: newHead };
            storeRefAsPtr<Pinned<Template>>(left)!.head = next;
            const nextParts = storeRefAsPtr<Pinned<Template>>(right)!.parts;
            storeRefAsPtr<Pinned<Template>>(left)!.parts = nextParts;
            return lhs;
          }
        }
      }
    }
  }
  const right = dataAsEString(rhs.data);
  if (right !== null) {
    if (len(storeRefAsPtr<Pinned<EString>>(right)!) === 0 && lhs.knownPrimitive() === PrimitiveType.String) return lhs;
  }
  return null;
}
