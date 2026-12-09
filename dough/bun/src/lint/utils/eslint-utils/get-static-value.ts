"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned, roomy } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { crlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { pushWtf8 } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { type Key, KeyKindTag, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag, type Template } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import { nodeAsExpr, nodeAsStmt } from "../../ast/node.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import { global } from "../../linter/globals/index.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type Scope,
  type SemanticSymbol,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { MemberKind, builtinMember, builtinName, getMember, globalValue, setProperty } from "./builtins.ts";
import { assign, call, construct, iterate, sortedFlags, stringRaw } from "./calls.ts";
import { findVariableOf } from "./find-variable.ts";
import { binary, unary } from "./operators.ts";
import {
  MAX_LEN,
  type PropertyKey,
  PropertyKeyKind,
  type StaticValue,
  StaticValueKind,
  Stop,
  ThrownStaticValueStop,
  parseBigintDigits,
  staticValueAsStr,
  staticValueIsNullish,
  staticValueIsTruthy,
  staticValueString,
  staticValueString_U8s,
  staticValueToPrimitive,
  staticValueToPropertyKey,
  staticValueToString,
  staticValueTypeOf,
} from "./static-value.ts";
import { isAssignmentTarget } from "../estree-compat.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, Chain, ExprTag, PropKind, UnOp, VarKind } from "../../../sema/hir.ts";

/**
 * eslint-utils' `getStaticValue`: `expr`'s value, if it's known without running the program. `null` is upstream's
 * `null`, and `Some(StaticValue.Null)` is its `{ value: null }`.
 *
 * With a `scope`, identifiers are resolved: the standard library's global variables that the file doesn't shadow
 * (`undefined`, `Number`, `Symbol.iterator`, ..), and variables that are declared once with an initializer and never
 * written again. It doesn't matter which scope is passed, because an identifier is looked up from its own position.
 * Without a scope, an identifier has no static value.
 *
 * It only calls the functions that upstream calls, so `"a".repeat(2)` has no static value. Values that upstream
 * computes and this can't (a `bigint` beyond 128 bits, `new Date(0)`, `"é".normalize()`, a string of more than a
 * megabyte, ..) have none either.
 *
 * Upstream's `optional`, which marks the value as the `undefined` of a `?.` that short-circuited, is only used
 * internally. No rule reads it.
 */
export function getStaticValue(expr: Expr, scope: Scope | null): StaticValue | null {
  // ESTree has a pattern there, which has no value.
  // `JSXText`, and an element's name.
  switch (expr.tag()) {
    case ExprTag.Array:
    case ExprTag.Object:
    case ExprTag.Assign:
      if (isAssignmentTarget(expr)) return null;
      break;
    case ExprTag.String:
    case ExprTag.Ident:
    case ExprTag.Dot: {
      const expr2 = nodeAsExpr(expr.parent());
      const exprKind = expr2 !== null ? expr2.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx && expr.jsxContainerSpan() === null) return null;
      break;
    }
  }
  const evaluator = pinned(new Evaluator(scope !== null, new Vec<SemanticSymbol>(64)));
  const evaluatorEval = evaluator.eval(expr);
  if (evaluatorEval instanceof ThrownStaticValueStop) return null;
  return evaluatorEval;
}

class Evaluator implements Value {
  constructor(
    /** True if identifiers are resolved. */
    readonly resolves: boolean,
    /** The variables currently being evaluated. */
    readonly symbols: Inline<Pinned<Vec<SemanticSymbol>>>,
  ) {}

  eval(this: Pinned<Evaluator>, e: Expr): StaticValue | ThrownStaticValueStop {
    "use inline";
    const result = this.evalLink(e);
    if (result instanceof ThrownStaticValueStop) return result;
    return result[0];
  }

  /**
   * Evaluates the object of a member access or the callee of a call. ESTree wraps a parenthesized optional chain in
   * a `ChainExpression`, which is where `optional` ends.
   */
  evalObject(this: Pinned<Evaluator>, e: Expr): [StaticValue, boolean] | ThrownStaticValueStop {
    "use inline";
    const result = this.evalLink(e);
    if (result instanceof ThrownStaticValueStop) return result;
    const [value, isOptional] = result;
    return [value, isOptional && !e.isParenthesized()];
  }

  evalLink(this: Pinned<Evaluator>, e: Expr): [StaticValue, boolean] | ThrownStaticValueStop {
    if (!isSafeToRecurse(init())) return new ThrownStaticValueStop(Stop.Abort);
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Dot: {
        const result = this.member(e, kind.obj);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      case ExprKindTag.Index: {
        const result = this.member(e, kind.obj);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        const result = this.withCall(e, call);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      case ExprKindTag.NonNull: {
        const inner = kind.value;
        const result = this.evalObject(inner);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      default: {
        const result = this.evalOther(e);
        if (result instanceof ThrownStaticValueStop) return result;
        return [result, false];
      }
    }
  }

  evalOther(this: Pinned<Evaluator>, e: Expr): StaticValue | ThrownStaticValueStop {
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Null:
        return { kind: StaticValueKind.Null };
      case ExprKindTag.True:
        return { kind: StaticValueKind.Bool, value: true };
      case ExprKindTag.False:
        return { kind: StaticValueKind.Bool, value: false };
      case ExprKindTag.Number: {
        const n = kind.value;
        return { kind: StaticValueKind.Number, value: n };
      }
      case ExprKindTag.String: {
        const text = kind.value;
        return staticValueString_U8s(text.bytes());
      }
      case ExprKindTag.BigInt: {
        const all = e.text();
        const digits = pinned(new Buf());
        for (const item of all) {
          if (!(item !== ch("_") && item !== ch("n"))) continue;
          digits.push(item);
        }
        const result = parseBigintDigits(digits.bytes());
        if (result instanceof ThrownStaticValueStop) return result;
        if (result === null) return new ThrownStaticValueStop(Stop.Abort);
        return { kind: StaticValueKind.BigInt, value: result };
      }
      case ExprKindTag.Regex: {
        const regex = kind.value;
        // The parser has already validated it.
        const pattern: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Borrowed, value: regex.pattern() };
        const flags = sortedFlags(regex.flags());
        if (flags === null) return new ThrownStaticValueStop(Stop.NotStatic);
        return { kind: StaticValueKind.Regex, pattern, flags };
      }
      case ExprKindTag.Ident: {
        const result = this.identifier(e);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        const result = this.template(template);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        const result = this.taggedTemplate(call);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        const result = this.elements(elements);
        if (result instanceof ThrownStaticValueStop) return result;
        return { kind: StaticValueKind.Array, value: result };
      }
      case ExprKindTag.Object: {
        const result = this.object(e);
        if (result instanceof ThrownStaticValueStop) return result;
        return result;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        const callee = this.eval(call.callee());
        if (callee instanceof ThrownStaticValueStop) return callee;
        const args = this.elements(call.args());
        if (args instanceof ThrownStaticValueStop) return args;
        if (callee.kind === StaticValueKind.Builtin) {
          const function_ = callee.value;
          if (builtinMember(function_).kind === MemberKind.Call) {
            const construct2 = construct(function_, args.all());
            if (construct2 instanceof ThrownStaticValueStop) return construct2;
            return construct2;
          }
        }
        return new ThrownStaticValueStop(Stop.NotStatic);
      }
      case ExprKindTag.Unary: {
        const op = kind.op;
        switch (op) {
          case UnOp.Void:
            return { kind: StaticValueKind.Undefined };
          case UnOp.Minus:
          case UnOp.Plus:
          case UnOp.Not:
          case UnOp.BitNot:
          case UnOp.Typeof: {
            const left = this.eval(kind.operand) as StaticValue | ThrownStaticValueStop;
            if (left instanceof ThrownStaticValueStop) return left;
            const opUnary = unary(op, left);
            if (opUnary instanceof ThrownStaticValueStop) return opUnary;
            return opUnary;
          }
        }
        break;
      }
      case ExprKindTag.Binary: {
        const op = kind.op;
        switch (op) {
          case BinOp.In:
          case BinOp.Instanceof:
            return new ThrownStaticValueStop(Stop.NotStatic);
          case BinOp.Comma: {
            const left = this.eval(kind.right) as StaticValue | ThrownStaticValueStop;
            if (left instanceof ThrownStaticValueStop) return left;
            return left;
          }
          case BinOp.And:
          case BinOp.Or:
          case BinOp.Nullish: {
            const { left, right } = kind;
            const left2 = this.eval(left) as StaticValue | ThrownStaticValueStop;
            if (left2 instanceof ThrownStaticValueStop) return left2;
            const binOp = op as BinOp;
            const isDecided =
              binOp === BinOp.Or
                ? staticValueIsTruthy(left2)
                : binOp === BinOp.And
                  ? !staticValueIsTruthy(left2)
                  : !staticValueIsNullish(left2);
            if (isDecided) return left2;
            const eval2 = this.eval(right);
            if (eval2 instanceof ThrownStaticValueStop) return eval2;
            return eval2;
          }
          default: {
            const { left, right } = kind;
            const left2 = this.eval(left) as StaticValue | ThrownStaticValueStop;
            if (left2 instanceof ThrownStaticValueStop) return left2;
            const eval2 = this.eval(right);
            if (eval2 instanceof ThrownStaticValueStop) return eval2;
            const opBinary = binary(op, left2, eval2);
            if (opBinary instanceof ThrownStaticValueStop) return opBinary;
            return opBinary;
          }
        }
        break;
      }
      case ExprKindTag.Assign:
        if (kind.op === 255) {
          const left = this.eval(kind.value);
          if (left instanceof ThrownStaticValueStop) return left;
          return left;
        }
        break;
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind;
        const left = this.eval(test);
        if (left instanceof ThrownStaticValueStop) return left;
        if (staticValueIsTruthy(left)) {
          const eval2 = this.eval(yes);
          if (eval2 instanceof ThrownStaticValueStop) return eval2;
          return eval2;
        }
        const eval2 = this.eval(no);
        if (eval2 instanceof ThrownStaticValueStop) return eval2;
        return eval2;
      }
      case ExprKindTag.As: {
        const left = this.eval(kind.expr);
        if (left instanceof ThrownStaticValueStop) return left;
        return left;
      }
      case ExprKindTag.Satisfies: {
        const left = this.eval(kind.expr);
        if (left instanceof ThrownStaticValueStop) return left;
        return left;
      }
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        const left = this.eval(expr);
        if (left instanceof ThrownStaticValueStop) return left;
        return left;
      }
      case ExprKindTag.Instantiation: {
        const left = this.eval(kind.expr);
        if (left instanceof ThrownStaticValueStop) return left;
        return left;
      }
    }
    return new ThrownStaticValueStop(Stop.NotStatic);
  }

  /** Upstream's `getElementValues`: the elements of an array literal or the arguments of a call. */
  elements(this: Pinned<Evaluator>, list: List<Expr>): Pinned<Vec<StaticValue>> | ThrownStaticValueStop {
    const values = pinned(roomy<StaticValue>(list.getLen(Expr)));
    for (const element of list.each(Expr)) {
      const kind = element.kind();
      if (kind.kind === ExprKindTag.Missing) {
        values.push({ kind: StaticValueKind.Hole });
      } else if (kind.kind === ExprKindTag.Spread) {
        const spread = kind.value;
        const result = this.eval(spread);
        if (result instanceof ThrownStaticValueStop) return result;
        const iterate2 = iterate(result);
        if (iterate2 instanceof ThrownStaticValueStop) return iterate2;
        values.add(iterate2.all());
      } else {
        const result = this.eval(element);
        if (result instanceof ThrownStaticValueStop) return result;
        values.push(result);
      }
    }
    return values;
  }

  identifier(this: Pinned<Evaluator>, e: Expr): StaticValue | ThrownStaticValueStop {
    if (!this.resolves) return new ThrownStaticValueStop(Stop.NotStatic);
    const symbol = findVariableOf(e);
    if (symbol === null) {
      const ident = e.asIdent();
      const name = ident !== null ? ident.bytes() : NOTHING;
      const value = globalValue(name);
      if (value !== null && global(e.file, name) !== null) return value;
      return new ThrownStaticValueStop(Stop.NotStatic);
    }
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    let declarations: Lasting<Declaration[]> = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
    const left = declarations;
    if (left.length > 0) declarations = subarray(left, 1);
    const leftDeclaration = left.length > 0 ? left[0] : null;
    const left2 = declarations;
    if (left2.length > 0) declarations = subarray(left2, 1);
    if (!(leftDeclaration !== null && leftDeclaration.kind === DeclarationTag.Var && left2.length === 0))
      return new ThrownStaticValueStop(Stop.NotStatic);
    const pat = leftDeclaration.value;
    const parent = pat.parent();
    if (parent.kind !== NodeKind.VarDecl) return new ThrownStaticValueStop(Stop.NotStatic);
    const declaration = parent.value;
    const stmt = nodeAsStmt(declaration.parent());
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (
      !(stmtKind !== null && stmtKind.kind === StmtKindTag.Var) ||
      (declaration.varKind() !== VarKind.Const && !isEffectivelyConst(symbol))
    )
      return new ThrownStaticValueStop(Stop.NotStatic);
    const init = declaration.init();
    if (init === null) return new ThrownStaticValueStop(Stop.NotStatic);
    // Upstream recurses until the stack overflows, and catches that.
    if (this.symbols.all().some(other => other.eq(symbol))) return new ThrownStaticValueStop(Stop.Abort);
    this.symbols.push(symbol);
    let e2: ThrownStaticValueStop;
    let staticValue: StaticValue | ThrownStaticValueStop;
    tried: {
      failed: {
        const value = this.eval(init);
        if (value instanceof ThrownStaticValueStop) {
          e2 = value;
          break failed;
        }
        if (staticValueTypeOf(value) === "object" && value.kind !== StaticValueKind.Null) {
          const hasMutationInProperty = this.hasMutationInProperty(symbol);
          if (hasMutationInProperty instanceof ThrownStaticValueStop) {
            e2 = hasMutationInProperty;
            break failed;
          }
          if (hasMutationInProperty) {
            e2 = new ThrownStaticValueStop(Stop.NotStatic);
            break failed;
          }
        }
        staticValue = value;
        break tried;
      }
      staticValue = e2;
    }
    if (this.symbols.length > 0) this.symbols.pop();
    if (staticValue instanceof ThrownStaticValueStop) return staticValue;
    return staticValue;
  }

  /**
   * Upstream's `hasMutationInProperty`: true if a property of the variable is assigned to, or a mutating array
   * method is called on it.
   */
  hasMutationInProperty(this: Pinned<Evaluator>, symbol: SemanticSymbol): boolean | ThrownStaticValueStop {
    const all = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    for (const item of all) {
      const reference = new Reference(symbol.file, list[item]);
      const node = reference.expr();
      if (node === null) continue;
      let node2 = node;
      for (;;) {
        const parent = nodeAsExpr(node2.parent());
        if (parent === null) break;
        const tag = parent.tag();
        if (!(tag === ExprTag.Dot || tag === ExprTag.Index)) break;
        node2 = parent;
      }
      const parent = nodeAsExpr(node2.parent());
      if (parent === null) continue;
      const kind = parent.kind();
      switch (kind.kind) {
        case ExprKindTag.Assign:
          if (kind.target.eq2(node2) && !isAssignmentTarget(parent)) return true;
          break;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return true;
          break;
        case ExprKindTag.Call: {
          const call = kind.value;
          if (call.callee().eq2(node2)) {
            const name = this.memberName(node2);
            if (name instanceof ThrownStaticValueStop) {
              if (name instanceof ThrownStaticValueStop && name.error === Stop.NotStatic) continue;
              return new ThrownStaticValueStop(Stop.Abort);
            }
            const str = staticValueAsStr(name);
            if (
              str !== null &&
              (isText(str, "copyWithin") ||
                isText(str, "fill") ||
                isText(str, "pop") ||
                isText(str, "push") ||
                isText(str, "reverse") ||
                isText(str, "shift") ||
                isText(str, "sort") ||
                isText(str, "splice") ||
                isText(str, "unshift"))
            )
              return true;
            continue;
          }
          break;
        }
      }
    }
    return false;
  }

  /** Upstream's `getStaticPropertyNameValue` for a member access. */
  memberName(this: Pinned<Evaluator>, member: Expr): StaticValue | ThrownStaticValueStop {
    const kind = member.kind();
    if (kind.kind === ExprKindTag.Dot) {
      const name = kind.name;
      if (!startsWithText(name.bytes(), "#")) return staticValueString_U8s(name.bytes());
    }
    if (kind.kind === ExprKindTag.Index) {
      const result = this.eval(kind.index);
      if (result instanceof ThrownStaticValueStop) return result;
      return result;
    }
    return new ThrownStaticValueStop(Stop.NotStatic);
  }

  /** Upstream's `getStaticPropertyNameValue` for an object literal's property. */
  keyName(this: Pinned<Evaluator>, key: Key): PropertyKey | ThrownStaticValueStop {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Computed) {
      const staticValue2 = this.eval(kind.value);
      if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
      const propertyKey = staticValueToPropertyKey(staticValue2);
      if (propertyKey instanceof ThrownStaticValueStop) return propertyKey;
      return propertyKey;
    }
    if (kind.kind === KeyKindTag.Private) return new ThrownStaticValueStop(Stop.NotStatic);
    const name = key.getName();
    if (name === null) return new ThrownStaticValueStop(Stop.NotStatic);
    return { kind: PropertyKeyKind.String, value: { kind: CowKind.Borrowed, value: name.bytes() } };
  }

  member(this: Pinned<Evaluator>, e: Expr, obj: Expr): [StaticValue, boolean] | ThrownStaticValueStop {
    const dot = e.asDot();
    if (dot !== null && startsWithText(dot[1].bytes(), "#")) return new ThrownStaticValueStop(Stop.NotStatic);
    const result = this.evalObject(obj);
    if (result instanceof ThrownStaticValueStop) return result;
    const [object, isOptional] = result;
    if (staticValueIsNullish(object) && (isOptional || e.isOptional())) return SHORT_CIRCUITED();
    const staticValue2 = this.memberName(e);
    if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
    const key = staticValueToPropertyKey(staticValue2);
    if (key instanceof ThrownStaticValueStop) return key;
    const objectMember = getMember(object, key);
    if (objectMember instanceof ThrownStaticValueStop) return objectMember;
    return [objectMember, false];
  }

  withCall(this: Pinned<Evaluator>, e: Expr, call_: Call): [StaticValue, boolean] | ThrownStaticValueStop {
    const callee = call_.callee();
    const args = this.elements(call_.args());
    if (args instanceof ThrownStaticValueStop) return args;
    // ESTree wraps the callee of `(a?.b)()` in a `ChainExpression`, so it isn't a member access.
    const isChain = callee.isParenthesized() && callee.chain() !== Chain.No;
    const obj = callee.object();
    let function_: StaticValue;
    let this_: StaticValue;
    if (obj !== null && !isChain) {
      const dot = callee.asDot();
      if (dot !== null && startsWithText(dot[1].bytes(), "#")) return new ThrownStaticValueStop(Stop.NotStatic);
      const evalObject = this.evalObject(obj);
      if (evalObject instanceof ThrownStaticValueStop) return evalObject;
      const [object, isOptional] = evalObject;
      if (staticValueIsNullish(object) && (isOptional || e.isOptional())) return SHORT_CIRCUITED();
      const staticValue2 = this.memberName(callee);
      if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
      const key = staticValueToPropertyKey(staticValue2);
      if (key instanceof ThrownStaticValueStop) return key;
      const objectMember = getMember(object, key);
      if (objectMember instanceof ThrownStaticValueStop) return objectMember;
      function_ = objectMember;
      this_ = object;
    } else {
      const function_2 = this.eval(callee);
      if (function_2 instanceof ThrownStaticValueStop) return function_2;
      if (staticValueIsNullish(function_2) && e.isOptional()) return SHORT_CIRCUITED();
      function_ = function_2;
      this_ = { kind: StaticValueKind.Undefined };
    }
    if (function_.kind !== StaticValueKind.Builtin) return new ThrownStaticValueStop(Stop.NotStatic);
    const function2 = function_.value;
    const member2 = builtinMember(function2);
    if (member2.kind === MemberKind.Call) {
      const function_ = call(function2, this_, args.all());
      if (function_ instanceof ThrownStaticValueStop) return function_;
      return [function_, false];
    }
    if (member2.kind === MemberKind.PassThrough) {
      const all = args.all();
      const staticValues = args.all();
      return [0 < staticValues.length ? staticValues[0] : { kind: StaticValueKind.Undefined }, false];
    }
    return new ThrownStaticValueStop(Stop.NotStatic);
  }

  object(this: Pinned<Evaluator>, e: Expr): StaticValue | ThrownStaticValueStop {
    const props = e.asObject();
    if (props === null) return new ThrownStaticValueStop(Stop.NotStatic);
    const properties = pinned(roomy<[PropertyKey, StaticValue]>(props.getLen(Prop)));
    for (const prop of props.each(Prop)) {
      const value = prop.value();
      if (value === null) return new ThrownStaticValueStop(Stop.NotStatic);
      switch (prop.kind()) {
        case PropKind.Init:
        case PropKind.Shorthand:
        case PropKind.Method: {
          const key = prop.key();
          if (key === null) return new ThrownStaticValueStop(Stop.NotStatic);
          const key2 = this.keyName(key);
          if (key2 instanceof ThrownStaticValueStop) return key2;
          const eval2 = this.eval(value);
          if (eval2 instanceof ThrownStaticValueStop) return eval2;
          const property = setProperty(properties, key2, eval2);
          if (property instanceof ThrownStaticValueStop) return property;
          break;
        }
        case PropKind.Spread: {
          const result = this.eval(value);
          if (result instanceof ThrownStaticValueStop) return result;
          const propertiesAssign = assign(properties, result);
          if (propertiesAssign instanceof ThrownStaticValueStop) return propertiesAssign;
          break;
        }
        default:
          return new ThrownStaticValueStop(Stop.NotStatic);
      }
    }
    return { kind: StaticValueKind.Object, value: properties };
  }

  template(this: Pinned<Evaluator>, template: Template): StaticValue | ThrownStaticValueStop {
    const text = template.asStatic();
    if (text !== null) return staticValueString_U8s(text.bytes());
    const values = this.elements(template.getExprs());
    if (values instanceof ThrownStaticValueStop) return values;
    const text2 = pinned(new Buf());
    const end = template.quasiCount();
    for (let i = 0; i < end; i++) {
      const cooked = template.cooked(i);
      if (cooked === null) return new ThrownStaticValueStop(Stop.Abort);
      pushWtf8(text2, cooked.bytes());
      if (i < values.length) {
        const staticValue2 = staticValueToPrimitive(values.room[i]);
        if (staticValue2 instanceof ThrownStaticValueStop) return staticValue2;
        const cow = staticValueToString(staticValue2);
        if (cow instanceof ThrownStaticValueStop) return cow;
        pushWtf8(text2, cowDeref_U8s(cow));
      }
      if (text2.length > MAX_LEN) return new ThrownStaticValueStop(Stop.Abort);
    }
    return staticValueString(text2);
  }

  taggedTemplate(this: Pinned<Evaluator>, call: Call): StaticValue | ThrownStaticValueStop {
    const tag = this.eval(call.callee());
    if (tag instanceof ThrownStaticValueStop) return tag;
    const callTemplate = call.template();
    const exprKind = callTemplate !== null ? callTemplate.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Template)) return new ThrownStaticValueStop(Stop.NotStatic);
    const template = exprKind.value;
    const values = this.elements(template.getExprs());
    if (values instanceof ThrownStaticValueStop) return values;
    if (!(tag.kind === StaticValueKind.Builtin && builtinName(tag.value) === "String.raw"))
      return new ThrownStaticValueStop(Stop.NotStatic);
    const end = template.quasiCount();
    const raw = pinned(new Vec<Cow<Bytes, Pinned<Buf>>>());
    raw.reserve(end);
    for (let i = 0; i < end; i++) raw.push(crlfAsLf(template.raw(i)));
    const stringRaw2 = stringRaw(raw.all(), values.all());
    if (stringRaw2 instanceof ThrownStaticValueStop) return stringRaw2;
    return stringRaw2;
  }
}

function SHORT_CIRCUITED(): [StaticValue, boolean] {
  return [{ kind: StaticValueKind.Undefined }, true];
}

/** Upstream's `isEffectivelyConst`: the variable is only written by its initializer. */
function isEffectivelyConst(symbol: SemanticSymbol): boolean {
  let initializers: i32 = 0;
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  for (const item of all) {
    const reference = new Reference(symbol.file, list[item]);
    if (reference.isInit()) initializers = (initializers + 1) | 0;
    else if (!reference.isReadOnly()) return false;
  }
  return initializers === 1;
}
