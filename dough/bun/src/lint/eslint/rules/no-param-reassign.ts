"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { orNull } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { type Func, KeyKindTag, type Param } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { nodeEq, nodeParent } from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings as lintOptionsObjectStrings, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FnKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow reassigning function parameters. */
export class NoParamReassign implements Value {
  constructor(
    readonly props: boolean,
    readonly ignoredPropertyAssignmentsFor: Pinned<Vec<Bytes>>,
    readonly ignoredPropertyAssignmentsForRegex: Pinned<Vec<Pinned<Regex>>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-param-reassign", Kind.Suggestion).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().params();
  }

  isIgnoredPropertyAssignment(name: Bytes): boolean {
    return (
      this.ignoredPropertyAssignmentsFor.all().some(x => isSame(x, name)) ||
      this.ignoredPropertyAssignmentsForRegex.all().some(x => x.test(name))
    );
  }

  checkVariable(pat: Pat, cx: Pinned<Cx<NoParamReassign, Pinned<AncestorMemo<boolean>>>>): void {
    const symbol = pat.symbol();
    if (symbol === null) return;
    if (!this.props && !symbol.hasModifyingReferences()) return;
    // ESLint defines the parameters before everything else in the function's scope. Check `function f(a, a) {}`
    // only once.
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    let found: Declaration | null = null;
    for (const item of all) {
      const it = newDeclaration(file, item);
      if (it.kind === DeclarationTag.Param) {
        found = it;
        break;
      }
    }
    if (!(found !== null && found.kind === DeclarationTag.Param && found.value.eq(pat))) return;
    // ESLint visits the variable once for each function that declares it:
    // `function f(a) { function a() {} }`.
    const symbolFile = symbol.file;
    const symbolVariable = symbol.variable();
    const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
    let count = 0;
    for (const decl of decls) {
      const it = newDeclaration(symbolFile, decl);
      if (!(it.kind === DeclarationTag.Fn && it.value.hasBody())) continue;
      count++;
    }
    const end = count + 1;
    for (let i = 0; i < end; i++) this.checkReferences(symbol, cx);
  }

  checkReferences(symbol: SemanticSymbol, cx: Pinned<Cx<NoParamReassign, Pinned<AncestorMemo<boolean>>>>): void {
    // A destructuring assignment with a default value writes to the same identifier twice.
    let previous: u32 | null = null;
    const all = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    for (const item of all) {
      const reference = new Reference(symbol.file, list[item]);
      const start = reference.ident().start;
      const old = previous;
      previous = start;
      const isRepeated = old === start;
      if (reference.isInit() || isRepeated) continue;
      if (reference.isWrite()) {
        cx.reportReference(reference, ASSIGNMENT_TO_FUNCTION_PARAM).data("name", reference.getName()).drop();
      } else {
        if (this.props) {
          const node = reference.node();
          if (
            (node.kind === NodeKind.Expr || node.kind === NodeKind.Type) &&
            isModifyingProp(node, cx.state) &&
            !this.isIgnoredPropertyAssignment(reference.getName().bytes())
          ) {
            cx.reportReference(reference, ASSIGNMENT_TO_FUNCTION_PARAM_PROP).data("name", reference.getName()).drop();
          }
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoParamReassign {
    const object = optionsObject(options, 0);
    const props = objectBoolOr(object, "props", false);
    const ignoredPropertyAssignmentsFor = mappedList<string, Bytes>(
      lintOptionsObjectStrings(object, "ignorePropertyModificationsFor").all(),
      item => bytesNear(item),
    );
    const objectStrings: Lasting<string[]> = lintOptionsObjectStrings(object, "ignorePropertyModificationsForRegex").all();
    const ignoredPropertyAssignmentsForRegex = pinned(new Vec<Pinned<Regex>>());
    for (const objectString of objectStrings) {
      const result: Pinned<Regex> | null = orNull(() => Regex.new(objectString, "u"), ThrownValidatorSyntaxError);
      if (result === null) continue;
      ignoredPropertyAssignmentsForRegex.push(result);
    }
    return new NoParamReassign(props, ignoredPropertyAssignmentsFor, ignoredPropertyAssignmentsForRegex);
  }

  start(given: File): Pinned<AncestorMemo<boolean>> | null {
    return AncestorMemo.default();
  }

  onParam(param: Param, cx: Pinned<Cx<NoParamReassign, Pinned<AncestorMemo<boolean>>>>): void {
    // oxlint skips rest parameters.
    if (param.func()?.hasBody() === true && !(param.isRest() && cx.base.file.language.isOxlint)) {
      const name = param.pat();
      if (name.tag() === PatTag.Ident) {
        this.checkVariable(name, cx);
        return;
      }
      name.forEachBinding(pat => {
        this.checkVariable(pat, cx);
      });
    }
  }
}

const ASSIGNMENT_TO_FUNCTION_PARAM: Message = Message.new("assignmentToFunctionParam", "Assignment to function parameter '{{name}}'.");

const ASSIGNMENT_TO_FUNCTION_PARAM_PROP: Message = Message.new(
  "assignmentToFunctionParamProp",
  "Assignment to property of function parameter '{{name}}'.",
);

/**
 * True if ESLint's node for `func` doesn't end the search: a `TSFunctionType`, `TSConstructorType`,
 * `TSMethodSignature` or `TSIndexSignature`.
 */
function isPartOfAType(func: Func): boolean {
  switch (func.kind()) {
    case FnKind.FunctionType:
    case FnKind.ConstructorType:
    case FnKind.IndexSignature:
      return true;
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter: {
      const owner = func.owner();
      if (owner.kind === NodeKind.Member) {
        if (nodeParent(owner).kind !== NodeKind.Class) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

/**
 * True if `identifier` is read in order to modify a property of its value. A name in a type counts too:
 * `(a as typeof b).c = 1`.
 */
function isModifyingProp(identifier: Node, known: Pinned<AncestorMemo<boolean>>): boolean {
  const found = known.find(identifier, (node, parent) => {
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        switch (kind.kind) {
          case ExprKindTag.Assign:
            // A default value in a destructuring target is part of the enclosing assignment's left side.
            return nodeEq({ kind: NodeKind.Expr, value: kind.target }, node) || isAssignmentTarget(parent2);
          case ExprKindTag.Unary:
            if (
              kind.op === UnOp.PreInc ||
              kind.op === UnOp.PreDec ||
              kind.op === UnOp.PostInc ||
              kind.op === UnOp.PostDec ||
              kind.op === UnOp.Delete
            )
              return true;
            break;
          case ExprKindTag.Call: {
            const call = kind.value;
            if (!nodeEq({ kind: NodeKind.Expr, value: call.callee() }, node)) return false;
            break;
          }
          case ExprKindTag.Index:
            if (nodeEq({ kind: NodeKind.Expr, value: kind.index }, node)) return false;
            break;
          case ExprKindTag.Cond:
            if (nodeEq({ kind: NodeKind.Expr, value: kind.test }, node)) return false;
            break;
        }
        return null;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        const key = prop.key();
        const keyKind = key !== null ? key.kind : null;
        return keyKind !== null && keyKind.kind === KeyKindTag.Computed && nodeEq({ kind: NodeKind.Expr, value: keyKind.value }, node)
          ? false
          : null;
      }
      case NodeKind.Stmt: {
        const statement = parent.value;
        const kind = statement.kind();
        if (!(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) return false;
        const kind2 = kind.left.kind();
        if (kind2.kind === StmtKindTag.Expr && nodeEq({ kind: NodeKind.Expr, value: kind2.value }, node)) return true;
        return false;
      }
      case NodeKind.Func: {
        const func = parent.value;
        if (isPartOfAType(func)) return null;
        break;
      }
      case NodeKind.Param:
        if (node.kind === NodeKind.Type) return null;
        break;
      case NodeKind.TypeParam:
        if (nodeParent(parent).kind === NodeKind.Type) return null;
        break;
      case NodeKind.Type:
      case NodeKind.TupleElem:
      case NodeKind.Class:
      case NodeKind.Member:
        // Other type parameters are inside a `TSTypeParameterDeclaration`, which ends the search.
        return null;
    }
    return false;
  });
  return found === true;
}
