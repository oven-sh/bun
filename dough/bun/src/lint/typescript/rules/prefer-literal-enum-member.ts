"use on demand";
"use among threads";
import { type Bytes, isSame, startsWithText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type Enum, EnumMember } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On, PRESETS_STRICT } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { getStaticStringValue } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, Chain, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require all enum members to be literal values. */
export class PreferLiteralEnumMember implements Value {
  constructor(readonly allowBitwiseExpressions: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("prefer-literal-enum-member", Kind.Suggestion).withPresets(PRESETS_STRICT);
  }

  static get ON(): Pinned<On> {
    return On.new().enumMembers();
  }

  isAllowedInitializer(declaration: Enum, initializer: Expr): boolean {
    const operands = pinned(new Vec<[Expr, boolean]>(128));
    operands.push([initializer, false]);
    // Operands still to check, each with a flag for being part of a bitwise computation.
    while (operands.length > 0) {
      const [e, isPartOfBitwiseComputation] = operands.pop();
      // `C = B` isn't allowed, but `C = A | B` is.
      if (isPartOfBitwiseComputation && isSelfEnumMember(declaration, e)) continue;
      const kind = e.kind();
      switch (kind.kind) {
        case ExprKindTag.String:
        case ExprKindTag.Number:
        case ExprKindTag.BigInt:
        case ExprKindTag.True:
        case ExprKindTag.False:
        case ExprKindTag.Null:
        case ExprKindTag.Regex:
          continue;
        case ExprKindTag.Template:
          if (!kind.value.getExprs().isEmpty(Expr)) return false;
          continue;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Minus || kind.op === UnOp.Plus) {
            const operand = kind.operand;
            operands.push([operand, isPartOfBitwiseComputation]);
            continue;
          }
          if (kind.op === UnOp.BitNot) {
            const operand = kind.operand;
            operands.push([operand, true]);
            if (!this.allowBitwiseExpressions) return false;
            continue;
          }
          break;
        case ExprKindTag.Binary:
          switch (kind.op) {
            case BinOp.BitAnd:
            case BinOp.BitXor:
            case BinOp.Shl:
            case BinOp.Shr:
            case BinOp.UShr:
            case BinOp.BitOr: {
              const { left, right } = kind;
              operands.push([left, true]);
              operands.push([right, true]);
              if (!this.allowBitwiseExpressions) return false;
              continue;
            }
          }
          break;
      }
      return false;
    }
    return true;
  }

  static new(options: Lasting<Json[]>): PreferLiteralEnumMember {
    "use inline";
    return new PreferLiteralEnumMember(objectBoolOr(optionsObject(options, 0), "allowBitwiseExpressions", false));
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<PreferLiteralEnumMember>>): void {
    const initializer = member.init();
    if (initializer === null) return;
    const memberParent = member.parent();
    if (memberParent.kind !== NodeKind.Stmt) return;
    const parent = memberParent.value;
    const kind = parent.kind();
    if (kind.kind !== StmtKindTag.Enum) return;
    const declaration = kind.value;
    if (this.isAllowedInitializer(declaration, initializer)) return;
    const key = member.key();
    if (key === null) return;
    // oxlint reports the whole member.
    const gone = pinned(
      cx.report(
        cx.base.file.language.isOxlint ? member.span() : key.innerSpan(cx.base.file),
        this.allowBitwiseExpressions ? NOT_LITERAL_OR_BITWISE_EXPRESSION : NOT_LITERAL,
      ),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NOT_LITERAL: Message = Message.new("notLiteral", "Explicit enum value must only be a literal value (string or number).");

const NOT_LITERAL_OR_BITWISE_EXPRESSION: Message = Message.new(
  "notLiteralOrBitwiseExpression",
  "Explicit enum value must only be a literal value (string or number) or a bitwise expression.",
);

function isSelfEnumMember(declaration: Enum, e: Expr): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      const name2 = name.bytes();
      let found: boolean = false;
      for (const member of declaration.members().each(EnumMember)) {
        const f = (member: EnumMember): Bytes | null => {
          const key = member.key();
          if (key === null) return null;
          const name = key.getName();
          if (name === null) return null;
          return name.bytes();
        };
        const memberF = f(member);
        if (memberF === null) continue;
        if (isSame(memberF, name2)) {
          found = true;
          break;
        }
      }
      return found;
    }
    case ExprKindTag.Dot:
      if (kind.chain === Chain.No) {
        const { obj, name } = kind;
        if (!(obj.asIdent()?.eq2(declaration.getName().name) === true && !startsWithText(name.bytes(), "#"))) return false;
        const name2 = name.bytes();
        let found: boolean = false;
        for (const member of declaration.members().each(EnumMember)) {
          const f = (member: EnumMember): Bytes | null => {
            const key = member.key();
            if (key === null) return null;
            const name = key.getName();
            if (name === null) return null;
            return name.bytes();
          };
          const memberF = f(member);
          if (memberF === null) continue;
          if (isSame(memberF, name2)) {
            found = true;
            break;
          }
        }
        return found;
      }
      break;
    case ExprKindTag.Index:
      if (kind.chain === Chain.No) {
        const { obj, index } = kind;
        if (obj.asIdent()?.eq2(declaration.getName().name) === true) {
          const kind = index.kind();
          if (kind.kind === ExprKindTag.Ident) {
            const name = kind.value;
            const name2 = name.bytes();
            let found: boolean = false;
            for (const member of declaration.members().each(EnumMember)) {
              const f = (member: EnumMember): Bytes | null => {
                const key = member.key();
                if (key === null) return null;
                const name = key.getName();
                if (name === null) return null;
                return name.bytes();
              };
              const memberF = f(member);
              if (memberF === null) continue;
              if (isSame(memberF, name2)) {
                found = true;
                break;
              }
            }
            return found;
          }
          const name2 = getStaticStringValue(index);
          if (name2 === null) return false;
          if (cowDeref_U8s(name2).length === 0) return false;
          const name = cowDeref_U8s(name2);
          let found: boolean = false;
          for (const member of declaration.members().each(EnumMember)) {
            const f = (member: EnumMember): Bytes | null => {
              const key = member.key();
              if (key === null) return null;
              const name = key.getName();
              if (name === null) return null;
              return name.bytes();
            };
            const memberF = f(member);
            if (memberF === null) continue;
            if (isSame(memberF, name)) {
              found = true;
              break;
            }
          }
          return found;
        }
      }
      break;
  }
  return false;
}
