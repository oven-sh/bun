"use on demand";
"use among threads";
import { type Bytes, bytesNear, endsWithText, isSame } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned, reversePart } from "../../../../rust/vec.ts";
import { bitOf, subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { OfBooleanAndBytes } from "../../../common/manuals.ts";
import {
  type Class,
  EnumMember,
  ExportSpec,
  FnBodyKind,
  type Func,
  type Key,
  KeyKindTag,
  Member,
  Modifier,
  Param,
  Prop,
} from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, body, slice } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { type FromFrom, astNodeNodeFrom, nodeEq, nodeFromExprExpr } from "../../ast/node.ts";
import { PatKindTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind, OfAstNodeNode, nodeForEachChild } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { IdSet } from "../../types/id-set.ts";
import { memberKeyName, propertyKeyName } from "../../utils/oxlint.ts";
import {
  ReturnTypeOptions,
  ancestorHasReturnType,
  checkFunctionExpressionReturnType,
  checkFunctionReturnType,
  doesImmediatelyReturnFunctionExpression,
  isTypedFunctionExpression,
} from "../../utils/ts-scope/explicit-return-type-utils.ts";
import { hasOverloadSignatures, isStaticMemberAccessOfValue } from "../../utils/ts-utils/member-access.ts";
import { fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import {
  EMPTY_ID_LIST,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_PRIVATE,
  FnKind,
  Keyword,
  MemberKind,
  PropKind,
} from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Require explicit return and argument types on exported functions' and classes' public class
 * methods.
 */
export class ExplicitModuleBoundaryTypes implements Value {
  constructor(
    readonly allowArgumentsExplicitlyTypedAsAny: boolean,
    readonly allowedNames: Pinned<Vec<Bytes>>,
    readonly allowOverloadFunctions: boolean,
    readonly options: ReturnTypeOptions,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("explicit-module-boundary-types", Kind.Problem).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return EXPLICIT_MODULE_BOUNDARY_TYPES_ON;
  }

  /**
   * Upstream's `isAllowedName`, applied to the function declaration `func`, or to the parent of the function
   * expression `func`.
   */
  isAllowedName(func: Func): boolean {
    if (this.allowedNames.length === 0) return false;
    const owner = func.owner();
    switch (owner.kind) {
      case NodeKind.Stmt: {
        const funcName = func.getName();
        const name = funcName !== null ? funcName.name : null;
        return this.allows(name !== null ? name.bytes() : null);
      }
      case NodeKind.Member: {
        const member = owner.value;
        return isStaticMemberAccessOfValue(member, this.allowedNames.all());
      }
      case NodeKind.Expr: {
        const e = owner.value;
        const parent = e.parent();
        switch (parent.kind) {
          case NodeKind.VarDecl: {
            const declaration = parent.value;
            const name = declaration.pat().asIdent();
            return this.allows(name !== null ? name.bytes() : null);
          }
          case NodeKind.Member: {
            const member = parent.value;
            if (member.init()?.eq2(e) === true) return isStaticMemberAccessOfValue(member, this.allowedNames.all());
            break;
          }
          case NodeKind.Prop: {
            const prop = parent.value;
            if (prop.kind() === PropKind.Method) return isStaticMemberAccessOfValue(prop, this.allowedNames.all());
            break;
          }
        }
        return false;
      }
      default:
        return false;
    }
  }

  allows(name: Bytes | null): boolean {
    "use inline";
    return name !== null && this.allowedNames.all().some(x => isSame(x, name));
  }

  /** `export` is for oxlint: the export that led to `func`, which is the node oxlint's rule is called with. */
  checkParameters(func: Func, cx: Pinned<Cx<ExplicitModuleBoundaryTypes, Pinned<Vec<Stmt>>>>, export_: Node | null): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const allowsAny = this.allowArgumentsExplicitlyTypedAsAny;
    const thisParam = func.thisParam();
    const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const iterator: Pinned<Iter<Param>> = func.params().intoIter();
    const vec = pinned(new Vec<Param>());
    vec.add(all);
    for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
    for (const item of vec.all()) {
      const f = (param: Param): [Param, Message, Message] | null => {
        if ((param.default() !== null && !(isOxlint && param.ty() !== null)) || (isOxlint && func.thisParam()?.eq(param) === true))
          return null;
        const ty = param.ty();
        if (ty === null) return [param, MISSING_ARG_TYPE, MISSING_ARG_TYPE_UNNAMED];
        if (ty !== null && !allowsAny && ty.isKeyword(Keyword.Any)) return [param, ANY_TYPED_ARG, ANY_TYPED_ARG_UNNAMED];
        return null;
      };
      const f2 = f(item);
      if (f2 === null) continue;
      const [param, named, unnamed] = f2;
      // oxlint points at the parameter including its modifiers, and for a rest parameter at the whole parameter
      // list.
      const isRest = param.isRest();
      const at = !isOxlint ? param.spanWithoutModifiers() : isOxlint && !isRest ? param.span() : (func.paramsSpan() ?? param.span());
      const kind = param.pat().kind();
      const paramIsRest = param.isRest();
      if (kind.kind === PatKindTag.Ident) {
        const name = kind.value;
        pinned(
          (export_ !== null ? pinned(cx.report(at, named).calledWithNode(export_)) : pinned(cx.report(at, named))).data("name", name),
        ).drop();
        continue;
      }
      if (kind.kind === PatKindTag.Missing) continue;
      const pattern = paramIsRest ? "Rest" : kind.kind === PatKindTag.Array && !paramIsRest ? "Array pattern" : "Object pattern";
      pinned(
        (export_ !== null ? pinned(cx.report(at, unnamed).calledWithNode(export_)) : pinned(cx.report(at, unnamed))).data("type", pattern),
      ).drop();
    }
  }

  static new(options: Lasting<Json[]>): ExplicitModuleBoundaryTypes {
    const object = optionsObject(options, 0);
    const allowArgumentsExplicitlyTypedAsAny = objectBoolOr(object, "allowArgumentsExplicitlyTypedAsAny", false);
    const allowedNames = mappedList<string, Bytes>(objectStrings(object, "allowedNames").all(), item => bytesNear(item));
    return new ExplicitModuleBoundaryTypes(
      allowArgumentsExplicitlyTypedAsAny,
      allowedNames,
      /* allowOverloadFunctions */ objectBoolOr(object, "allowOverloadFunctions", false),
      new ReturnTypeOptions(
        /* allowDirectConstAssertionInArrowFunctions */ objectBoolOr(object, "allowDirectConstAssertionInArrowFunctions", true),
        /* allowExpressions */ false,
        /* allowHigherOrderFunctions */ objectBoolOr(object, "allowHigherOrderFunctions", true),
        /* allowTypedFunctionExpressions */ objectBoolOr(object, "allowTypedFunctionExpressions", true),
      ),
    );
  }

  narrow(file: File): On {
    if (file.language.isOxlint) return EXPLICIT_MODULE_BOUNDARY_TYPES_ON.copy();
    return On.new()
      .withStmts([StmtTag.Var, StmtTag.Fn, StmtTag.Class, StmtTag.ExportDefault, StmtTag.ExportAssign, StmtTag.ExportNamed])
      .finish();
  }

  start(given: File): Pinned<Vec<Stmt>> | null {
    return new Vec<Stmt>();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<ExplicitModuleBoundaryTypes, Pinned<Vec<Stmt>>>>): void {
    switch (statement.tag()) {
      case StmtTag.Var:
      case StmtTag.Fn:
      case StmtTag.Class:
      case StmtTag.Enum:
      case StmtTag.Module:
        if (statement.isExported()) {
          cx.state.push(statement);
          return;
        }
        return;
      case StmtTag.ExportDefault:
      case StmtTag.ExportAssign:
        cx.state.push(statement);
        return;
      case StmtTag.ExportNamed: {
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.ExportNamed && !kind.value.hasFrom()) {
          cx.state.push(statement);
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  finish(cx: Pinned<Cx<ExplicitModuleBoundaryTypes, Pinned<Vec<Stmt>>>>): void {
    const exports = pinned(cx.state.taken());
    if (exports.length === 0) return;
    if (cx.base.file.language.isOxlint) {
      const checker = pinned(
        new OxlintChecker(
          /* rule */ this,
          cx,
          /* export_ */ { kind: NodeKind.File, value: cx.base.file },
          /* steps */ new Vec<Step>(),
          /* target */ null,
          /* returnsFunctionStack */ new Vec<boolean>(),
          /* inSetter */ false,
          /* overloaded */ IdSet.default(),
        ),
      );
      for (const export2 of exports.all()) checker.checkExport(export2);
      return;
    }
    // The order in which upstream leaves them.
    sortSliceUnstableByKey(exports.all(), statement => statement.spannedSpan().end, u32Cmp);
    const checker = pinned(
      new Checker(
        /* rule */ this,
        cx,
        /* visited */ HashSet.default2(OfAstNodeNode),
        /* followed */ IdSet.default(),
        /* pending */ new Vec<Expr>(),
        /* checked */ new Vec<Func>(),
        /* returnsKnownUntil */ 0,
      ),
    );
    for (const statement of exports.all()) {
      checker.returnsKnownUntil = statement.span().end;
      checker.checkExport(statement);
    }
    checker.returnsKnownUntil = 0xffffffff;
    checker.checkExportedHigherOrderFunctions();
  }
}

const ANY_TYPED_ARG: Message = Message.new("anyTypedArg", "Argument '{{name}}' should be typed with a non-any type.");

const ANY_TYPED_ARG_UNNAMED: Message = Message.new("anyTypedArgUnnamed", "{{type}} argument should be typed with a non-any type.");

const MISSING_ARG_TYPE: Message = Message.new("missingArgType", "Argument '{{name}}' should be typed.");

const MISSING_ARG_TYPE_UNNAMED: Message = Message.new("missingArgTypeUnnamed", "{{type}} argument should be typed.");

const MISSING_RETURN_TYPE: Message = Message.new("missingReturnType", "Missing return type on function.");

/** typescript-eslint's rule. */
class Checker implements Value {
  constructor(
    readonly rule: ExplicitModuleBoundaryTypes,
    readonly cx: Pinned<Cx<ExplicitModuleBoundaryTypes, Pinned<Vec<Stmt>>>>,
    /** Upstream's `alreadyVisited`. */
    readonly visited: Inline<Pinned<HashSet<Node, typeof OfAstNodeNode>>>,
    /** The variables whose declarations and values have been checked. Those are all in `visited`. */
    readonly followed: Inline<Pinned<IdSet<SemanticSymbol>>>,
    /** Expressions that still have to be checked. */
    readonly pending: Inline<Pinned<Vec<Expr>>>,
    /** Upstream's `checkedFunctions`. */
    readonly checked: Inline<Pinned<Vec<Func>>>,
    /**
     * Upstream collects `return` statements while it walks the file, and checks an export when it leaves it. So a
     * function that starts after this offset has no `return`s collected yet.
     */
    public returnsKnownUntil: u32,
  ) {}

  checkExport(this: Pinned<Checker>, statement: Stmt): void {
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        for (const declaration of declarations.each(VarDecl)) this.checkVariableDeclarator(declaration);
        break;
      }
      case StmtKindTag.Fn: {
        const func = kind.value;
        this.checkFunction(func);
        break;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        this.checkClass(class_);
        break;
      }
      case StmtKindTag.ExportDefault:
        this.checkExpr(kind.value);
        break;
      case StmtKindTag.ExportAssign:
        this.checkExpr(kind.value);
        break;
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        for (const specifier of export_.items().each(ExportSpec)) {
          this.followReference({ kind: NodeKind.ExportSpec, value: specifier }, specifier.local().name);
        }
        break;
      }
    }
    this.checkPending();
  }

  /**
   * Upstream's `Program:exit` handler. Upstream walks up from every function to a checked one. This walks down from
   * the checked ones.
   */
  checkExportedHigherOrderFunctions(this: Pinned<Checker>): void {
    let next: usize = 0;
    for (;;) {
      if (next >= this.checked.length) break;
      const func = this.checked.room[next];
      next++;
      if (!doesImmediatelyReturnFunctionExpression(func)) continue;
      const body = func.body();
      if (body.kind === FnBodyKind.Expr) {
        const body2 = body.value;
        this.checkExpr(body2);
      }
      const { file, id: at2 } = func;
      const [from, to]: [usize, usize] = (at2 < file.bound.fns.length ? file.bound.fns[at2].returns : EMPTY_ID_LIST).range();
      const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
      for (const id of ids) {
        const statement = Stmt.new(file, id);
        // Upstream assumes a `return`'s parent is the function body.
        if (nodeEq(statement.parent(), { kind: NodeKind.Func, value: func })) {
          const kind = statement.kind();
          if (kind.kind === StmtKindTag.Return && kind.value !== null) this.checkExpr(kind.value);
        }
      }
      this.checkPending();
    }
  }

  /** `at` is the identifier `name`. */
  followReference(this: Pinned<Checker>, at: Node, name: Name): void {
    const it = nodeScope(at).getName(name);
    if (!(it !== null && this.followed.insert(it))) return;
    const file = it.file;
    const variable = it.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    for (const item of all) {
      const declaration = newDeclaration(file, item);
      switch (declaration.kind) {
        case DeclarationTag.Var:
          if (!declarationIsCatchParameter(declaration)) {
            const declarationNode = lintSemanticDeclarationNode(declaration);
            if (declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
              const declarator = declarationNode.value;
              this.checkVariableDeclarator(declarator);
            }
            continue;
          }
          break;
        case DeclarationTag.Fn: {
          const func = declaration.value;
          if (func.kind() === FnKind.Decl) {
            this.checkFunction(func);
            continue;
          }
          const declarationFunc = declaration.value;
          this.checkFunctionExpression(declarationFunc);
          continue;
        }
        case DeclarationTag.Class: {
          const class_ = declaration.value;
          this.checkClass(class_);
          continue;
        }
      }
    }
    const ofVariable = referenceList(it.file).ofVariable(it.index);
    const list = referenceList(it.file).all.all();
    for (const item of ofVariable) {
      const reference = new Reference(it.file, list[item]);
      // The initializer is checked with the declaration.
      if (!reference.isInit()) {
        const value = reference.writeExpr();
        if (value !== null) this.checkExpr(value);
      }
    }
  }

  /**
   * Upstream's `checkNode`, for an expression. `checkPending` does the actual check. The order doesn't
   * matter, since nothing is checked twice.
   */
  checkExpr(this: Pinned<Checker>, e: Expr): void {
    this.pending.push(e);
  }

  checkPending(this: Pinned<Checker>): void {
    "use inline";
    while (this.pending.length > 0) {
      const e = this.pending.pop();
      this.checkExprNow(e);
    }
  }

  checkExprNow(this: Pinned<Checker>, e: Expr): void {
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const func = kind.value;
        this.checkFunctionExpression(func);
        return;
      }
      case ExprKindTag.Class: {
        const class_ = kind.value;
        this.checkClass(class_);
        return;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        if (this.visited.insert({ kind: NodeKind.Expr, value: e })) {
          for (const element of elements.each(Expr)) this.checkExpr(element);
          return;
        }
        break;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        if (this.visited.insert({ kind: NodeKind.Expr, value: e })) {
          for (const property of properties.each(Prop)) {
            if (property.kind() !== PropKind.Spread) {
              const value = property.value();
              if (value !== null) this.checkExpr(value);
            }
          }
          return;
        }
        break;
      }
      case ExprKindTag.Ident: {
        const name = kind.value;
        if (this.visited.insert({ kind: NodeKind.Expr, value: e })) {
          this.followReference({ kind: NodeKind.Expr, value: e }, name);
          return;
        }
        break;
      }
    }
  }

  checkVariableDeclarator(this: Pinned<Checker>, declarator: VarDecl): void {
    if (this.visited.insert({ kind: NodeKind.VarDecl, value: declarator })) {
      const init = declarator.init();
      if (init !== null) this.checkExpr(init);
    }
  }

  checkClass(this: Pinned<Checker>, class_: Class): void {
    if (!this.visited.insert({ kind: NodeKind.Class, value: class_ })) return;
    for (const member of class_.members().each(Member)) {
      const flags = member.flags();
      if ((flags & FLAGS_PRIVATE) !== 0 || member.key()?.isPrivate() === true) continue;
      const kind = member.kind();
      const func = member.func();
      switch (kind) {
        case MemberKind.Property:
          if ((flags & FLAGS_ABSTRACT) === 0) {
            const value = member.init();
            if (value !== null) this.checkExpr(value);
            continue;
          }
          break;
        case MemberKind.Method:
        case MemberKind.Getter:
        case MemberKind.Setter:
        case MemberKind.Constructor:
          if (func !== null) {
            if (func.hasBody()) this.checkFunctionExpression(func);
            else this.checkEmptyBodyFunctionExpression(member, func);
            continue;
          }
          break;
      }
    }
  }

  checkEmptyBodyFunctionExpression(this: Pinned<Checker>, member: Member, func: Func): void {
    if (!member.isConstructor() && member.kind() !== MemberKind.Setter && func.returnType() === null) {
      this.cx.report(func.estreeSpan(), MISSING_RETURN_TYPE).drop();
    }
    this.checkParameters(func);
  }

  /** Returns the options that make the function look the way upstream sees it at this point. */
  optionsFor(this: Pinned<Checker>, func: Func): ReturnTypeOptions {
    let options = this.rule.options;
    if (func.span().start >= this.returnsKnownUntil) {
      const body = func.body();
      if (!(body.kind === FnBodyKind.Expr && body.value.asFn() !== null)) options = options.withAllowHigherOrderFunctions(false);
    }
    return options;
  }

  checkFunctionExpression(this: Pinned<Checker>, func: Func): void {
    if (!func.hasBody() || !this.visited.insert({ kind: NodeKind.Func, value: func })) return;
    this.checked.push(func);
    if (this.isFullyTyped(func)) return;
    if (this.rule.isAllowedName(func) || isTypedFunctionExpression(func, this.rule.options) || ancestorHasReturnType(func)) return;
    if (this.rule.allowOverloadFunctions) {
      const owner = func.owner();
      if (owner.kind === NodeKind.Member) {
        const member = owner.value;
        if ((member.flags() & FLAGS_ABSTRACT) === 0 && hasOverloadSignatures({ kind: NodeKind.Member, value: member })) return;
      }
    }
    checkFunctionExpressionReturnType(func, this.optionsFor(func), loc => {
      this.cx.report(loc, MISSING_RETURN_TYPE).drop();
    });
    this.checkParameters(func);
  }

  /** For a function declaration. One without a body is a `TSDeclareFunction`. */
  checkFunction(this: Pinned<Checker>, func: Func): void {
    if (!func.hasBody() || !this.visited.insert({ kind: NodeKind.Func, value: func })) return;
    this.checked.push(func);
    if (this.isFullyTyped(func)) return;
    if (this.rule.isAllowedName(func) || ancestorHasReturnType(func)) return;
    if (this.rule.allowOverloadFunctions && hasOverloadSignatures({ kind: NodeKind.Func, value: func })) return;
    checkFunctionReturnType(func, this.optionsFor(func), loc => {
      this.cx.report(loc, MISSING_RETURN_TYPE).drop();
    });
    this.checkParameters(func);
  }

  /** True if there's nothing to report about it, whatever it's part of. */
  isFullyTyped(this: Pinned<Checker>, func: Func): boolean {
    if (func.returnType() === null) return false;
    func.thisParam();
    const iterator = func.params().intoIter();
    const allowsAny = this.rule.allowArgumentsExplicitlyTypedAsAny;
    const thisParam = func.thisParam();
    const params: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
    const funcIterator: Pinned<Iter<Param>> = func.params().intoIter();
    let found: [Param, Message, Message] | null = null;
    outer: {
      for (const param of params) {
        const f = (param: Param): [Param, Message, Message] | null => {
          if (param.default() !== null) return null;
          const ty = param.ty();
          if (ty === null) return [param, MISSING_ARG_TYPE, MISSING_ARG_TYPE_UNNAMED];
          if (ty !== null && !allowsAny && ty.isKeyword(Keyword.Any)) return [param, ANY_TYPED_ARG, ANY_TYPED_ARG_UNNAMED];
          return null;
        };
        const paramF = f(param);
        if (paramF === null) continue;
        found = paramF;
        break outer;
      }
      for (let next: Param | null = funcIterator.next(Param); next !== null; next = funcIterator.next(Param)) {
        const f = (param: Param): [Param, Message, Message] | null => {
          if (param.default() !== null) return null;
          const ty = param.ty();
          if (ty === null) return [param, MISSING_ARG_TYPE, MISSING_ARG_TYPE_UNNAMED];
          if (ty !== null && !allowsAny && ty.isKeyword(Keyword.Any)) return [param, ANY_TYPED_ARG, ANY_TYPED_ARG_UNNAMED];
          return null;
        };
        const param = f(next);
        if (param === null) continue;
        found = param;
        break outer;
      }
    }
    return found === null;
  }

  checkParameters(this: Pinned<Checker>, func: Func): void {
    this.rule.checkParameters(func, this.cx, null);
  }
}

/**
 * The span oxlint points at for a function without a name, and the name it matches `allowedNames` against. Both come
 * from the last variable, class or key it passed through.
 */
class Target implements Value {
  constructor(
    readonly span: Span,
    readonly name: Bytes,
    readonly isProperty: boolean,
  ) {}
}

const enum StepKind {
  Visit,
  WalkClass,
  AssignmentTarget,
  Statements,
  ForgetTarget,
  InSetter,
  Overloaded,
  /** `reportSpan` is where to report a missing return type, unless the function returns a function. */
  LeaveFunction,
  LeaveClass,
}
type Step =
  | { readonly kind: StepKind.Visit; readonly value: Node }
  | { readonly kind: StepKind.WalkClass; readonly value: Class }
  | { readonly kind: StepKind.AssignmentTarget; readonly value: Expr }
  | { readonly kind: StepKind.Statements; readonly value: List<Stmt> }
  | { readonly kind: StepKind.ForgetTarget }
  | { readonly kind: StepKind.InSetter; readonly value: boolean }
  | { readonly kind: StepKind.Overloaded; readonly value: Pinned<IdSet<Member>> }
  | { readonly kind: StepKind.LeaveFunction; readonly reportSpan: Span | null; readonly forgetsTarget: boolean }
  | { readonly kind: StepKind.LeaveClass };

/**
 * oxlint's rule, its `ExplicitTypesChecker`. It walks down from each export, through every expression except calls and
 * JSX elements, and checks each function it reaches. It only follows an identifier if that's the export itself.
 */
class OxlintChecker implements Value {
  constructor(
    readonly rule: ExplicitModuleBoundaryTypes,
    readonly cx: Pinned<Cx<ExplicitModuleBoundaryTypes, Pinned<Vec<Stmt>>>>,
    /** The export being checked. */
    public export_: Node,
    /** Remaining work. The next step is at the end. */
    readonly steps: Inline<Pinned<Vec<Step>>>,
    /** It's cleared after the node that set it, not restored to the previous value. */
    public target: Target | null,
    /**
     * One entry per enclosing function, and per class that `Step.WalkClass` entered. True if one of the function's
     * `return`s returns a function.
     */
    readonly returnsFunctionStack: Inline<Pinned<Vec<boolean>>>,
    public inSetter: boolean,
    /** With `allowOverloadFunctions`, the enclosing class's methods that have overload signatures. */
    readonly overloaded: Inline<Pinned<IdSet<Member>>>,
  ) {}

  checkExport(this: Pinned<OxlintChecker>, statement: Stmt): void {
    this.export_ = { kind: NodeKind.Stmt, value: statement } as Node;
    this.visit(statement);
    while (this.steps.length > 0) {
      const step = this.steps.pop();
      const first = this.steps.length;
      this.step(step);
      if (first <= this.steps.length) {
        const added = subarray(this.steps.room, first, this.steps.length);
        reversePart(added, 0, added.length);
      }
    }
  }

  visit_2(this: Pinned<OxlintChecker>, node: Node): void {
    this.steps.push({ kind: StepKind.Visit, value: node });
  }

  visit<U extends FromFrom>(this: Pinned<OxlintChecker>, node: U): void {
    this.steps.push({ kind: StepKind.Visit, value: astNodeNodeFrom(node) });
  }

  visitAllNode(this: Pinned<OxlintChecker>, nodes: Node | null): void {
    "use inline";
    const all: Lasting<Node[]> = nodes !== null ? [nodes] : [];
    for (const item of all) this.steps.push({ kind: StepKind.Visit, value: item });
  }

  visitAll<
    T extends { isSynthetic(): boolean; span(): Span } & FromFrom,
    U extends { intoIter(): Iter<T> },
    TClass extends { fromRaw(file: File, id: u32): T },
  >(this: Pinned<OxlintChecker>, nodes: U, classOfT: TClass): void {
    const iterator: Pinned<Iter<T>> = nodes.intoIter();
    for (let next: T | null = iterator.next(classOfT); next !== null; next = iterator.next(classOfT)) {
      this.steps.push({ kind: StepKind.Visit, value: astNodeNodeFrom(next) });
    }
  }

  visitAllExpr(this: Pinned<OxlintChecker>, nodes: Expr | null): void {
    "use inline";
    const all: Lasting<Expr[]> = nodes !== null ? [nodes] : [];
    for (const item of all) this.steps.push({ kind: StepKind.Visit, value: nodeFromExprExpr(item) });
  }

  step(this: Pinned<OxlintChecker>, step: Step): void {
    switch (step.kind) {
      case StepKind.Visit: {
        const x = step.value;
        switch (x.kind) {
          case NodeKind.Stmt: {
            const statement = x.value;
            this.visitExport(statement);
            return;
          }
          case NodeKind.VarDecl: {
            const declarator = x.value;
            this.visitVariableDeclarator(declarator);
            return;
          }
          case NodeKind.Expr:
            this.visitExpression(x.value);
            return;
          case NodeKind.Prop: {
            const prop = x.value;
            this.visitObjectProperty(prop);
            return;
          }
          case NodeKind.Func: {
            const func = x.value;
            this.visitFunction(func);
            return;
          }
          case NodeKind.Class: {
            const class_ = x.value;
            this.visitClass(class_);
            return;
          }
          case NodeKind.Member: {
            const member = x.value;
            this.visitClassElement(member);
            return;
          }
          default:
            return;
        }
        unreachable();
      }
      case StepKind.WalkClass: {
        const class_ = step.value;
        this.returnsFunctionStack.push(false);
        for (const modifier of class_.modifiers().each(Modifier)) {
          const decorator = modifier.decorator();
          if (decorator === null) continue;
          this.steps.push({ kind: StepKind.Visit, value: nodeFromExprExpr(decorator) });
        }
        this.visitAllExpr(class_.extends());
        this.visitAll<Member, List<Member>, typeof Member>(class_.members(), Member);
        this.steps.push({ kind: StepKind.LeaveClass });
        return;
      }
      case StepKind.AssignmentTarget:
        this.visitAssignmentTarget(step.value);
        return;
      case StepKind.Statements: {
        const statements = step.value;
        this.visitStatements(statements);
        return;
      }
      case StepKind.ForgetTarget:
        this.target = null as Target | null;
        return;
      case StepKind.InSetter: {
        const was = step.value;
        this.inSetter = was;
        return;
      }
      case StepKind.Overloaded: {
        const was = step.value;
        this.overloaded.become(was);
        return;
      }
      case StepKind.LeaveFunction: {
        const { reportSpan, forgetsTarget } = step;
        const returnsFunction = (this.returnsFunctionStack.length > 0 ? this.returnsFunctionStack.pop() : null) === true;
        if (reportSpan !== null && !returnsFunction) this.cx.report(reportSpan, MISSING_RETURN_TYPE).calledWithNode(this.export_).drop();
        if (forgetsTarget) {
          this.target = null;
          return;
        }
        return;
      }
      case StepKind.LeaveClass:
        if (this.returnsFunctionStack.length > 0) this.returnsFunctionStack.pop();
        return;
    }
  }

  visitExport(this: Pinned<OxlintChecker>, statement: Stmt): void {
    const kind = statement.kind();
    switch (kind.kind) {
      case StmtKindTag.Var: {
        const declarations = kind.value;
        this.visitAll<VarDecl, List<VarDecl>, typeof VarDecl>(declarations, VarDecl);
        return;
      }
      case StmtKindTag.Fn: {
        const func = kind.value;
        this.visit(func);
        return;
      }
      case StmtKindTag.Class: {
        const class_ = kind.value;
        if (statement.isDefaultExport()) {
          this.steps.push({ kind: StepKind.WalkClass, value: class_ });
          return;
        }
        const class2 = kind.value;
        this.visit(class2);
        return;
      }
      case StmtKindTag.Enum:
        for (const member of kind.value.members().each(EnumMember)) {
          const init = member.init();
          if (init === null) continue;
          this.steps.push({ kind: StepKind.Visit, value: nodeFromExprExpr(init) });
        }
        return;
      case StmtKindTag.Module: {
        const module = kind.value;
        this.steps.push({ kind: StepKind.Statements, value: module.innermost().body() });
        return;
      }
      case StmtKindTag.ExportDefault:
        this.runOnExportedExpression(kind.value, true);
        return;
      case StmtKindTag.ExportAssign:
        this.runOnExportedExpression(kind.value, true);
        return;
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        for (const specifier of export_.items().each(ExportSpec)) {
          const scope = nodeScope({ kind: NodeKind.ExportSpec, value: specifier });
          this.runOnIdentifierReference(scope.resolveName(specifier.local().name));
        }
        return;
      }
      default:
        return;
    }
  }

  /** `isExport` means it's the export itself, not an element or property of it. */
  runOnExportedExpression(this: Pinned<OxlintChecker>, e: Expr, isExport: boolean): void {
    const e2 = getTypedInnerExpression(e);
    const kind = e2.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident:
        this.runOnIdentifierReference(e2.symbol());
        return;
      case ExprKindTag.Fn: {
        const func = kind.value;
        this.visit(func);
        return;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        if (isExport) {
          for (const element of elements.each(Expr)) this.runOnExportedExpression(element, false);
          return;
        }
        break;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        if (isExport) {
          for (const property of properties.each(Prop)) {
            if (property.kind() === PropKind.Spread) continue;
            const value = property.value();
            if (value !== null) this.runOnExportedExpression(value, false);
          }
          return;
        }
        break;
      }
    }
  }

  /** Only the first declaration counts. */
  runOnIdentifierReference(this: Pinned<OxlintChecker>, symbol: SemanticSymbol | null): void {
    let declaration: Declaration | null;
    if (symbol !== null) {
      const file = symbol.file;
      const variable = symbol.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const symbolFile = symbol.file;
      const symbolVariable = symbol.variable();
      const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
      let found: Declaration | null = null;
      for (const decl of decls) {
        found = newDeclaration(symbolFile, decl);
        break;
      }
      declaration = found;
    } else {
      declaration = null;
    }
    if (declaration !== null && declaration.kind === DeclarationTag.Var) {
      const declaration2 = declaration as Declaration;
      if (!declarationIsCatchParameter(declaration2)) {
        this.visitAllNode(lintSemanticDeclarationNode(declaration2));
        return;
      }
    }
    if (declaration !== null && declaration.kind === DeclarationTag.Fn) {
      const func = declaration.value;
      this.visit(func);
      return;
    }
    if (declaration !== null && declaration.kind === DeclarationTag.Class) {
      const class_ = declaration.value;
      this.steps.push({ kind: StepKind.WalkClass, value: class_ });
    }
  }

  withTargetBinding(this: Pinned<OxlintChecker>, name: Ident | null): boolean {
    if (name !== null) this.target = new Target(name.span(), name.bytes(), false);
    return name !== null;
  }

  /**
   * Sets the target to a property key. Skips a key whose name doesn't appear verbatim in the file, like a number's
   * or a regular expression's.
   */
  withTargetProperty(this: Pinned<OxlintChecker>, key: Key | null): boolean {
    if (key === null) return false;
    const span = key.innerSpan(this.cx.base.file);
    const kind = key.kind;
    let isVerbatim: boolean;
    switch (kind.kind) {
      case KeyKindTag.Private:
      case KeyKindTag.ComputedNumber:
        isVerbatim = false;
        break;
      case KeyKindTag.Number:
        isVerbatim = endsWithText(slice(this.cx.base.file, span), "n");
        break;
      case KeyKindTag.Computed:
        isVerbatim = kind.value.tag() !== ExprTag.Regex;
        break;
      default:
        isVerbatim = true;
    }
    const name = propertyKeyName(key);
    if (!(name !== null && isVerbatim)) return false;
    this.target = new Target(span, name, true);
    return true;
  }

  visitVariableDeclarator(this: Pinned<OxlintChecker>, declarator: VarDecl): void {
    if (this.rule.options.allowTypedFunctionExpressions && declarator.ty() !== null) return;
    const init = declarator.init();
    const pat = declarator.pat();
    if (init === null) return;
    const name = pat.asIdent();
    if (!(name !== null && !this.rule.allows(name.bytes()))) return;
    const tag = getTypedInnerExpression(init).tag();
    if (!(tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.Satisfies)) {
      this.target = new Target(pat.span(), name.bytes(), false);
      this.visit(init);
      this.steps.push({ kind: StepKind.ForgetTarget });
    }
  }

  visitExpression(this: Pinned<OxlintChecker>, e: Expr): void {
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Call:
        return;
      case ExprKindTag.Jsx: {
        const jsx = kind.value;
        if (!jsx.isFragment()) return;
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        this.visit(call.callee());
        return;
      }
      case ExprKindTag.As: {
        const tag = getTypedInnerExpression(kind.expr).tag();
        if (tag === ExprTag.Fn || tag === ExprTag.Object || tag === ExprTag.Array) return;
        break;
      }
      case ExprKindTag.AsConst: {
        const expr = kind.value;
        const tag = getTypedInnerExpression(expr).tag();
        if (tag === ExprTag.Fn || tag === ExprTag.Object || tag === ExprTag.Array) return;
        break;
      }
      case ExprKindTag.Satisfies: {
        const tag = getTypedInnerExpression(kind.expr).tag();
        if (tag === ExprTag.Fn || tag === ExprTag.Object || tag === ExprTag.Array) return;
        break;
      }
      case ExprKindTag.Assign: {
        const { target, value } = kind;
        this.steps.push({ kind: StepKind.AssignmentTarget, value: target });
        this.visit(value);
        return;
      }
    }
    nodeForEachChild({ kind: NodeKind.Expr, value: e }, (child: Node): void => {
      this.visit_2(child);
    });
  }

  /** oxlint doesn't treat a pattern's properties as properties. */
  visitAssignmentTarget(this: Pinned<OxlintChecker>, e: Expr): void {
    const kind = e.kind();
    if (e.isParenthesized()) {
      this.visitExpression(e);
      return;
    }
    switch (kind.kind) {
      case ExprKindTag.Array: {
        const elements = kind.value;
        for (const element of elements.each(Expr)) this.steps.push({ kind: StepKind.AssignmentTarget, value: element });
        return;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(Prop)) {
          this.visitAllExpr(property.computedKey());
          const expr = property.value();
          if (expr !== null) this.steps.push({ kind: StepKind.AssignmentTarget, value: expr });
        }
        return;
      }
      case ExprKindTag.Spread: {
        const rest = kind.value;
        this.steps.push({ kind: StepKind.AssignmentTarget, value: rest });
        return;
      }
    }
    this.visitExpression(e);
  }

  /** In a statement list it only looks at the `return`s, or at the only statement if there's just one. */
  visitStatements(this: Pinned<OxlintChecker>, statements: List<Stmt>): void {
    const all = pinned(new Vec<Stmt>());
    let skips = true;
    for (const statement of statements.each(Stmt)) {
      if (skips && statement.directive() !== null) continue;
      skips = false;
      all.push(statement);
    }
    let rest = all.all();
    const left = rest;
    if (left.length > 0) rest = subarray(left, 1);
    const only = left.length > 0 ? left[0] : null;
    const left2 = rest;
    if (left2.length > 0) rest = subarray(left2, 1);
    if (only !== null && left2.length === 0) {
      const e = only.asExpr();
      if (e !== null) {
        this.visit(e);
        return;
      }
    }
    for (const statement of statements.each(Stmt)) {
      const value = statement.asReturn();
      if (value === undefined) continue;
      if (value === null) continue;
      if (value.asFn() !== null && !value.isParenthesized()) {
        const last = this.returnsFunctionStack.length - 1;
        if (this.returnsFunctionStack.length > 0) this.returnsFunctionStack.room[last] = true;
      }
      this.visit(value);
    }
  }

  visitObjectProperty(this: Pinned<OxlintChecker>, prop: Prop): void {
    if (prop.kind() === PropKind.Spread) {
      this.visitAllExpr(prop.value());
      return;
    }
    const wasInSetter = this.inSetter;
    this.inSetter ||= prop.kind() === PropKind.Setter;
    const hasName = this.withTargetProperty(prop.key());
    this.visitAllExpr(prop.computedKey());
    this.visitAllExpr(prop.value());
    this.steps.push({ kind: StepKind.InSetter, value: wasInSetter });
    if (hasName) this.steps.push({ kind: StepKind.ForgetTarget });
  }

  visitClass(this: Pinned<OxlintChecker>, class_: Class): void {
    const hasName = this.withTargetBinding(class_.getName());
    this.visitAll<Member, List<Member>, typeof Member>(class_.members(), Member);
    if (this.rule.allowOverloadFunctions) {
      const was = pinned(overloadedMethods(class_));
      this.overloaded.swapWith(was);
      this.steps.push({ kind: StepKind.Overloaded, value: was });
    }
    if (hasName) this.steps.push({ kind: StepKind.ForgetTarget });
  }

  visitClassElement(this: Pinned<OxlintChecker>, member: Member): void {
    const kind = member.kind();
    const flags = member.flags();
    const holds = (flags & FLAGS_PRIVATE) !== 0 || member.key()?.isPrivate() === true;
    if (
      holds ||
      (kind === MemberKind.Property && (flags & FLAGS_ACCESSOR) === 0 && member.ty() !== null) ||
      this.rule.allows(memberKeyName(member))
    )
      return;
    const keyword = member.constructorKeyword();
    let hasName: boolean;
    if (keyword !== null) {
      this.target = new Target(keyword.span(), keyword.bytes(), true);
      hasName = true;
    } else {
      hasName = this.withTargetProperty(member.key());
    }
    const block = member.func();
    matched: {
      let func: Func;
      switch (kind) {
        case MemberKind.StaticBlock:
          if (block !== null) {
            const bodyStatements = block.bodyStatements();
            if (bodyStatements !== null) this.steps.push({ kind: StepKind.Statements, value: bodyStatements });
            break matched;
          }
          break matched;
        case MemberKind.Method:
        case MemberKind.Getter:
        case MemberKind.Constructor:
          if (block !== null && !member.isConstructor() && !this.overloaded.contains(member)) {
            for (const modifier of member.modifiers().each(Modifier)) {
              const decorator = modifier.decorator();
              if (decorator === null) continue;
              this.steps.push({ kind: StepKind.Visit, value: nodeFromExprExpr(decorator) });
            }
            this.visitAllExpr(member.computedKey());
            this.visit(block);
            break matched;
          }
          if (block !== null) {
            func = block;
            break;
          }
          break matched;
        case MemberKind.Setter:
          if (block !== null) {
            func = block;
            break;
          }
          break matched;
        case MemberKind.Property:
          for (const modifier of member.modifiers().each(Modifier)) {
            const decorator = modifier.decorator();
            if (decorator === null) continue;
            this.steps.push({ kind: StepKind.Visit, value: nodeFromExprExpr(decorator) });
          }
          this.visitAllExpr(member.computedKey());
          this.visitAllExpr(member.init());
          break matched;
        default:
          break matched;
      }
      this.rule.checkParameters(func, this.cx, this.export_);
    }
    if (hasName) this.steps.push({ kind: StepKind.ForgetTarget });
  }

  visitFunction(this: Pinned<OxlintChecker>, func: Func): void {
    const forgetsTarget = this.withTargetBinding(func.getName());
    this.returnsFunctionStack.push(false);
    this.rule.checkParameters(func, this.cx, this.export_);
    const returnType = func.returnType();
    const reportSpan =
      returnType !== null
        ? null
        : returnType === null && func.isArrow()
          ? this.checkArrowWithoutReturn(func)
          : returnType === null && this.inSetter
            ? null
            : this.checkFunctionWithoutReturn(func);
    this.steps.push({ kind: StepKind.LeaveFunction, reportSpan, forgetsTarget });
  }

  checkFunctionWithoutReturn(this: Pinned<OxlintChecker>, func: Func): Span | null {
    const body = func.bodyStatements();
    if (body === null) return null;
    if (this.rule.allowOverloadFunctions && functionHasOverloadSignatures(func)) return null;
    if (this.rule.options.allowHigherOrderFunctions) this.steps.push({ kind: StepKind.Statements, value: body });
    const name = func.getName();
    const bytes = name !== null ? name.bytes() : null;
    const name2: Bytes | null = bytes ?? (this.target !== null ? this.target.name : null);
    const start = func.estreeSpan().start;
    const span = !this.rule.allows(name2)
      ? this.target !== null
        ? this.target.span
        : Span.new(start, (start + ("function".length >>> 0)) >>> 0)
      : null;
    return span;
  }

  checkArrowWithoutReturn(this: Pinned<OxlintChecker>, arrow: Func): Span | null {
    const target = this.target;
    const reportSpan =
      target !== null && target.isProperty
        ? target.span
        : this.returnsFunctionStack.length === 1
          ? arrow.arrowSpan()
          : target !== null
            ? target.span
            : (arrow.paramsSpan() ?? arrow.arrowSpan());
    const unlessAllowed =
      reportSpan !== null ? (!this.rule.allows(this.target !== null ? this.target.name : null) ? reportSpan : null) : null;
    const arrowBody = arrow.body();
    if (!(arrowBody.kind === FnBodyKind.Expr && this.rule.options.allowHigherOrderFunctions)) {
      if (arrowBody.kind === FnBodyKind.Block) {
        const statements = arrowBody.value;
        if (this.rule.options.allowHigherOrderFunctions) {
          this.steps.push({ kind: StepKind.Statements, value: statements });
          return unlessAllowed;
        }
      }
      return unlessAllowed;
    }
    const body = arrowBody.value;
    let inner = getTypedInnerExpression(body);
    for (let item = inner.asSatisfies(); item !== null; item = inner.asSatisfies()) {
      const expr = item[0];
      inner = getTypedInnerExpression(expr);
    }
    const tag = inner.tag();
    if (tag === ExprTag.AsConst && this.rule.options.allowDirectConstAssertionInArrowFunctions && !inner.isAngleBracketAssertion())
      return null;
    if (tag === ExprTag.Fn) {
      this.visit(body);
      return null;
    }
    // `allowedNames` isn't checked here.
    return reportSpan;
  }
}

/** oxlint's `getTypedInnerExpression` */
function getTypedInnerExpression(e: Expr): Expr {
  "use inline";
  for (;;) {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.NonNull) break;
    e = kind.value;
  }
  return e;
}

/**
 * oxlint's `functionHasOverloadSignatures`: true if another declaration of the same variable has no body. For a
 * function without a name, true if the file has an `export default function ();`.
 */
function functionHasOverloadSignatures(func: Func): boolean {
  if (func.getName() !== null) {
    const funcSymbol = func.symbol();
    if (funcSymbol === null) return false;
    const file = funcSymbol.file;
    const variable = funcSymbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const found = all.some(item => {
      const it = newDeclaration(file, item);
      return it.kind === DeclarationTag.Fn && !it.value.eq(func) && !it.value.hasBody();
    });
    return found;
  }
  let found: boolean = false;
  for (const statement of body(func.file).each(Stmt)) {
    if (statement.isDefaultExport()) {
      const other = statement.asFn();
      if (other !== null && other.getName() === null && !other.eq(func) && !other.hasBody()) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** oxlint's `collect_overloaded_methods` */
function overloadedMethods(class_: Class): IdSet<Member> {
  const iterator: Pinned<Iter<Member>> = class_.members().iter();
  const set = pinned(HashSet.default2<[boolean, Bytes], typeof OfBooleanAndBytes>(OfBooleanAndBytes));
  for (let next: Member | null = iterator.next(Member); next !== null; next = iterator.next(Member)) {
    const f = (member: Member): [Member, boolean, [boolean, Bytes]] | null => {
      const kind = member.kind();
      const isMethod =
        kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor;
      const func = member.func();
      const func2 = func !== null ? (isMethod && member.key()?.isPrivate() !== true ? func : null) : null;
      if (func2 === null) return null;
      const hasBody = func2.hasBody();
      const isStatic = member.isStatic();
      const keyName = memberKeyName(member);
      if (keyName === null) return null;
      return [member, hasBody, [isStatic, keyName]];
    };
    const it = f(next);
    if (it === null) continue;
    if (!!it[1]) continue;
    const value = it[2];
    set.insert(value);
  }
  const members: Pinned<Iter<Member>> = class_.members().iter();
  const set2: Pinned<IdSet<Member>> = IdSet.default();
  for (let next: Member | null = members.next(Member); next !== null; next = members.next(Member)) {
    const f = (member: Member): [Member, boolean, [boolean, Bytes]] | null => {
      const kind = member.kind();
      const isMethod =
        kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter || kind === MemberKind.Constructor;
      const func = member.func();
      const func2 = func !== null ? (isMethod && member.key()?.isPrivate() !== true ? func : null) : null;
      if (func2 === null) return null;
      const hasBody = func2.hasBody();
      const isStatic = member.isStatic();
      const keyName = memberKeyName(member);
      if (keyName === null) return null;
      return [member, hasBody, [isStatic, keyName]];
    };
    const it = f(next);
    if (it === null) continue;
    let holds = it[1];
    if (holds) {
      const state = fxBuildHasherBuildHasher();
      const bytes = it[2];
      state.writeU8(bitOf(bytes[0]));
      const all = bytes[1];
      state.writeUsize(all.length);
      state.write(all);
      holds =
        set.places.find(state.finish(), i => {
          const item = set.all.room[i];
          const bytes = it[2];
          return item[0] === bytes[0] && isSame(item[1], bytes[1]);
        }) !== null;
    }
    if (!holds) continue;
    const it2 = it[0];
    set2.insert(it2);
  }
  return set2.moved();
}

const EXPLICIT_MODULE_BOUNDARY_TYPES_ON: Pinned<On> = On.new()
  .withStmts([
    StmtTag.Var,
    StmtTag.Fn,
    StmtTag.Class,
    StmtTag.Enum,
    StmtTag.Module,
    StmtTag.ExportDefault,
    StmtTag.ExportAssign,
    StmtTag.ExportNamed,
  ])
  .finish();
