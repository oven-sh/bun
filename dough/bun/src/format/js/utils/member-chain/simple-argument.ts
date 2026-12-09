"use on demand";
"use among threads";
import type { Bytes } from "../../../../../rust/bytes.ts";
import { Ref, isSomeAnd } from "../../../../../rust/core.ts";
import { allFrom } from "../../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../../rust/vec.ts";
import { containsChar } from "../../../../bun-core/string/immutable.ts";
import type { IrFormatterFormatter } from "../../../ir/formatter.ts";
import { stringWidth } from "../../../ir/width.ts";
import { unOpIsUpdate } from "../operators.ts";
import { type Flavor, flavorIsOxfmt } from "../../../options.ts";
import { Prop } from "../../../../lint/ast/decl.ts";
import { Expr, ExprKindTag, type Template } from "../../../../lint/ast/expr.ts";
import type { List } from "../../../../lint/ast/index.ts";
import { PropKind, UnOp } from "../../../../sema/hir.ts";

/**
 * A call argument that can be checked for being "simple": a literal, a name, or something small made of those. A chain
 * of calls with simple arguments is more likely to stay on one line.
 */
export class SimpleArgument implements Value {
  constructor(
    readonly first: Expr,
    readonly second: Flavor,
  ) {}

  static new(argument: Expr, f: Pinned<IrFormatterFormatter>): SimpleArgument {
    return new SimpleArgument(argument, f.options().flavor);
  }

  isSimple(): boolean {
    return isSimple(this.first, 0, this.second);
  }

  isSimpleWithDepth(depth: u8): boolean {
    return isSimple(this.first, depth, this.second);
  }
}

/** Up to five characters. oxfmt counts bytes, so to it `/[“”]/` is long. */
function isShortPattern(pattern: Bytes, flavor: Flavor): boolean {
  if (flavorIsOxfmt(flavor)) return pattern.length <= 5;
  return stringWidth(pattern) <= 5;
}

function isSimple(e: Expr, depth: u8, flavor: Flavor): boolean {
  if (depth >= 2) return false;
  // The expressions still to check. All of them are at the same depth as `e`: a chain of accesses and calls can be
  // long, and so can `a[b[c[..]]]`.
  const pending = pinned(new Vec<Expr>(64));
  let next: Expr | null = e;
  for (;;) {
    if (next === null) break;
    let e2: Expr = next;
    outer2: for (;;) {
      const kind = e2.kind();
      switch (kind.kind) {
        case ExprKindTag.Null:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.String:
        case ExprKindTag.Number:
        case ExprKindTag.BigInt:
        case ExprKindTag.This:
        case ExprKindTag.Ident:
        case ExprKindTag.PrivateIdentifier:
        case ExprKindTag.Super:
          break outer2;
        case ExprKindTag.Regex: {
          const regex = kind.value;
          if (isShortPattern(regex.pattern(), flavor)) break outer2;
          break;
        }
        case ExprKindTag.Template: {
          const template = kind.value;
          if (isSimpleTemplateLiteral(template, (depth + 1) & 255, flavor)) break outer2;
          break;
        }
        case ExprKindTag.Object: {
          const props = kind.value;
          const found = props.every(Prop, prop => {
            const kind = prop.kind();
            const holds =
              kind === PropKind.Shorthand
                ? true
                : kind === PropKind.Init
                  ? prop.key()?.isComputed() !== true && isSomeAnd(prop.value(), expr => isSimple(expr, (depth + 1) & 255, flavor))
                  : false;
            return holds;
          });
          if (found) break outer2;
          break;
        }
        case ExprKindTag.Array: {
          const elements = kind.value;
          const found = elements.every(Expr, element => {
            const kind = element.kind();
            return kind.kind === ExprKindTag.Missing || (kind.kind !== ExprKindTag.Spread && isSimple(element, (depth + 1) & 255, flavor));
          });
          if (found) break outer2;
          break;
        }
        case ExprKindTag.Unary: {
          if (kind.op === UnOp.Not || kind.op === UnOp.Minus || kind.op === UnOp.Plus || kind.op === UnOp.BitNot) {
            // In oxfmt `a++` is simple and `a.b++` isn't.
            e2 = kind.operand;
            continue;
          }
          const op = kind.op;
          const operand = kind.operand;
          if (unOpIsUpdate(op) && (!flavorIsOxfmt(flavor) || operand.kind().kind === ExprKindTag.Ident)) {
            e2 = operand;
            continue;
          }
          break;
        }
        case ExprKindTag.NonNull:
          e2 = kind.value;
          continue;
        case ExprKindTag.Dot:
          e2 = kind.obj;
          continue;
        case ExprKindTag.Index: {
          const { obj, index } = kind;
          pending.push(obj);
          e2 = index;
          continue;
        }
        case ExprKindTag.New: {
          const call = kind.value;
          if (areSimple(call.args(), depth, flavor)) {
            e2 = call.callee();
            continue;
          }
          break;
        }
        case ExprKindTag.Call: {
          const call = kind.value;
          if (areSimple(call.args(), depth, flavor)) {
            e2 = call.callee();
            continue;
          }
          break;
        }
        case ExprKindTag.ImportCall:
          if (areSimple(kind.args, depth, flavor)) break outer2;
          break;
      }
      return false;
    }
    next = pending.length > 0 ? pending.pop() : null;
  }
  return true;
}

/** A call's arguments: the deeper the call, the fewer it may have. */
function areSimple(arguments_: List<Expr>, depth: u8, flavor: Flavor): boolean {
  return arguments_.getLen(Expr) + depth <= 2 && arguments_.every(Expr, expr => isSimple(expr, (depth + 1) & 255, flavor));
}

/** No text of the template has a line break, and all substitutions are simple. */
function isSimpleTemplateLiteral(template: Template, depth: u8, flavor: Flavor): boolean {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
  const from = ref.value[0];
  const end = ref.value[1];
  const holds =
    allFrom(from, end, i => !containsChar(template.raw(i), 10)) &&
    template.getExprs().every(Expr, getExpr => !!isSimple(getExpr, depth, flavor));
  return holds;
}
