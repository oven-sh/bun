"use on demand";
"use among threads";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { ExportSpec, Func, ImportSpec, KeyKindTag, Param, Prop } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, type List, body } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { asCallExpression, getInnerExpression, isReactComponentName, plain } from "../../oxlint/ast-util.ts";
import { isExportDeclaration } from "../../oxlint/import.ts";
import { fileExtension, fileName } from "../../oxlint/text.ts";
import { isEs6Component } from "../react.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, topLevelScope, variables } from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, FnKind, PropKind, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensure modules only export React components (and related HMR-safe items) for Fast Refresh compatibility. */
export class OnlyExportComponents implements Value {
  constructor(
    readonly allowExportNames: Pinned<Vec<Bytes>>,
    readonly allowConstantExport: boolean,
    readonly allowCompoundComponents: boolean,
    readonly customHocs: Pinned<Vec<Bytes>>,
    readonly checkJs: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.React, "only-export-components", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): OnlyExportComponents {
    const options2 = optionsObject(options, 0);
    const key = "allowExportNames";
    const allowExportNames = mappedList<string, Bytes>(objectStrings(options2, key).all(), item => bytesNear(item));
    const allowConstantExport = objectBoolOr(options2, "allowConstantExport", false);
    const allowCompoundComponents = objectBoolOr(options2, "allowCompoundComponents", false);
    const key2 = "customHOCs";
    const list = pinned(objectStrings(options2, key2));
    return new OnlyExportComponents(
      allowExportNames,
      allowConstantExport,
      allowCompoundComponents,
      /* customHocs */ mappedList<string, Bytes>(list.all(), item => bytesNear(item)),
      /* checkJs */ objectBoolOr(options2, "checkJS", false),
    );
  }

  start(file: File): true | null {
    const filename = fileName(file.path);
    const extension = "tsx";
    const fileExtension2 = fileExtension(file.path);
    if (!(fileExtension2 !== null && eqIgnoreAsciiCase(fileExtension2, bytesNear(extension)))) {
      const extension2 = "jsx";
      const fileExtension3 = fileExtension(file.path);
      if (!(fileExtension3 !== null && eqIgnoreAsciiCase(fileExtension3, bytesNear(extension2)))) {
        if (!this.checkJs) return null;
        const extension = "js";
        const fileExtension2 = fileExtension(file.path);
        if (!(fileExtension2 !== null && eqIgnoreAsciiCase(fileExtension2, bytesNear(extension)))) return null;
      }
    }
    const all: Lasting<Bytes[]> = [letters(".test."), letters(".spec."), letters(".cy."), letters(".stories.")];
    if (all.some(x => contains(filename, x))) return null;
    // A bare `import "react"` doesn't count. Something has to be imported from it.
    if (this.checkJs) {
      const found = body(file).some(Stmt, stmt => {
        const kind = stmt.kind();
        const import2 = kind.kind === StmtKindTag.Import ? kind.value : null;
        if (import2 === null) return false;
        return (
          import2.spec().is("react") && (import2.default() !== null || import2.namespace() !== null || !import2.named().isEmpty(ImportSpec))
        );
      });
      if (!found) return null;
    }
    return true;
  }

  finish(cx: Pinned<Cx<OnlyExportComponents>>): void {
    this.runOnce(cx);
  }

  runOnce(cx: Pinned<Cx<OnlyExportComponents>>): void {
    const self = this;
    const file = cx.base.file;
    const found = body(file).some(Stmt, stmt => {
      const kind = stmt.kind();
      const holds =
        kind.kind === StmtKindTag.ExportStar || kind.kind === StmtKindTag.ExportDefault
          ? true
          : kind.kind === StmtKindTag.ExportNamed
            ? !kind.value.items().isEmpty(ExportSpec)
            : stmt.isDefaultExport() || isExportDeclaration(stmt);
      return holds;
    });
    const analysis = pinned(ExportAnalysis.default());
    if (found) {
      const iters = pinned(new Records<Iter<Stmt>>(224));
      iters.push(body(file).iter());
      const pending = iters;
      const next = (): Stmt | null => {
        for (;;) {
          const last = pending.length - 1;
          if (pending.length === 0) return null;
          const stmt = pending.room[last].next(Stmt);
          if (stmt === null) {
            pending.length > 0 ? pinned(pending.pop()) : null;
            continue;
          }
          const kind = stmt.kind();
          if (kind.kind === StmtKindTag.Module) {
            const module = kind.value;
            pending.push(module.innermost().body().iter());
          }
          return stmt;
        }
      };
      for (let stmt = next(); stmt !== null; stmt = next()) self.analyzeExport(stmt, analysis, cx);
    }
    if (found && analysis.hasReactExport) {
      for (const span of analysis.nonComponentExports.all()) cx.report(span, NAMED_EXPORT_COMPONENTS).drop();
      for (const span of analysis.reactContextExports.all()) cx.report(span, REACT_CONTEXT).drop();
      return;
    }
    const message = found ? LOCAL_COMPONENTS : NO_EXPORT;
    // Caches whether a node is inside an `export`.
    const exported = pinned(AncestorMemo.default<true>());
    // Start of the declaration or function, and the name's span. Sorted by start, because oxlint reports in node
    // order.
    const localComponents = pinned(new Vec<[u32, Span]>());
    for (const item of file.stmtsOf(StmtTag.Var)) {
      const declaration = Stmt.fromRaw(file, item);
      const kind = declaration.kind();
      if (kind.kind !== StmtKindTag.Var) continue;
      const declarators = kind.value;
      // Only the first component of a declaration is reported.
      const varDecl = declarators.find(VarDecl, it => {
        const ident = it.pat().asIdent();
        return ident !== null && isReactComponentName(ident.bytes()) && self.canBeReactFunctionComponent(it.init());
      });
      if (varDecl !== null) {
        const node: Node = { kind: NodeKind.Stmt, value: declaration };
        if (
          !(
            exported.find(node, (child, given) => {
              let holds: boolean = false;
              if (child.kind === NodeKind.Stmt) {
                const it = child.value;
                if (it.isExported() || holdsFor(it.tag(), tag => tag === StmtTag.ExportDefault || tag === StmtTag.ExportNamed)) {
                  holds = true;
                }
              }
              return holds ? true : null;
            }) !== null
          )
        ) {
          localComponents.push([declaration.span().start, varDecl.pat().span()]);
        }
      }
    }
    const end = file.hir.fns.length;
    for (let i = 0; i < end; i++) {
      const it = Func.fromRaw(file, i >>> 0);
      if (!it.isInTree()) continue;
      const kind = it.kind();
      if (!(kind === FnKind.Decl || kind === FnKind.Expr)) continue;
      const id = it.getName();
      if (id !== null && isReactComponentName(id.bytes())) {
        const node: Node = { kind: NodeKind.Func, value: it };
        if (
          !(
            exported.find(node, (child, given) => {
              let holds: boolean = false;
              if (child.kind === NodeKind.Stmt) {
                const it = child.value;
                if (it.isExported() || holdsFor(it.tag(), tag => tag === StmtTag.ExportDefault || tag === StmtTag.ExportNamed)) {
                  holds = true;
                }
              }
              return holds ? true : null;
            }) !== null
          )
        ) {
          localComponents.push([it.estreeSpan().start, id.span()]);
        }
      }
    }
    sortSliceUnstableByKey<[u32, Span], u32>(localComponents.all(), it => it[0], u32Cmp);
    const spans = localComponents.all();
    for (const [, span] of spans) cx.report(span, message).drop();
  }

  isReactHoc(name: Name): boolean {
    return name.isAny(["memo", "forwardRef", "lazy"]) || this.customHocs.all().some(x => isSame(x, name.bytes()));
  }

  canBeReactFunctionComponent(init: Expr | null): boolean {
    if (init !== null) {
      if (this.allowCompoundComponents) {
        const kind = getInnerExpression(init).kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          return this.isCompoundComponent(properties);
        }
      }
      const jsInit = skipTsExpression(init);
      if (isArrowFunctionExpression(jsInit)) return true;
      const callExpression = asCallExpression(jsInit);
      const name = callExpression !== null ? asIdentifier(callExpression.callee()) : null;
      return name !== null && this.isReactHoc(name);
    }
    return false;
  }

  /** True if every property is a component, e.g. `{ Root, Label: () => <a /> }`. */
  isCompoundComponent(properties: List<Prop>): boolean {
    const self = this;
    // An anonymous function takes the property's name.
    if (!!properties.isEmpty(Prop)) return false;
    const found = properties.every(Prop, property => {
      const key = property.key();
      const keyKind = key !== null ? key.kind : null;
      const hasComponentName =
        keyKind !== null &&
        (keyKind.kind === KeyKindTag.Ident || keyKind.kind === KeyKindTag.String) &&
        isReactComponentName(keyKind.value.bytes());
      const kind = property.kind();
      if (!(kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method)) return false;
      const expr = property.value();
      return expr !== null && self.isCompoundComponentValue(expr, hasComponentName);
    });
    return found;
  }

  isCompoundComponentValue(expr: Expr, hasComponentName: boolean): boolean {
    const pending = pinned(new Vec<Expr>(64));
    pending.push(expr);
    // All of these have to be components.
    for (;;) {
      const expr = pending.length > 0 ? pending.pop() : null;
      const expr2 = expr !== null ? getInnerExpression(expr) : null;
      if (expr2 === null) break;
      let isComponent2 = !expr2.isChainRoot();
      if (isComponent2) {
        const kind = expr2.kind();
        switch (kind.kind) {
          case ExprKindTag.Ident: {
            const name = kind.value;
            isComponent2 = isReactComponentName(name.bytes());
            break;
          }
          case ExprKindTag.Dot: {
            const name = kind.name;
            isComponent2 = !expr2.isPrivateMember() && isReactComponentName(name.bytes());
            break;
          }
          case ExprKindTag.Fn: {
            const func = kind.value;
            if (func.isArrow()) {
              isComponent2 = func.params().getLen(Param) <= 2 && hasComponentName;
              break;
            }
            const func2 = kind.value;
            isComponent2 = func2.hasBody() && func2.params().getLen(Param) <= 2;
            if (isComponent2) {
              const name = func2.getName();
              isComponent2 = name !== null ? isReactComponentName(name.bytes()) : hasComponentName;
            }
            break;
          }
          case ExprKindTag.Cond: {
            const { yes, no } = kind;
            pending.pushAll(yes, no);
            isComponent2 = true;
            break;
          }
          case ExprKindTag.Call: {
            const call = kind.value;
            const callee = call.callee();
            // For these two, the first argument is the component.
            const expr = plain(callee);
            const exprKind = expr !== null ? expr.kind() : null;
            const validateArgument =
              exprKind !== null && exprKind.kind === ExprKindTag.Ident
                ? exprKind.value.isAny(["memo", "forwardRef"])
                : exprKind !== null && exprKind.kind === ExprKindTag.Dot
                  ? exprKind.name.name.isAny(["memo", "forwardRef"])
                  : false;
            const args = call.args().first(Expr);
            const argument = args !== null && args.tag() !== ExprTag.Spread ? args : null;
            if (argument !== null && validateArgument) pending.push(argument);
            isComponent2 = this.isCalleeHoc(callee) && (!validateArgument || argument !== null);
            break;
          }
          case ExprKindTag.TaggedTemplate: {
            const tagged = kind.value;
            isComponent2 = hasComponentName && this.isCalleeHoc(tagged.callee());
            break;
          }
          default:
            isComponent2 = false;
        }
      }
      if (!isComponent2) return false;
    }
    return true;
  }

  analyzeExport(stmt: Stmt, analysis: Pinned<ExportAnalysis>, cx: Pinned<Cx<OnlyExportComponents>>): void {
    const kind = stmt.kind();
    switch (kind.kind) {
      case StmtKindTag.ExportStar:
        if (!kind.typeOnly) {
          cx.report(stmt, EXPORT_ALL_COMPONENTS).drop();
          return;
        }
        break;
      case StmtKindTag.ExportDefault: {
        const declaration = kind.value;
        const expr = skipTsExpression(declaration);
        const object = getInnerExpression(declaration);
        if (this.allowCompoundComponents) {
          const kind = object.kind();
          if (kind.kind === ExprKindTag.Object) {
            const properties = kind.value;
            analysis.addExport(
              this.isCompoundComponent(properties)
                ? { kind: ExportTypeKind.ReactComponent }
                : { kind: ExportTypeKind.NonComponent, value: object.span() },
            );
            return;
          }
        }
        const callExpression = asCallExpression(expr);
        if (callExpression !== null && this.isHocCallExpression(callExpression)) {
          analysis.hasReactExport = true;
          return;
        }
        const name = asIdentifier(expr);
        if (name !== null) {
          analysis.addExport(this.classifyExportReference(cx.base.file, name, name, expr.span()));
          return;
        }
        cx.report(stmt, ANONYMOUS_COMPONENTS).drop();
        return;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        if (!export_.isTypeOnly()) {
          for (const exportSpec of export_.items().each(ExportSpec)) {
            const exported = exportSpec.exported();
            const local = exportSpec.local();
            let exportType: ExportType;
            if (exported.isString()) {
              exportType = { kind: ExportTypeKind.NonComponent, value: local.span() };
            } else {
              const name = exported.name.is("default") ? local : exported;
              const file = !export_.hasFrom() ? cx.base.file : null;
              exportType = this.classifyExportReference(file, name.name, local.name, local.span());
            }
            analysis.addExport(exportType);
          }
          return;
        }
        break;
      }
    }
    if (stmt.isDefaultExport()) {
      if (kind.kind === StmtKindTag.Fn) {
        const func = kind.value;
        const id = func.getName();
        if (id !== null) {
          analysis.addExport(this.classifyExport(id.bytes(), id.span(), true, null));
          return;
        }
        cx.report(func.estreeSpan(), ANONYMOUS_COMPONENTS).drop();
        return;
      }
      if (kind.kind === StmtKindTag.Class) {
        const class_ = kind.value;
        const id = class_.getName();
        if (id !== null) {
          analysis.addExport(
            isReactComponentName(id.bytes()) && isEs6Component({ kind: NodeKind.Class, value: class_ })
              ? { kind: ExportTypeKind.ReactComponent }
              : { kind: ExportTypeKind.NonComponent, value: id.span() },
          );
          return;
        }
        cx.report(class_.estreeSpan(), ANONYMOUS_COMPONENTS).drop();
        return;
      }
      return;
    }
    if (isExportDeclaration(stmt)) {
      switch (kind.kind) {
        case StmtKindTag.Var: {
          const declarators = kind.value;
          for (const declarator of declarators.each(VarDecl)) {
            const id = declarator.pat();
            const init = declarator.init();
            const name = id.asIdent();
            analysis.addExport(
              name !== null
                ? this.classifyExport(name.bytes(), id.span(), this.canBeReactFunctionComponent(init), init)
                : { kind: ExportTypeKind.NonComponent, value: id.span() },
            );
          }
          return;
        }
        case StmtKindTag.Fn: {
          const func = kind.value;
          const id = func.getName();
          if (id !== null) {
            analysis.addExport(this.classifyExport(id.bytes(), id.span(), true, null));
            return;
          }
          return;
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          const id = class_.getName();
          if (id !== null) {
            analysis.addExport(
              isReactComponentName(id.bytes()) && isEs6Component({ kind: NodeKind.Class, value: class_ })
                ? { kind: ExportTypeKind.ReactComponent }
                : { kind: ExportTypeKind.NonComponent, value: id.span() },
            );
            return;
          }
          return;
        }
        case StmtKindTag.Enum: {
          const tsEnum = kind.value;
          analysis.addExport({ kind: ExportTypeKind.NonComponent, value: tsEnum.getName().span() });
          return;
        }
        default:
          return;
      }
    }
  }

  /** `file` is the file that declares `localName`. Its initializer only counts if it's an object literal. */
  classifyExportReference(file: File | null, name: Name, localName: Name, span: Span): ExportType {
    let declarator: VarDecl | null;
    if (file !== null) {
      const f = (file: File): VarDecl | null => {
        const name = topLevelScope(file).getName(localName);
        if (name === null) return null;
        const nameFile = name.file;
        const variable = name.variable();
        const all: Lasting<Decl[]> = variable !== null ? variables(nameFile).declarationsOf(variable) : [];
        const name2 = topLevelScope(file).getName(localName);
        if (name2 === null) return null;
        const file2 = name2.file;
        const variable2 = name2.variable();
        const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
        let semanticDeclaration: Declaration | null = null;
        for (const decl of decls) {
          semanticDeclaration = newDeclaration(file2, decl);
          break;
        }
        if (semanticDeclaration === null) return null;
        const node2 = declarationNode(semanticDeclaration);
        if (node2 === null) return null;
        if (node2.kind === NodeKind.VarDecl) {
          const declarator = node2.value;
          return declarator.pat().asIdent() !== null ? declarator : null;
        }
        return null;
      };
      declarator = f(file);
    } else {
      declarator = null;
    }
    const expr = declarator !== null ? declarator.init() : null;
    const expr2 = expr !== null ? getInnerExpression(expr) : null;
    const init = expr2 !== null && expr2.tag() === ExprTag.Object ? expr2 : null;
    return this.classifyExport(name.bytes(), span, this.canBeReactFunctionComponent(init), init);
  }

  classifyExport(name: Bytes, span: Span, isFunction: boolean, init: Expr | null): ExportType {
    const isObject = init !== null && getInnerExpression(init).tag() === ExprTag.Object;
    const init2 = init !== null ? skipTsExpression(init) : null;
    const callExpr = init2 !== null ? asCallExpression(init2) : null;
    if (isReactComponentName(name)) {
      let holds: boolean = callExpr !== null && this.isCalleeHoc(callExpr.callee()) && !callExpr.args().isEmpty(Expr);
      if (!holds) {
        const expr = init2 !== null ? plain(init2) : null;
        const exprKind = expr !== null ? expr.kind() : null;
        holds =
          exprKind !== null &&
          exprKind.kind === ExprKindTag.Cond &&
          this.isReactComponentInitializer(exprKind.yes) &&
          this.isReactComponentInitializer(exprKind.no);
      }
      if (holds) return { kind: ExportTypeKind.ReactComponent };
    }
    if (
      this.allowExportNames.all().some(x => isSame(x, name)) ||
      (this.allowConstantExport && init2 !== null && isConstantExportExpression(init2))
    ) {
      return { kind: ExportTypeKind.Allowed };
    }
    if (isFunction) {
      return isReactComponentName(name) ? { kind: ExportTypeKind.ReactComponent } : { kind: ExportTypeKind.NonComponent, value: span };
    }
    if (isObject) return { kind: ExportTypeKind.NonComponent, value: span };
    if (callExpr !== null) {
      const callee = plain(callExpr.callee());
      if (callee !== null) {
        const kind = callee.kind();
        const holds =
          kind.kind === ExprKindTag.Ident
            ? kind.value.is("createContext")
            : kind.kind === ExprKindTag.Dot
              ? kind.name.name.is("createContext")
              : false;
        if (holds) return { kind: ExportTypeKind.ReactContext, value: span };
      }
      return { kind: ExportTypeKind.NonComponent, value: span };
    }
    if (init2 !== null && isNotReactComponentExpression(init2)) return { kind: ExportTypeKind.NonComponent, value: span };
    return isReactComponentName(name) ? { kind: ExportTypeKind.ReactComponent } : { kind: ExportTypeKind.NonComponent, value: span };
  }

  isReactComponentInitializer(expr: Expr): boolean {
    const expr2 = skipTsExpression(expr);
    if (isArrowFunctionExpression(expr2) || isNamedFunctionExpression(expr2)) return true;
    const identifier = asIdentifier(expr2);
    if (identifier !== null && isReactComponentName(identifier.bytes())) return true;
    const it = asCallExpression(expr2);
    return it !== null && this.isCalleeHoc(it.callee()) && !it.args().isEmpty(Expr);
  }

  /**
   * `memo`, `React.memo`, `memo.a`, `connect(..)`, and any call or member access on the result of calling one of
   * them.
   */
  isCalleeHoc(callee: Expr): boolean {
    let callee2 = callee;
    for (;;) {
      const at = plain(callee2);
      if (at === null) break;
      const kind = at.kind();
      switch (kind.kind) {
        case ExprKindTag.Call: {
          const innerCall = kind.value;
          if (asIdentifier(innerCall.callee())?.is("connect") === true) return true;
          callee2 = innerCall.callee();
          continue;
        }
        case ExprKindTag.Dot: {
          const { obj, name } = kind;
          if (!at.isPrivateMember()) {
            if (this.isReactHoc(name.name)) return true;
            const identifier = asIdentifier(obj);
            if (identifier !== null && this.isReactHoc(identifier)) return true;
            const callExpr = asCallExpression(obj);
            if (callExpr !== null) callee2 = callExpr.callee();
            else return false;
            continue;
          }
          break;
        }
        case ExprKindTag.Ident: {
          const name = kind.value;
          return this.isReactHoc(name);
        }
      }
      return false;
    }
    return false;
  }

  /** `memo(A)`, `memo(function A() {})`, `memo(forwardRef(A))` */
  isHocCallExpression(callExpr: Call): boolean {
    let callExpr2 = callExpr;
    for (;;) {
      const args = callExpr2.args().first(Expr);
      const exp = args !== null && this.isCalleeHoc(callExpr2.callee()) ? args : null;
      const expr = exp !== null ? skipTsExpression(exp) : null;
      if (expr === null) return false;
      const innerCall = asCallExpression(expr);
      if (innerCall !== null) callExpr2 = innerCall;
      else return asIdentifier(expr) !== null || isNamedFunctionExpression(expr);
    }
  }
}

const EXPORT_ALL_COMPONENTS: Message = Message.new("", "This rule can't verify that `export *` only exports components.");

const NAMED_EXPORT_COMPONENTS: Message = Message.new(
  "",
  "Fast refresh only works when a file only exports components. Use a new file to share constants or functions between components.",
);

const ANONYMOUS_COMPONENTS: Message = Message.new("", "Fast refresh can't handle anonymous components. Add a name to your export.");

const LOCAL_COMPONENTS: Message = Message.new(
  "",
  "Fast refresh only works when a file only exports components. Move your component(s) to a separate file.",
);

const NO_EXPORT: Message = Message.new("", "Fast refresh only works when a file has exports. Move your component(s) to a separate file.");

const REACT_CONTEXT: Message = Message.new(
  "",
  "Fast refresh only works when a file only exports components. Move your React context(s) to a separate file.",
);

class ExportAnalysis implements Value {
  constructor(
    public hasReactExport: boolean,
    readonly nonComponentExports: Inline<Pinned<Vec<Span>>>,
    readonly reactContextExports: Inline<Pinned<Vec<Span>>>,
  ) {}

  static default(): ExportAnalysis {
    "use inline";
    return new ExportAnalysis(false, new Vec<Span>(), new Vec<Span>());
  }

  addExport(this: Pinned<ExportAnalysis>, exportType: ExportType): void {
    switch (exportType.kind) {
      case ExportTypeKind.ReactComponent:
        this.hasReactExport = true;
        return;
      case ExportTypeKind.NonComponent: {
        const span = exportType.value;
        this.nonComponentExports.push(span);
        return;
      }
      case ExportTypeKind.ReactContext: {
        const span = exportType.value;
        this.reactContextExports.push(span);
        return;
      }
      case ExportTypeKind.Allowed:
        return;
    }
  }
}

const enum ExportTypeKind {
  ReactComponent,
  NonComponent,
  ReactContext,
  Allowed,
}
type ExportType =
  | { readonly kind: ExportTypeKind.ReactComponent }
  | { readonly kind: ExportTypeKind.NonComponent; readonly value: Span }
  | { readonly kind: ExportTypeKind.ReactContext; readonly value: Span }
  | { readonly kind: ExportTypeKind.Allowed };

/** Unwraps one `e as T` or `e satisfies T`. Nested ones stay. */
function skipTsExpression(exp: Expr): Expr {
  "use inline";
  const tag = exp.tag();
  if ((tag === ExprTag.As || tag === ExprTag.AsConst || tag === ExprTag.Satisfies) && !exp.isParenthesized()) return exp.operand() ?? exp;
  return exp;
}

function asIdentifier(e: Expr): Name | null {
  const expr = plain(e);
  if (expr === null) return null;
  return expr.asIdent();
}

/** `function a() {}`, not `function () {}` */
function isNamedFunctionExpression(e: Expr): boolean {
  const expr = plain(e);
  const it = expr !== null ? expr.asFn() : null;
  return it !== null && it.kind() === FnKind.Expr && it.getName() !== null;
}

function isArrowFunctionExpression(e: Expr): boolean {
  const expr = plain(e);
  const func = expr !== null ? expr.asFn() : null;
  return func !== null && func.isArrow();
}

/** A boolean, a number, a string, a template, `-a`, `a + b`. */
function isConstantExportExpression(e: Expr): boolean {
  if (!!e.isParenthesized()) return false;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.Template:
      return true;
    case ExprKindTag.Unary: {
      const op = kind.op;
      return !(op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec);
    }
    case ExprKindTag.Binary: {
      const { op, left } = kind;
      return (
        !(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || op === BinOp.Comma) && left.tag() !== ExprTag.PrivateIdentifier
      );
    }
    default:
      return false;
  }
}

function isNotReactComponentExpression(e: Expr): boolean {
  if (isConstantExportExpression(e)) return true;
  if (!!e.isParenthesized()) return false;
  if (e.isChainRoot()) return true;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
    case ExprKindTag.Await:
    case ExprKindTag.Cond:
    case ExprKindTag.Object:
    case ExprKindTag.This:
    case ExprKindTag.Unary:
      return true;
    case ExprKindTag.Binary: {
      const op = kind.op;
      if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
      return false;
    }
    default:
      return false;
  }
}
