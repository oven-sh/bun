"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { FnBodyKind, KeyKindTag, Param, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind, getValueOfNode_2 } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  getInnerExpression,
  getInnerExpressionUnlessChain,
  getMemberExpr,
  isGlobalReference,
  staticPropertyName,
} from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { enclosingStatementList, outermostWrapperAndParent } from "../unicorn.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const METHODS: [string, string, string, string, string] = ["assign", "push", "unshift", "add", "set"];

const ON_TABLE_14: Lasting<string[]> = [METHODS[0], METHODS[1], METHODS[2], METHODS[3], METHODS[4]];

const ON_TABLE_14_BITS: Lasting<u32[]> = bitsOfNames(ON_TABLE_14);

/** Disallows mutating a variable immediately after initialization. */
export class NoImmediateMutation implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-immediate-mutation", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return NO_IMMEDIATE_MUTATION_ON;
  }

  static new(given: Lasting<Json[]>): NoImmediateMutation {
    return new NoImmediateMutation();
  }

  narrow(file: File): On {
    if (ON_TABLE_14_BITS.some(x => mentionsBit(file, x))) return NO_IMMEDIATE_MUTATION_ON.copy();
    return On.new().withExprs([ExprTag.Assign]);
  }

  onExpr(expr: Expr, cx: Pinned<Cx<NoImmediateMutation>>): void {
    // True if `expr` is a whole statement, apart from `as T` and the like, and the previous statement assigns a new
    // value of that kind to the mutated variable.
    const isInitialized = (variable: Name, initType: InitType): boolean => {
      const wrapperAndParent = outermostWrapperAndParent(expr);
      if (!(wrapperAndParent !== null && wrapperAndParent[1].kind === NodeKind.Stmt)) return false;
      const statement = getValueOfNode_2(wrapperAndParent[1]);
      if (statement.tag() !== StmtTag.Expr) return false;
      const statementList = enclosingStatementList(statement);
      const prevStmt = statementList !== null ? statementList.before(statement.span().start) : null;
      const name = prevStmt !== null ? getPrevDeclaration(prevStmt) : null;
      return name !== null && name[0].eq2(variable) && name[1] === initType;
    };
    const call = expr.asCall();
    let mutation: Mutation | null;
    if (call !== null) {
      mutation = callMutation(call, isInitialized);
    } else {
      const assign = expr.asAssign();
      if (assign !== null && assign[0] === null) {
        const target = assign[1];
        mutation = propertyAssignment(target, assign[2], isInitialized);
      } else {
        mutation = null;
      }
    }
    if (mutation === null) return;
    const report = pinned(cx.report(expr, mutation.message));
    let reportLives = true;
    try {
      const method = mutation.method;
      if (method !== null) {
        reportLives = false;
        report.data("method", method).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ARRAY_MUTATION: Message = Message.new("", "Do not call `{{method}}()` immediately after initializing an array.");

const OBJECT_ASSIGN: Message = Message.new("", "Do not call `Object.assign()` immediately after initializing an object.");

const OBJECT_PROPERTY: Message = Message.new("", "Do not assign a property immediately after initializing an object literal.");

const SET_ADD: Message = Message.new("", "Do not call `.add()` immediately after initializing a Set.");

const MAP_SET: Message = Message.new("", "Do not call `.set()` immediately after initializing a Map.");

const enum InitType {
  Array,
  Object,
  Set,
  Map,
}

const NO_IMMEDIATE_MUTATION_ON: Pinned<On> = On.new().methodCalls(ON_TABLE_14).withExprs([ExprTag.Assign]);

class Mutation implements Value {
  constructor(
    readonly message: Message,
    readonly method: Name | null,
  ) {}
}

function isSpread(e: Expr): boolean {
  return e.tag() === ExprTag.Spread;
}

function callMutation(call: Call, isInitialized: (a: Name, b: InitType) => boolean): Mutation | null {
  const member = getMemberExpr(call.callee());
  if (!(member !== null && !member.isOptional())) return null;
  const methodName = staticPropertyName(member);
  if (!(methodName !== null && methodName.isAny(ON_TABLE_14))) return null;
  const method = methodName.bytes();
  const memberObject = member.object();
  if (memberObject === null) return null;
  const object = getInnerExpression(memberObject);
  const args = call.args();
  if (isText(method, "assign")) {
    if (!object.isIdent("Object")) return null;
    // `Object.assign(obj, ...spread)` can't be moved.
    const expr = args.first(Expr);
    if (expr === null) return null;
    const variable = getInnerExpression(expr).asIdent();
    if (variable === null) return null;
    let len = args.getLen(Expr) >= 2;
    if (len) {
      const expr = args.get(1, Expr);
      len = !(expr !== null && isSpread(expr));
    }
    let isValid2: boolean = len && isInitialized(variable, InitType.Object) && isGlobalReference(object);
    if (isValid2) {
      let found: boolean = false;
      let count = 0;
      for (const arg of args.each(Expr)) {
        if (!(count++ >= 1)) continue;
        if (isSpread(arg)) continue;
        if (expressionReferencesVariable(arg, variable)) {
          found = true;
          break;
        }
      }
      isValid2 = !found;
    }
    return isValid2 ? new Mutation(OBJECT_ASSIGN, null) : null;
  }
  const variable = object.asIdent();
  if (variable === null) return null;
  let initType: InitType;
  let message: Message;
  let method2: Name | null;
  if ((isText(method, "push") || isText(method, "unshift")) && !args.isEmpty(Expr)) {
    initType = InitType.Array;
    message = ARRAY_MUTATION;
    method2 = methodName;
  } else {
    if (isText(method, "add") && args.getLen(Expr) === 1 && !args.some(Expr, arg => isSpread(arg))) {
      initType = InitType.Set;
      message = SET_ADD;
      method2 = null;
    } else {
      if (!isText(method, "set") || args.getLen(Expr) !== 2 || args.some(Expr, arg => isSpread(arg))) return null;
      initType = InitType.Map;
      message = MAP_SET;
      method2 = null;
    }
  }
  let initialized = isInitialized(variable, initType);
  if (initialized) {
    const found = args.some(Expr, arg => {
      if (isSpread(arg)) return false;
      return expressionReferencesVariable(arg, variable);
    });
    initialized = !found;
  }
  return initialized ? new Mutation(message, method2) : null;
}

/** `obj.a = value`, `obj[a] = value` */
function propertyAssignment(target: Expr, value: Expr, isInitialized: (a: Name, b: InitType) => boolean): Mutation | null {
  const targetObject = target.object();
  if (!(targetObject !== null && targetObject.tag() !== ExprTag.This)) return null;
  const variable = getInnerExpression(targetObject).asIdent();
  if (variable === null) return null;
  if (target.isPrivateMember() || !isInitialized(variable, InitType.Object)) return null;
  const expr = target.index();
  const isSelfReference = (expr !== null && expressionReferencesVariable(expr, variable)) || expressionReferencesVariable(value, variable);
  return !isSelfReference ? new Mutation(OBJECT_PROPERTY, null) : null;
}

/** The variable that `prevStmt` assigns a new array, object, set or map to. */
function getPrevDeclaration(prevStmt: Stmt): [Name, InitType] | null {
  const kind = prevStmt.kind();
  if (kind.kind === StmtKindTag.Var) {
    const declarations = kind.value;
    if (!prevStmt.isExported()) {
      // Only the last declarator. An exported declaration is a different kind of statement in oxlint.
      const declarator = declarations.last(VarDecl);
      if (declarator === null) return null;
      const ident = declarator.pat().asIdent();
      if (ident === null) return null;
      const expr = declarator.init();
      if (expr === null) return null;
      const expressionInitType = getExpressionInitType(expr);
      if (expressionInitType === null) return null;
      return [ident, expressionInitType];
    }
  }
  if (kind.kind === StmtKindTag.Expr) {
    const e = kind.value;
    if (!e.isParenthesized()) {
      // `foo = [1, 2]`
      const kind = e.kind();
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const { target, value } = kind;
        const ident = target.asIdent();
        if (ident === null) return null;
        const expressionInitType = getExpressionInitType(value);
        if (expressionInitType === null) return null;
        return [ident, expressionInitType];
      }
      return null;
    }
  }
  return null;
}

function getExpressionInitType(expr: Expr): InitType | null {
  const kind = getInnerExpression(expr).kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
      return InitType.Array;
    case ExprKindTag.Object:
      return InitType.Object;
    case ExprKindTag.New: {
      const newExpr = kind.value;
      const callee = getInnerExpression(newExpr.callee());
      const ident = callee.asIdent();
      if (ident === null) return null;
      const bytes = ident.bytes();
      let initType: InitType;
      if (isText(bytes, "Set") || isText(bytes, "WeakSet")) initType = InitType.Set;
      else if (isText(bytes, "Map") || isText(bytes, "WeakMap")) initType = InitType.Map;
      else return null;
      return isGlobalReference(callee) ? initType : null;
    }
    default:
      return null;
  }
}

/**
 * True if `expr` mentions `varName` anywhere oxlint looks. It doesn't look in an optional chain, a spread argument, a
 * class or JSX, and in a function's statements it only looks at top-level expression statements and returned values.
 */
function expressionReferencesVariable(expr: Expr, varName: Name): boolean {
  const pending = pinned(new Vec<Expr>(192));
  pending.push(expr);
  while (pending.length > 0) {
    const e = pending.pop();
    const e2 = getInnerExpressionUnlessChain(e);
    if (e2 === null) continue;
    const kind = e2.kind();
    let call: Call;
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        if (name.eq2(varName)) return true;
        continue;
      }
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!e2.isPrivateMember()) {
          pending.push(obj);
          continue;
        }
        continue;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        pending.pushAll(obj, index);
        continue;
      }
      case ExprKindTag.Call:
        call = kind.value;
        break;
      case ExprKindTag.New:
        call = kind.value;
        break;
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        pending.push(call.callee());
        const template = call.template();
        if (template !== null) pending.push(template);
        continue;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        for (const it of elements.each(Expr)) {
          const operand = it.operand();
          const expr = operand !== null && isSpread(it) ? operand : null;
          pending.push(expr ?? it);
        }
        continue;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(Prop)) {
          const expr = property.value();
          if (expr !== null) pending.push(expr);
          const key = property.key();
          const keyKind = key !== null ? key.kind : null;
          if (keyKind !== null && keyKind.kind === KeyKindTag.Computed) {
            const key = keyKind.value;
            pending.push(key);
          }
        }
        continue;
      }
      case ExprKindTag.Fn: {
        const func = kind.value;
        let found: boolean = false;
        for (const it of func.params().each(Param)) {
          if (!it.isRest()) {
            const ident = it.pat().asIdent();
            if (ident !== null && ident.eq2(varName)) {
              found = true;
              break;
            }
          }
        }
        const body = func.body();
        if (!found) {
          switch (body.kind) {
            case FnBodyKind.Expr: {
              const body2 = body.value;
              pending.push(body2);
              break;
            }
            case FnBodyKind.Block: {
              const statements = body.value;
              for (const it of statements.each(Stmt)) {
                const kind = it.kind();
                const expr = kind.kind === StmtKindTag.Expr ? kind.value : kind.kind === StmtKindTag.Return ? kind.value : null;
                if (expr === null) continue;
                pending.push(expr);
              }
              break;
            }
            case FnBodyKind.None:
              break;
          }
        }
        continue;
      }
      case ExprKindTag.Assign: {
        const { target, value } = kind;
        pending.push(value);
        const tag = target.tag();
        if (tag === ExprTag.Ident || tag === ExprTag.Dot || tag === ExprTag.Index) pending.push(target);
        continue;
      }
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind;
        pending.pushAll(test, yes, no);
        continue;
      }
      case ExprKindTag.Binary: {
        const { left, right } = kind;
        if (left.tag() !== ExprTag.PrivateIdentifier) {
          pending.pushAll(left, right);
          continue;
        }
        continue;
      }
      case ExprKindTag.Unary: {
        if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
          if (kind.operand.asIdent()?.eq2(varName) === true) return true;
          continue;
        }
        const operand = kind.operand;
        pending.push(operand);
        continue;
      }
      case ExprKindTag.Await: {
        const operand = kind.value;
        pending.push(operand);
        continue;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        for (const it of template.getExprs().each(Expr)) pending.push(it);
        continue;
      }
      case ExprKindTag.Yield: {
        const value = kind.value;
        if (value !== null) pending.push(value);
        continue;
      }
      default:
        continue;
    }
    pending.push(call.callee());
    for (const it of call.args().each(Expr)) {
      if (isSpread(it)) continue;
      pending.push(it);
    }
  }
  return false;
}
