"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { OfExprExprAndUsize, OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";
import { type Call, type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import {
  type Declaration,
  DeclarationKind,
  Reference,
  type SemanticSymbol,
  declarationKind_586,
  declarationNameSpan,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, UnOp, VarKind } from "../../../sema/hir.ts";

/** `WELLKNOWN_GLOBALS`: the return type of the global function `name`. */
function returnTypeOfGlobal(name: Bytes): string | null {
  "use inline";
  let found: string | null = null;
  for (const item of FUNCTIONS) {
    if (isText(name, item)) {
      found = item;
      break;
    }
  }
  return found;
}

const FUNCTIONS: Lasting<string[]> = [
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
  "Object",
  "Function",
  "Array",
  "RegExp",
  "Date",
  "Promise",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "ArrayBuffer",
  "SharedArrayBuffer",
];

/** The same for `Intl.name`. */
function returnTypeOfIntl(name: Bytes): string | null {
  if (isText(name, "Collator")) return "Intl.Collator";
  if (isText(name, "DateTimeFormat")) return "Intl.DateTimeFormat";
  if (isText(name, "ListFormat")) return "Intl.ListFormat";
  if (isText(name, "NumberFormat")) return "Intl.NumberFormat";
  if (isText(name, "PluralRules")) return "Intl.PluralRules";
  if (isText(name, "RelativeTimeFormat")) return "Intl.RelativeTimeFormat";
  if (isText(name, "Segmenter")) return "Intl.Segmenter";
  return null;
}

/** True if `e` is an identifier that refers to a global variable the file doesn't declare. */
function isGlobalObject(e: Expr): boolean {
  const it = e.reference();
  return it !== null && it.symbol() === null && it.global() !== null;
}

/** `buildExpressionTypeProvider`, for a file. */
export class ExpressionTypes implements Value {
  constructor(
    /** The stack of expressions currently being evaluated. */
    readonly tracked: Inline<Pinned<Vec<Expr>>>,
    /** The lowest index in `tracked` of an expression that was reached again (a cycle) since the top one was pushed. */
    public lowestCycleIndex: usize | null,
    /**
     * The cached result for an expression at a given depth of `tracked`. Only cached if it doesn't depend on what else
     * was on the stack.
     */
    readonly known: Inline<Pinned<HashMap<[Expr, usize], string | null, typeof OfExprExprAndUsize>>>,
    /** True if a variable only ever has the value it's declared with. */
    readonly isNeverWritten: Inline<Pinned<IdMap<SemanticSymbol, boolean>>>,
  ) {}

  moved(): ExpressionTypes {
    return new ExpressionTypes(this.tracked.moved(), this.lowestCycleIndex, this.known.moved(), this.isNeverWritten.moved());
  }

  static default(): ExpressionTypes {
    "use inline";
    return new ExpressionTypes(
      /* tracked */ new Vec<Expr>(),
      /* lowestCycleIndex */ null,
      /* known */ HashMap.default2(OfExprExprAndUsize),
      /* isNeverWritten */ IdMap.default(() => HashMap.default2<u32, boolean, typeof ManualsOfU32>(ManualsOfU32)),
    );
  }

  getType(this: Pinned<ExpressionTypes>, node: Expr): string | null {
    const depth = this.tracked.length;
    if (!isSafeToRecurse(init())) return null;
    const all = this.tracked.all();
    const at = positionFrom(0, all.length, i => all[i].eq2(node));
    if (at !== null) {
      const lowestCycleIndex = this.lowestCycleIndex;
      this.lowestCycleIndex = lowestCycleIndex !== null ? Math.min(lowestCycleIndex, at) : at;
      return null;
    }
    const x = this.known.find([node, depth]);
    if (x !== null) {
      const known = this.known.rows.values.room[x];
      return known;
    }
    const before = this.lowestCycleIndex;
    this.lowestCycleIndex = null as usize | null;
    this.tracked.push(node);
    const result = this.compute(node);
    if (this.tracked.length > 0) this.tracked.pop();
    const lowestCycleIndex = this.lowestCycleIndex;
    if (lowestCycleIndex === null || lowestCycleIndex >= depth) {
      this.lowestCycleIndex = before;
      this.known.insert_2([node, depth], result);
    } else {
      const lowestCycleIndex = this.lowestCycleIndex;
      const y = before ?? this.lowestCycleIndex;
      this.lowestCycleIndex = orderOfOptions(y, lowestCycleIndex, (x, y) => orderOf(x, y)) < 0 ? y : lowestCycleIndex;
    }
    return result;
  }

  compute(this: Pinned<ExpressionTypes>, node: Expr): string | null {
    const kind = node.kind();
    matched: {
      let call: Call;
      switch (kind.kind) {
        case ExprKindTag.Array:
          return "Array";
        case ExprKindTag.Object:
          return "Object";
        case ExprKindTag.Fn:
        case ExprKindTag.Class:
          return "Function";
        case ExprKindTag.Regex:
          return "RegExp";
        case ExprKindTag.BigInt:
          return "BigInt";
        case ExprKindTag.Null:
          return "null";
        case ExprKindTag.String:
        case ExprKindTag.Template:
          return "String";
        case ExprKindTag.Number:
          return "Number";
        case ExprKindTag.True:
        case ExprKindTag.False:
          return "Boolean";
        case ExprKindTag.Ident: {
          const name = kind.value;
          return this.identifierType(node, name);
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) return this.getType(kind.right);
          return this.operatorType(kind.op, kind.left, kind.right);
        case ExprKindTag.Assign:
          if (kind.op === 255) return this.getType(kind.value);
          if (kind.op !== 255) {
            const op = kind.op as BinOp;
            return this.operatorType(op, kind.target, kind.value);
          }
          return null;
        case ExprKindTag.Unary: {
          const op = kind.op;
          const operand = kind.operand;
          switch (op) {
            case UnOp.Not:
            case UnOp.Delete:
              return "Boolean";
            case UnOp.Plus:
            case UnOp.PreInc:
            case UnOp.PreDec:
            case UnOp.PostInc:
            case UnOp.PostDec:
              return "Number";
            case UnOp.Minus:
            case UnOp.BitNot: {
              const argument = this.getType(operand);
              if (argument !== null && argument === "BigInt") return "BigInt";
              return argument !== null ? "Number" : null;
            }
            case UnOp.Typeof:
              return "String";
            default:
              return "undefined";
          }
          break matched;
        }
        case ExprKindTag.Call:
          call = kind.value;
          break;
        case ExprKindTag.New:
          call = kind.value;
          break;
        case ExprKindTag.TaggedTemplate:
          call = kind.value;
          break;
        case ExprKindTag.Cond: {
          const { yes, no } = kind;
          const consequent = this.getType(yes);
          const alternate = this.getType(no);
          return consequent !== null && consequent === alternate ? consequent : null;
        }
        default:
          return null;
      }
      const callee = call.callee();
      const calleeKind = callee.kind();
      if (calleeKind.kind === ExprKindTag.Ident) {
        const name = calleeKind.value;
        if (isGlobalObject(callee)) return returnTypeOfGlobal(name.bytes());
      }
      if (calleeKind.kind === ExprKindTag.Dot) {
        const { obj, name } = calleeKind;
        if (obj.isIdent("Intl") && isGlobalObject(obj)) return returnTypeOfIntl(name.bytes());
      }
      return null;
    }
  }

  identifierType(this: Pinned<ExpressionTypes>, node: Expr, name: Name): string | null {
    const reference = node.reference();
    if (reference === null) return null;
    const variable = reference.symbol();
    if (variable === null) {
      if (reference.global() === null) return null;
      const name2 = name.bytes();
      if (isText(name2, "undefined")) return "undefined";
      if (isText(name2, "NaN") || isText(name2, "Infinity")) return "Number";
      if (isText(name2, "Intl")) return "Object";
      return returnTypeOfGlobal(name2) !== null ? "Function" : null;
    }
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    let declarations: Lasting<Declaration[]> = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    const left = declarations;
    if (left.length > 0) declarations = subarray(left, 1);
    const declaration = left.length > 0 ? left[0] : null;
    const left2 = declarations;
    if (left2.length > 0) declarations = subarray(left2, 1);
    if (!(declaration !== null && left2.length === 0)) return null;
    const declarationKind = declarationKind_586(declaration);
    if (declarationKind === null) return null;
    if (declarationKind === DeclarationKind.Variable) {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode === null) return null;
      if (declarationNode.kind !== NodeKind.VarDecl) return null;
      const declarator = declarationNode.value;
      const init = declarator.init();
      if (init === null) return null;
      let isNeverWritten = declarator.varKind() === VarKind.Const;
      if (!isNeverWritten) {
        const to = this.isNeverWritten.ids.getOrInsertWithVec(variable.index, () => {
          const ofVariable = referenceList(variable.file).ofVariable(variable.index);
          const list = referenceList(variable.file).all.all();
          const found = ofVariable.every(item => {
            const it = new Reference(variable.file, list[item]);
            return it.isReadOnly() || declarationNameSpan(declaration)?.equals(it.span()) === true;
          });
          return found;
        });
        isNeverWritten = aimed(to);
      }
      if (isNeverWritten) return this.getType(init);
      return null;
    }
    if (declarationKind === DeclarationKind.FunctionName) return "Function";
    return null;
  }

  operatorType(this: Pinned<ExpressionTypes>, op: BinOp, left: Expr, right: Expr): string | null {
    switch (op) {
      case BinOp.Add: {
        const left2 = this.getType(left);
        const right2 = this.getType(right);
        if ((left2 !== null && left2 === "String") || (right2 !== null && right2 === "String")) return "String";
        if ((left2 !== null && left2 === "BigInt") || (right2 !== null && right2 === "BigInt")) return "BigInt";
        if (
          (right2 !== null && right2 === "Number") ||
          (left2 !== null && left2 === "Number" && right2 !== null && (right2 === "null" || right2 === "undefined"))
        )
          return "Number";
        if (right2 === null) return null;
        return "String";
      }
      case BinOp.EqEq:
      case BinOp.NotEq:
      case BinOp.EqEqEq:
      case BinOp.NotEqEq:
      case BinOp.Lt:
      case BinOp.Le:
      case BinOp.Gt:
      case BinOp.Ge:
      case BinOp.In:
      case BinOp.Instanceof:
        return "Boolean";
      case BinOp.Sub:
      case BinOp.Mul:
      case BinOp.Div:
      case BinOp.Rem:
      case BinOp.BitXor:
      case BinOp.Pow:
      case BinOp.BitAnd:
      case BinOp.BitOr: {
        const type2 = this.getType(left);
        const type3 = this.getType(right);
        if ((type2 !== null && type2 === "BigInt") || (type3 !== null && type3 === "BigInt")) return "BigInt";
        if (type2 === null && type3 === null) return null;
        return "Number";
      }
      case BinOp.Shl:
      case BinOp.Shr:
      case BinOp.UShr:
        return "Number";
      case BinOp.And:
      case BinOp.Or:
      case BinOp.Nullish: {
        const left2 = this.getType(left);
        const right2 = this.getType(right);
        return left2 !== null && left2 === right2 ? left2 : null;
      }
      default:
        return null;
    }
  }
}
