"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isText, startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { type Aim, Ptr, aim, aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { indexOf } from "../../../bun-core/string/immutable.ts";
import { FnBodyKind, type Func, Param, TypeParam } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors, nodeAsExpr, nodeAsStmt, nodeEq, nodeParent } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectGet, optionsObject } from "../../options.ts";
import { calleeName, getInnerExpression, isReactComponentName } from "../../oxlint/ast-util.ts";
import {
  Returns,
  componentWrapperFunctions as reactComponentWrapperFunctions,
  functionReturns,
  functionReturnsHasJsxOrNull,
  isHocCall,
} from "../react.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { Components } from "../util-components.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { findName, mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { estreeParent, estreeSpan } from "../../utils/estree-compat.ts";
import { BinOp, ExprTag, FnKind, PropKind, VarKind } from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsStr } from "../../../sema/json.ts";

class ToHasEs6OrJsxOfState extends Ptr<boolean | null> {
  constructor(private readonly it: Pinned<State>) {
    super();
  }

  get(): boolean | null {
    return this.it.hasEs6OrJsx;
  }

  set(x: boolean | null): void {
    this.it.hasEs6OrJsx = x;
  }
}

const enum FunctionStyle {
  Declaration,
  Expression,
  Arrow,
}

/** Enforce a specific function type for function components */
export class FunctionComponentDefinition implements Value {
  constructor(
    /** The first style is the preferred one. */
    readonly namedComponents: Pinned<Vec<FunctionStyle>>,
    readonly unnamedComponents: Pinned<Vec<FunctionStyle>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "function-component-definition", Kind.None).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().funcs();
  }

  /** `{ namedComponents, unnamedComponents }`, each a style or a list of styles. */
  static new(options: Lasting<Json[]>): FunctionComponentDefinition {
    const options2 = optionsObject(options, 0);
    const key = "namedComponents";
    const value = objectGet(options2, key);
    let namedComponents: Pinned<Vec<FunctionStyle>>;
    if (value !== null && value.kind === JsonKind.Array) {
      const jsons = value.value.all();
      const vec = pinned(new Vec<FunctionStyle>());
      for (const json of jsons) {
        const f = (value: Json): FunctionStyle | null => {
          const str = jsonAsStr(value);
          if (str === null) return null;
          if (isText(str, "function-declaration")) return FunctionStyle.Declaration;
          if (isText(str, "function-expression")) return FunctionStyle.Expression;
          if (isText(str, "arrow-function")) return FunctionStyle.Arrow;
          return null;
        };
        const it = f(json);
        if (!(it !== null && (it !== FunctionStyle.Declaration || FunctionStyle.Declaration === it))) continue;
        vec.push(it);
      }
      namedComponents = vec;
    } else {
      let functionStyle: FunctionStyle | null;
      if (value !== null) {
        const f = (value: Json): FunctionStyle | null => {
          const str = jsonAsStr(value);
          if (str === null) return null;
          if (isText(str, "function-declaration")) return FunctionStyle.Declaration;
          if (isText(str, "function-expression")) return FunctionStyle.Expression;
          if (isText(str, "arrow-function")) return FunctionStyle.Arrow;
          return null;
        };
        const it = f(value);
        functionStyle = it !== null && (it !== FunctionStyle.Declaration || FunctionStyle.Declaration === it) ? it : null;
      } else {
        functionStyle = null;
      }
      namedComponents = vecOf([functionStyle ?? FunctionStyle.Declaration]);
    }
    const key2 = "unnamedComponents";
    const value2 = objectGet(options2, key2);
    let unnamedComponents: Pinned<Vec<FunctionStyle>>;
    if (value2 !== null && value2.kind === JsonKind.Array) {
      // An unnamed component can't be a declaration.
      const jsons = value2.value.all();
      const vec = pinned(new Vec<FunctionStyle>());
      for (const json of jsons) {
        const f = (value: Json): FunctionStyle | null => {
          const str = jsonAsStr(value);
          if (str === null) return null;
          if (isText(str, "function-declaration")) return FunctionStyle.Declaration;
          if (isText(str, "function-expression")) return FunctionStyle.Expression;
          if (isText(str, "arrow-function")) return FunctionStyle.Arrow;
          return null;
        };
        const it = f(json);
        if (!(it !== null && ((it as FunctionStyle) !== FunctionStyle.Declaration || FunctionStyle.Expression === it))) continue;
        vec.push(it);
      }
      unnamedComponents = vec;
    } else {
      let functionStyle: FunctionStyle | null;
      if (value2 !== null) {
        const f = (value: Json): FunctionStyle | null => {
          const str = jsonAsStr(value);
          if (str === null) return null;
          if (isText(str, "function-declaration")) return FunctionStyle.Declaration;
          if (isText(str, "function-expression")) return FunctionStyle.Expression;
          if (isText(str, "arrow-function")) return FunctionStyle.Arrow;
          return null;
        };
        const it = f(value2);
        functionStyle = it !== null && ((it as FunctionStyle) !== FunctionStyle.Declaration || FunctionStyle.Expression === it) ? it : null;
      } else {
        functionStyle = null;
      }
      unnamedComponents = vecOf([functionStyle ?? FunctionStyle.Expression]);
    }
    return new FunctionComponentDefinition(namedComponents, unnamedComponents);
  }

  start(file: File): Pinned<State> | null {
    // A component returns JSX or `null`.
    const isCandidate = file.language.isOxlint
      ? file.hasExprsHirExprTagAndHirExprTag([ExprTag.Jsx, ExprTag.Null]) || mentionsBit(file, CREATE_ELEMENT_BIT_2)
      : Components.mayHaveAny(file);
    const wrapperFunctions = reactComponentWrapperFunctions(file);
    return isCandidate
      ? new State(
          wrapperFunctions,
          /* mayHaveHocCalls */ wrapperFunctions.length !== 0 || findName(file, "memo") !== null || findName(file, "forwardRef") !== null,
          Returns.default(),
          Components.new(file),
          /* hasEs6OrJsx */ null,
        )
      : null;
  }

  onFunc(func: Func, cx: Pinned<Cx<FunctionComponentDefinition, Pinned<State>>>): void {
    reactFunctionComponentDefinitionCheck(this, func, cx);
  }
}

const FUNCTION_DECLARATION: Message = Message.new("function-declaration", "Function component is not a function declaration");
const FUNCTION_EXPRESSION: Message = Message.new("function-expression", "Function component is not a function expression");
const ARROW_FUNCTION: Message = Message.new("arrow-function", "Function component is not an arrow function");
const NOT_A_DECLARATION: Message = Message.new("", "Function component is not a function declaration");
const NOT_AN_EXPRESSION: Message = Message.new("", "Function component is not a function expression");
const NOT_AN_ARROW: Message = Message.new("", "Function component is not an arrow function");

export class State implements Value {
  constructor(
    /** These three are for oxlint, which decides by a function's position and what it returns. */
    readonly componentWrapperFunctions: Lasting<Json[]>,
    /** True if some call can satisfy `isHocCall`. */
    readonly mayHaveHocCalls: boolean,
    readonly returns: Inline<Pinned<Returns>>,
    readonly components: Inline<Pinned<Components>>,
    /** upstream's `hasES6OrJsx` */
    public hasEs6OrJsx: boolean | null,
  ) {}

  moved(): State {
    return new State(this.componentWrapperFunctions, this.mayHaveHocCalls, this.returns.moved(), this.components.moved(), this.hasEs6OrJsx);
  }
}

/** upstream's `validate` */
function reactFunctionComponentDefinitionCheck(
  rule: FunctionComponentDefinition,
  func: Func,
  cx: Pinned<Cx<FunctionComponentDefinition, Pinned<State>>>,
): void {
  const isOxlint = cx.base.file.language.isOxlint;
  const kind = func.kind();
  let actual: FunctionStyle;
  if (!func.hasBody()) return;
  switch (kind) {
    case FnKind.Decl:
      actual = FunctionStyle.Declaration;
      break;
    case FnKind.Expr:
      actual = FunctionStyle.Expression;
      break;
    case FnKind.Arrow:
      actual = FunctionStyle.Arrow;
      break;
    case FnKind.Method:
    case FnKind.Getter:
    case FnKind.Setter:
    case FnKind.Constructor:
      if (!isOxlint) {
        // oxlint skips a method's function.
        actual = FunctionStyle.Expression;
        break;
      }
      return;
    default:
      return;
  }
  // oxlint looks through `as T` and the like.
  const parent = isOxlint ? componentParentKind(func) : estreeParent({ kind: NodeKind.Func, value: func });
  const declaration = parent !== null && parent.kind === NodeKind.VarDecl ? parent.value : null;
  const named = actual === FunctionStyle.Declaration || declaration !== null;
  let allowed: Pinned<Vec<FunctionStyle>>;
  let default_: FunctionStyle;
  if (named) {
    allowed = rule.namedComponents;
    default_ = FunctionStyle.Declaration;
  } else {
    allowed = rule.unnamedComponents;
    default_ = FunctionStyle.Expression;
  }
  if (allowed.all().includes(actual)) return;
  let isInPosition: boolean;
  if (parent !== null && !isOxlint) {
    // Upstream checks everything in `Program:exit`.
    cx.state.components.finish();
    isInPosition = cx.state.components.get({ kind: NodeKind.Func, value: func }) !== null && !isPropertyOf(func, parent);
  } else if (actual === FunctionStyle.Declaration) {
    const name = func.getName();
    isInPosition = name === null || isReactComponentName(name.bytes());
  } else {
    if (parent !== null && parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.Call && !cx.state.mayHaveHocCalls) {
      isInPosition = false;
    } else if (parent !== null) {
      isInPosition = isComponentExpressionPosition(func, parent, cx.state.componentWrapperFunctions);
    } else {
      isInPosition = false;
    }
  }
  if (!isInPosition || (isOxlint && !functionReturnsHasJsxOrNull(functionReturns(func, cx.state.returns)))) return;
  const expected = allowed.length > 0 ? allowed.room[0] : default_;
  const message =
    expected === FunctionStyle.Declaration && !isOxlint
      ? FUNCTION_DECLARATION
      : expected === FunctionStyle.Expression && !isOxlint
        ? FUNCTION_EXPRESSION
        : expected === FunctionStyle.Arrow && !isOxlint
          ? ARROW_FUNCTION
          : expected === FunctionStyle.Declaration && isOxlint
            ? NOT_A_DECLARATION
            : expected === FunctionStyle.Expression && isOxlint
              ? NOT_AN_EXPRESSION
              : NOT_AN_ARROW;
  const report = pinned(cx.report(func.estreeSpan(), message));
  let reportLives = true;
  try {
    const fix = (fixer: File): Pinned<Fix> | null => {
      const funcCanFix = canFix(func, declaration, expected, isOxlint);
      if (funcCanFix) return replacement(fixer, func, declaration, expected, named, new ToHasEs6OrJsxOfState(cx.state));
      return null;
    };
    // For oxlint it's a suggestion.
    if (isOxlint) {
      reportLives = false;
      report.suggest(message, fix).drop();
    } else {
      reportLives = false;
      report.atTheEnd().fix(fix).drop();
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/** `node.parent.type === "Property"` */
function isPropertyOf(func: Func, parent: Node): boolean {
  if (parent.kind === NodeKind.Prop) {
    const it = parent.value;
    return it.kind() !== PropKind.Spread && !it.isJsxAttribute();
  }
  if (parent.kind === NodeKind.PatProp) {
    // The default value is inside an `AssignmentPattern`.
    const expr = parent.value.default();
    const func2 = expr !== null ? expr.asFn() : null;
    return !(func2 !== null && func2.eq(func));
  }
  return false;
}

/**
 * Returns the function's parent, looking through `as T` and the like, and through a sequence `(a, b, f)` that ends
 * with it. `null` if it isn't the last in the sequence.
 */
function componentParentKind(func: Func): Node | null {
  const owner = func.owner();
  if (owner.kind !== NodeKind.Expr) return nodeParent(func.owner());
  let inner = owner.value;
  for (;;) {
    const iterator = nodeAncestors({ kind: NodeKind.Expr, value: inner });
    const iterator2 = pinned(nodeAncestors({ kind: NodeKind.Expr, value: inner }));
    let parent2: Node | null = null;
    for (let it = iterator2.next(); it !== null; it = iterator2.next()) {
      if (it.kind === NodeKind.Expr) {
        switch (it.value.tag()) {
          case ExprTag.As:
          case ExprTag.AsConst:
          case ExprTag.Satisfies:
          case ExprTag.NonNull:
          case ExprTag.Instantiation:
            continue;
        }
      }
      parent2 = it;
      break;
    }
    if (parent2 === null) return null;
    const sequence = nodeAsExpr(parent2);
    if (!(sequence !== null && sequence.binaryOp() === BinOp.Comma)) return parent2;
    // `a, b, c` is parsed as `(a, b), c`.
    let sequenceContinues = !sequence.isParenthesized();
    if (sequenceContinues) {
      const sequenceParent = sequence.parent();
      sequenceContinues =
        sequenceParent.kind === NodeKind.Expr &&
        sequenceParent.value.binaryOp() === BinOp.Comma &&
        sequenceParent.value.left()?.eq2(sequence) === true;
    }
    if (sequenceContinues) return null;
    const right = sequence.right();
    const expr = right !== null ? getInnerExpression(right) : null;
    if (!(expr !== null && expr.eq2(inner))) return null;
    inner = sequence;
  }
}

function isComponentExpressionPosition(func: Func, parent: Node, componentWrapperFunctions: Lasting<Json[]>): boolean {
  switch (parent.kind) {
    case NodeKind.VarDecl: {
      const declaration = parent.value;
      const ident = declaration.pat().asIdent();
      return ident !== null && isReactComponentName(ident.bytes());
    }
    case NodeKind.Stmt: {
      const statement = parent.value;
      const tag = statement.tag();
      if (tag === StmtTag.ExportDefault || tag === StmtTag.Return) return true;
      return false;
    }
    case NodeKind.Func:
      return parent.value.isArrow();
    case NodeKind.Expr: {
      const kind = parent.value.kind();
      if (kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        const targetKind = target.kind();
        if (targetKind.kind === ExprKindTag.Ident) {
          const name = targetKind.value;
          return isReactComponentName(name.bytes());
        }
        if (targetKind.kind === ExprKindTag.Dot) {
          const { obj, name } = targetKind;
          if (!target.isPrivateMember())
            return isReactComponentName(name.name.bytes()) || (getInnerExpression(obj).isIdent("module") && name.name.is("exports"));
        }
        return false;
      }
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const args = call.args().first(Expr);
        const astNodeNode: Node | null = args !== null ? { kind: NodeKind.Expr, value: getInnerExpression(args) } : null;
        if (!(astNodeNode !== null && nodeEq(astNodeNode, func.owner()))) return false;
        const name = calleeName(call);
        return name !== null && isHocCall(name.bytes(), componentWrapperFunctions);
      }
      return false;
    }
    default:
      return false;
  }
}

/** True where upstream's `getFixer` returns a function. oxlint is more careful. */
function canFix(func: Func, declaration: VarDecl | null, expected: FunctionStyle, isOxlint: boolean): boolean {
  // `has_unsafe_outer_expression`
  if (isOxlint) {
    const owner = func.owner();
    if (owner.kind === NodeKind.Expr) {
      const parent = owner.value.parent();
      if (parent.kind === NodeKind.Expr) {
        const outer = parent.value;
        if (!getInnerExpression(outer).eq2(outer) || outer.binaryOp() === BinOp.Comma) return false;
      }
    }
  }
  const typeParams = func.typeParams();
  let holds = !isOxlint;
  if (!holds) {
    if (declaration !== null) {
      const parent = declaration.parent();
      done2: {
        if (parent.kind === NodeKind.Stmt) {
          const statement = parent.value;
          const kind = statement.kind();
          if (kind.kind === StmtKindTag.Var && kind.value.getLen(VarDecl) === 1) {
            holds = true;
            break done2;
          }
        }
        holds = false;
      }
    } else {
      holds = true;
    }
  }
  let holds2 = holds;
  if (holds2) {
    const owner = func.owner();
    holds2 = !(owner.kind === NodeKind.Stmt && owner.value.isDefaultExport());
  }
  if (!(
    holds2 &&
    !(func.kind() === FnKind.Expr && func.getName() !== null) &&
    !(expected === FunctionStyle.Declaration && declaration !== null && declaration.ty() !== null)
  ))
    return false;
  const holds3 =
    expected === FunctionStyle.Arrow &&
    holdsFor(
      (isOxlint && (func.thisParam() !== null || func.isGenerator())) ||
        (typeParams.getLen(TypeParam) === 1 && isSomeAnd(typeParams.first(TypeParam), typeParam => typeParam.constraint() === null)),
      it => it,
    );
  return !holds3;
}

function replacement(
  fixer: File,
  func: Func,
  declaration: VarDecl | null,
  expected: FunctionStyle,
  named: boolean,
  hasEs6OrJsx: Aim<boolean | null>,
): Pinned<Fix> | null {
  const isOxlint = fixer.language.isOxlint;
  let replaceSpan: Span;
  let variableKind: string;
  if (declaration !== null) {
    const varKind = declaration.varKind();
    let kind: string;
    switch (varKind) {
      case VarKind.Var:
        kind = "var";
        break;
      case VarKind.Let:
        kind = "let";
        break;
      case VarKind.Const:
        kind = "const";
        break;
      case VarKind.Using:
        kind = "using";
        break;
      default:
        kind = "await using";
        break;
    }
    const stmt = nodeAsStmt(declaration.parent());
    if (stmt === null) return null;
    replaceSpan = stmt.spanWithoutExport();
    variableKind = kind;
  } else {
    done2: {
      if (declaration === null) {
        let holds = isOxlint;
        if (!holds) {
          if (aimed<boolean | null>(hasEs6OrJsx) === null) {
            aim<boolean | null>(hasEs6OrJsx, null);
            aim<boolean | null>(hasEs6OrJsx, fileHasEs6OrJsx(fixer));
          }
          holds = aimed<boolean | null>(hasEs6OrJsx)!;
        }
        if (holds) {
          // upstream's `fileVarType`. oxlint always uses `const`.
          replaceSpan = func.estreeSpan();
          variableKind = "const";
          break done2;
        }
      }
      replaceSpan = func.estreeSpan();
      variableKind = "var";
    }
  }
  const funcName = func.getName();
  let name2: Name | null;
  if (funcName !== null) {
    name2 = funcName.name;
  } else {
    const f = (): Name | null => {
      if (declaration === null) return null;
      return declaration.pat().asIdent();
    };
    name2 = f();
  }
  const bytes = name2 !== null ? name2.bytes() : null;
  const name = bytes ?? NOTHING;
  const typeNode = declaration !== null ? declaration.ty() : null;
  const span = typeNode !== null ? typeNode.annotationSpan() : null;
  const typeAnnotation = span !== null ? slice(fixer, span) : NOTHING;
  const asyncPrefix = func.isAsync() ? "async " : "";
  const generatorMarker = func.isGenerator() ? "*" : "";
  const funcSpan = func.typeParams().angleBracketsSpan2();
  const typeParameters = funcSpan !== null ? slice(fixer, funcSpan) : NOTHING;
  const span2 = func.paramsSpan();
  const params = span2 !== null ? slice(fixer, span2) : NOTHING;
  let open: string;
  let close: string;
  if (startsWithText(params, "(")) {
    open = "";
    close = "";
  } else {
    open = "(";
    close = ")";
  }
  const returnType = func.returnType();
  const span3 = returnType !== null ? returnType.annotationSpan() : null;
  const returnType2 = span3 !== null ? slice(fixer, span3) : NOTHING;
  const funcBody = func.body();
  let beforeBody: string;
  let body: Bytes;
  let afterBody: string;
  if (funcBody.kind === FnBodyKind.Expr && isOxlint) {
    const funcBodyBody = funcBody.value;
    // oxlint keeps the parentheses.
    beforeBody = "{\n return ";
    body = slice(fixer, funcBodyBody.outerSpan());
    afterBody = "\n}";
  } else if (funcBody.kind === FnBodyKind.Expr) {
    const funcBodyBody = funcBody.value;
    beforeBody = "{\n  return ";
    body = funcBodyBody.text();
    afterBody = "\n}";
  } else {
    const span = func.bodySpan();
    beforeBody = "";
    body = span !== null ? slice(fixer, span) : NOTHING;
    afterBody = "";
  }
  if (!isOxlint) {
    const template =
      expected === FunctionStyle.Declaration
        ? "function {name}{typeParams}({params}){returnType} {body}"
        : expected === FunctionStyle.Arrow && named
          ? "{varType} {name}{typeAnnotation} = {typeParams}({params}){returnType} => {body}"
          : expected === FunctionStyle.Expression && named
            ? "{varType} {name}{typeAnnotation} = function{typeParams}({params}){returnType} {body}"
            : expected === FunctionStyle.Expression && !named
              ? "function{typeParams}({params}){returnType} {body}"
              : "{typeParams}({params}){returnType} => {body}";
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    const vec = pinned(new Vec<Span>());
    for (const item of all) vec.push(estreeSpan({ kind: NodeKind.Param, value: item }));
    for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) {
      vec.push(estreeSpan({ kind: NodeKind.Param, value: next }));
    }
    let allParams = vec.all();
    const left = allParams;
    if (left.length > 0) allParams = subarray(left, 1);
    const first = left.length > 0 ? left[0] : null;
    let params: Span | null;
    if (first !== null) params = Span.new(first.start, (0 < allParams.length ? allParams[allParams.length - 1 - 0] : first).end);
    else params = null;
    const body2 = pinned(concat(bytesNear(beforeBody), body, bytesNear(afterBody)));
    const parts: Lasting<[string, Bytes][]> = [
      ["{typeAnnotation}", typeAnnotation],
      ["{typeParams}", typeParameters],
      ["{params}", params !== null ? slice(fixer, params) : NOTHING],
      ["{returnType}", returnType2],
      ["{body}", body2.bytes()],
      ["{name}", name],
      ["{varType}", bytesNear(variableKind)],
    ];
    return fixerReplace<Span, Pinned<Buf>>(fixer, replaceSpan, buildFunction(template, parts));
  }
  const text = pinned(roomy<Bytes>(24));
  if (named && expected !== FunctionStyle.Declaration)
    text.pushAll(bytesNear(variableKind), letters(" "), name, typeAnnotation, letters(" = "));
  switch (expected) {
    case FunctionStyle.Declaration:
      text.pushAll(bytesNear(asyncPrefix), letters("function"), bytesNear(generatorMarker));
      text.pushAll(letters(" "), name);
      break;
    case FunctionStyle.Expression:
      text.pushAll(bytesNear(asyncPrefix), letters("function"), bytesNear(generatorMarker));
      break;
    default:
      text.push(bytesNear(asyncPrefix));
      break;
  }
  text.pushAll(typeParameters, bytesNear(open), params, bytesNear(close), returnType2);
  text.push(expected === FunctionStyle.Arrow ? letters(" => ") : letters(" "));
  text.pushAll(bytesNear(beforeBody), body, bytesNear(afterBody));
  const all = pinned(new Buf());
  for (const item of text.all()) all.add(item);
  return fixerReplace<Span, Pinned<Buf>>(fixer, replaceSpan, all);
}

/**
 * upstream's `buildFunction`. It replaces the first occurrence of each placeholder, which can be inside text that was
 * inserted earlier.
 */
function buildFunction(template: string, parts: Lasting<[string, Bytes][]>): Buf {
  const acc = pinned(Buf.ofText(template));
  for (const [key, part] of parts) {
    const at = indexOf(acc.bytes(), bytesNear(key));
    if (at !== null) {
      const all = pinned(new Buf());
      all.reserve(part.length);
      for (const item of part) all.push(item);
      acc.splice(at, at + key.length, all);
    }
  }
  return acc.moved();
}

/** upstream's `hasES6OrJsx`, as it is at `Program:exit`. */
function fileHasEs6OrJsx(file: File): boolean {
  let hasStmtsLasting = file.hasStmtsLasting([
    StmtTag.Import,
    StmtTag.ImportEquals,
    StmtTag.ExportNamed,
    StmtTag.ExportStar,
    StmtTag.ExportDefault,
    StmtTag.ExportAssign,
  ]);
  if (!hasStmtsLasting) {
    const found = file.exprsOf(ExprTag.Jsx).some(item => {
      const it = groupedExpr(file, item);
      const kind = it.kind();
      return kind.kind === ExprKindTag.Jsx && !kind.value.isFragment();
    });
    hasStmtsLasting = found;
  }
  let holds = hasStmtsLasting;
  if (!holds) {
    const all = file.stmtsOf(StmtTag.Var);
    let found: boolean = false;
    for (const item of all) {
      const it = Stmt.fromRaw(file, item);
      const kind = it.kind();
      if (kind.kind === StmtKindTag.Var) {
        const it = kind.value.first(VarDecl);
        if (it !== null) {
          const varKind = it.varKind();
          if (varKind === VarKind.Let || varKind === VarKind.Const) {
            found = true;
            break;
          }
        }
      }
    }
    holds = found;
  }
  return (
    holds ||
    DECLARATIONS.some(x => {
      return file.stmtsOf(x).some(x => Stmt.fromRaw(file, x).isExported());
    })
  );
}

const DECLARATIONS: Lasting<StmtTag[]> = [
  StmtTag.Var,
  StmtTag.Fn,
  StmtTag.Class,
  StmtTag.Interface,
  StmtTag.TypeAlias,
  StmtTag.Enum,
  StmtTag.Module,
];
