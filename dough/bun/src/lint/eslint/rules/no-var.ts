"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { cut, startsWithText } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { Modifier, ModuleNameKind } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { type List, slice, span } from "../../ast/index.ts";
import { nodeAsStmt, nodeFromAstStmtStmt, nodeParent, nodeSpan } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationNameSpan,
  declarationNode,
  newDeclaration,
  nodeDeclaredSymbols,
  nodeScope,
  referenceList,
  variables as semanticVariables,
} from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isCallee, isFunction, isFunction_ExprExpr, isLoop, isStatementListParent } from "../../utils/ast-utils.ts";
import { isForInit } from "../../utils/estree-compat.ts";
import { ambientAncestorsHasAmbientTypescriptAncestor } from "../../utils/oxlint.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FLAGS_AMBIENT, FnKind, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

/** Require `let` or `const` instead of `var`. */
export class NoVar implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-var", Kind.Suggestion).withFixable(Fixable.Code).reportsOnExit();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Var]);
  }

  static new(given: Lasting<Json[]>): NoVar {
    return new NoVar();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoVar, Pinned<State>>>): void {
    // `const`, `let`
    const at = statement.span().start;
    if (at < cx.base.file.hir.text.length && (cx.base.file.hir.text[at] === 99 || cx.base.file.hir.text[at] === 108)) return;
    const declarations = statement.asVar();
    if (declarations === null) return;
    const varDecl = declarations.first(VarDecl);
    if (varDecl === null || varDecl.varKind() !== VarKind.Var) return;
    const span = statement.spanWithoutExport();
    const isOxlint = cx.base.file.language.isOxlint;
    const isEslint = !isOxlint && !cx.base.file.language.hasNoForeignConfig;
    // ESLint reports every ambient `var` that isn't directly in a `global` block, and projects have comments that
    // disable those reports. ESLint 8 reports that one too. oxlint reports `declare var`, but no `var` in an ambient
    // block.
    // Without either config, no ambient `var` is reported. It declares that a global exists. Only a `var` becomes a
    // property of `globalThis`, and only a `var` can be declared in two files, so with `let` the project would stop
    // type checking.
    const isAllowed = isEslint
      ? knowsTypescript(cx.base.file) && !statement.isExported() && isGlobalBlock(statement.parent())
      : (!isOxlint && (statement.flags() & FLAGS_AMBIENT) !== 0) ||
        ambientAncestorsHasAmbientTypescriptAncestor(cx.state.ambient, nodeFromAstStmtStmt(statement));
    if (isAllowed) return;
    // oxlint reports only the `var` keyword.
    const keyword = varKeyword(statement);
    const location = keyword !== null && isOxlint ? keyword : span;
    const gone = pinned(
      cx
        .report(location, UNEXPECTED_VAR)
        .calledWith(statement)
        .fix((fixer): Pinned<Fix> | null => {
          if (isOxlint) return fixAsOxlint(fixer, statement, declarations);
          const var_ = varKeyword(statement);
          if (var_ === null) return null;
          return cx.state.canFix(statement, declarations) ? pinned(fixerReplace(fixer, var_, "let")) : null;
        }),
    );
    gone.drop();
  }
}

const UNEXPECTED_VAR: Message = Message.new("unexpectedVar", "Unexpected var, use let or const instead.");

/** ESLint's `getEnclosingFunctionScope`. */
function getEnclosingFunctionScope(scope: Scope): Scope | null {
  const iterator = pinned(scope.chain());
  let found: Scope | null = null;
  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
    const kind = it.kind();
    if (kind === ScopeKind.Function || kind === ScopeKind.Global) {
      found = it;
      break;
    }
  }
  return found;
}

/** ESLint's `isReferencedInClosure`. */
function isReferencedInClosure(variable: SemanticSymbol): boolean {
  const enclosing = getEnclosingFunctionScope(variable.scope());
  const all = referenceList(variable.file).ofVariable(variable.index);
  const list = referenceList(variable.file).all.all();
  return all.some(x => {
    const enclosingFunctionScope = getEnclosingFunctionScope(new Reference(variable.file, list[x]).scope());
    return !(enclosingFunctionScope === null || enclosing === null
      ? enclosingFunctionScope === null && enclosing === null
      : enclosingFunctionScope.eq2(enclosing));
  });
}

/** ESLint's `isLoopAssignee`. */
function isLoopAssignee(statement: Stmt): boolean {
  const stmt = nodeAsStmt(statement.parent());
  const stmtKind = stmt !== null ? stmt.kind() : null;
  if (stmtKind !== null && (stmtKind.kind === StmtKindTag.ForIn || stmtKind.kind === StmtKindTag.ForOf)) {
    if (stmtKind.left.eq(statement)) return true;
  }
  return false;
}

/** The range of ESLint's `getScopeNode(statement)`. */
function scopeNodeSpan(statement: Stmt): Span {
  let child: Node = { kind: NodeKind.Stmt, value: statement };
  for (;;) {
    const parent = nodeParent(child);
    switch (parent.kind) {
      case NodeKind.File: {
        const file = parent.value;
        return span(file);
      }
      case NodeKind.Stmt: {
        const it = parent.value;
        switch (it.kind().kind) {
          case StmtKindTag.Block:
          case StmtKindTag.Switch:
          case StmtKindTag.For:
          case StmtKindTag.ForIn:
          case StmtKindTag.ForOf:
            return it.span();
        }
        break;
      }
      case NodeKind.Func: {
        const func = parent.value;
        if (func.kind() !== FnKind.StaticBlock && child.kind === NodeKind.Stmt) {
          // A function's body is a `BlockStatement`. A `StaticBlock` isn't a scope node.
          const body = func.bodySpan();
          if (body !== null) return body;
          break;
        }
        break;
      }
    }
    child = parent as Node;
  }
}

/** ESLint's `hasSelfReferenceInTDZ`. */
function hasSelfReferenceInTdz(declarator: VarDecl): boolean {
  const init = declarator.init();
  if (init === null) return false;
  const initSpan = !isFunction_ExprExpr(init) ? init.span() : null;
  const all = nodeDeclaredSymbols({ kind: NodeKind.VarDecl, value: declarator }).all();
  let found: boolean = false;
  for (const item of all) {
    const file = item.file;
    const variable = item.variable();
    const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
    const file2 = item.file;
    const variable2 = item.variable();
    const decls2: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file2).declarationsOf(variable2) : [];
    let declaration: Declaration | null = null;
    for (const item of decls2) {
      declaration = newDeclaration(file2, item);
      break;
    }
    let holds: boolean;
    if (declaration === null) {
      holds = false;
    } else {
      const id = declarationNameSpan(declaration);
      if (id === null) {
        holds = false;
      } else {
        let defaultValue: Expr | null;
        if (declaration.kind === DeclarationTag.Var || declaration.kind === DeclarationTag.Param) {
          const pat = declaration.value;
          const parent = pat.parent();
          switch (parent.kind) {
            case NodeKind.PatProp:
              defaultValue = parent.value.default();
              break;
            case NodeKind.PatElem:
              defaultValue = parent.value.default();
              break;
            case NodeKind.Param:
              defaultValue = parent.value.default();
              break;
            default:
              defaultValue = null;
          }
        } else {
          defaultValue = null;
        }
        const defaultSpan = defaultValue !== null ? defaultValue.span() : null;
        const ofVariable = referenceList(item.file).ofVariable(item.index);
        const list = referenceList(item.file).all.all();
        holds = ofVariable.some(x => {
          const reference = new Reference(item.file, list[x]);
          const at = reference.span();
          return (
            !reference.isInit() &&
            (at.start < id.start || (defaultSpan !== null && defaultSpan.contains(at)) || (initSpan !== null && initSpan.contains(at)))
          );
        });
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** Per-file caches for the fixes. */
export class State implements Value {
  constructor(
    /** The start offset of each function's first call. */
    readonly firstCalls: Inline<Pinned<IdMap<SemanticSymbol, u32>>>,
    /** ESLint's `isInLoop` */
    readonly loops: Inline<Pinned<AncestorMemo<boolean>>>,
    readonly ambient: Inline<Pinned<AncestorMemo<true>>>,
  ) {}

  moved(): State {
    return new State(this.firstCalls.moved(), this.loops.moved(), this.ambient.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      IdMap.default(() => HashMap.default2<u32, u32, typeof ManualsOfU32>(ManualsOfU32)),
      AncestorMemo.default(),
      AncestorMemo.default(),
    );
  }

  /** Returns the start offset of the first call to `function`. */
  firstCall(this: Pinned<State>, function_: SemanticSymbol): u32 {
    const to = this.firstCalls.ids.getOrInsertWithVec(function_.index, () => {
      const all = referenceList(function_.file).ofVariable(function_.index);
      const list = referenceList(function_.file).all.all();
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        const reference = new Reference(function_.file, list[item]);
        const expr = reference.expr();
        if (!(expr !== null && isCallee(expr))) continue;
        const start = reference.span().start;
        if (top === null || orderOf(start, top) < 0) {
          best = start;
          top = start;
        }
      }
      return best ?? 0xffffffff;
    });
    return aimed<u32>(to);
  }

  isInLoop(this: Pinned<State>, statement: Stmt): boolean {
    const isInLoop2 = this.loops.find(nodeFromAstStmtStmt(statement), (given, parent) => {
      if (isFunction(parent)) return false;
      return isLoop(parent) || null;
    });
    return isInLoop2 === true;
  }

  /** ESLint's `hasUnsafeHoistedFunctionReference`. `declarationStart` is the declarator's start offset. */
  hasUnsafeHoistedFunctionReference(this: Pinned<State>, variable: SemanticSymbol, declarationStart: u32): boolean {
    const home = variable.scope();
    const all = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    for (const item of all) {
      const reference = new Reference(variable.file, list[item]);
      if (reference.isInit() || reference.span().start < declarationStart) continue;
      let current = reference.scope().variableScope();
      while (!current.eq2(home)) {
        const node = current.node();
        if (node.kind === NodeKind.Func) {
          const func = node.value;
          if (func.kind() === FnKind.Decl && func.hasBody()) {
            const name = func.getName();
            if (name !== null) {
              const parent = current.parent();
              const function_ = parent !== null ? parent.getName(name.name) : null;
              if (function_ !== null && this.firstCall(function_) < declarationStart) return true;
            }
          }
        }
        const upper = current.parent();
        if (upper !== null) current = upper.variableScope();
        else break;
      }
    }
    return false;
  }

  /** ESLint's `canFix`. */
  canFix(this: Pinned<State>, statement: Stmt, declarations: List<VarDecl>): boolean {
    const parent = statement.parent();
    // Its parent is an `ExportNamedDeclaration`.
    if (statement.isExported() || parent.kind === NodeKind.Case) return false;
    const isInStatementList =
      isStatementListParent(parent) ||
      (parent.kind === NodeKind.Stmt && parent.value.tag() === StmtTag.Module && knowsTypescript(statement.file));
    if (!isInStatementList && !isForInit(statement)) return false;
    // The checks that don't need the references come first. After them every variable is declared once, so its
    // references are only scanned for one declaration.
    const variables = pinned(nodeDeclaredSymbols({ kind: NodeKind.Stmt, value: statement }));
    const found = variables.all().some(item => {
      let kind = item.scope().kind() === ScopeKind.Global;
      if (!kind) {
        const file = item.file;
        const variable = item.variable();
        const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
        const file2 = item.file;
        const variable2 = item.variable();
        const decls2: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file2).declarationsOf(variable2) : [];
        kind = decls2.length >= 2;
      }
      return kind || item.getName().is("let");
    });
    if (found || declarations.some(VarDecl, declaration => hasSelfReferenceInTdz(declaration))) return false;
    const scopeNode = scopeNodeSpan(statement);
    const scope = nodeScope({ kind: NodeKind.Stmt, value: statement });
    const symbols = variables.all();
    let holds: boolean = false;
    for (const symbol2 of symbols) {
      const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
      const list = referenceList(symbol2.file).all.all();
      let holds2: boolean;
      if (
        ofVariable.some(x => !scopeNode.contains(new Reference(symbol2.file, list[x]).span())) ||
        scope.resolveName(symbol2.getName())?.eq(symbol2) !== true
      ) {
        // A `catch` parameter shadows it.
        holds2 = true;
      } else {
        const file = symbol2.file;
        const variable = symbol2.variable();
        const decls: Lasting<Decl[]> = variable !== null ? semanticVariables(file).declarationsOf(variable) : [];
        const file2 = symbol2.file;
        const variable2 = symbol2.variable();
        const decls2: Lasting<Decl[]> = variable2 !== null ? semanticVariables(file2).declarationsOf(variable2) : [];
        let declaration: Declaration | null = null;
        for (const item of decls2) {
          declaration = newDeclaration(file2, item);
          break;
        }
        const semanticDeclaration = declaration;
        const declarator = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
        if (declarator === null) {
          holds2 = true;
        } else {
          const declarationStart = nodeSpan(declarator).start;
          const ofVariable = referenceList(symbol2.file).ofVariable(symbol2.index);
          const list = referenceList(symbol2.file).all.all();
          holds2 =
            ofVariable.some(x => {
              const reference = new Reference(symbol2.file, list[x]);
              return !reference.isInit() && reference.span().start < declarationStart;
            }) || this.hasUnsafeHoistedFunctionReference(symbol2, declarationStart);
        }
      }
      if (holds2) {
        holds = true;
        break;
      }
    }
    if (holds) return false;
    if (this.isInLoop(statement)) {
      if (variables.all().some(x => isReferencedInClosure(x))) return false;
      if (!isLoopAssignee(statement) && !declarations.every(VarDecl, declaration => declaration.init() !== null)) return false;
    }
    return true;
  }
}

/** True if the rule treats TypeScript's blocks as ESLint 9 and later do. ESLint 8's rule only knows JavaScript. */
function knowsTypescript(file: File): boolean {
  return file.language.eslintMajor >= 9;
}

/** True if `node` is a `global { }` block. */
function isGlobalBlock(node: Node): boolean {
  const stmt = nodeAsStmt(node);
  const module = stmt !== null ? stmt.asModule() : null;
  return module !== null && module.getName().kind === ModuleNameKind.Global;
}

/** Returns the `var` keyword of `statement`, which can come after modifiers. */
function varKeyword(statement: Stmt): Span | null {
  const source = statement.file.hir.text;
  const last = statement.modifiers().last(Modifier);
  const start = last !== null ? skipTrivia(source, last.span().end) : statement.span().start;
  if (start > source.length) return null;
  return startsWithText(cut(source, start), "var") ? Span.new(start, (start + 3) >>> 0) : null;
}

/**
 * oxlint's `isWrittenTo`: true if one of the variables is assigned after the declaration. A default value counts as
 * an assignment, and an array pattern's rest element isn't checked.
 */
function oxlintIsWrittenTo(pat: Pat): boolean {
  const pending = pinned(new Vec<Pat>(96));
  pending.push(pat);
  while (pending.length > 0) {
    const pat = pending.pop();
    const kind = pat.kind();
    switch (kind.kind) {
      case PatKindTag.Missing:
        break;
      case PatKindTag.Ident: {
        const it = pat.symbol();
        let holds: boolean;
        if (it !== null) {
          const all = referenceList(it.file).ofVariable(it.index);
          const list = referenceList(it.file).all.all();
          holds = all.some(x => {
            const reference = new Reference(it.file, list[x]);
            return reference.isWrite() && !reference.isInit();
          });
        } else {
          holds = false;
        }
        if (holds) return true;
        break;
      }
      case PatKindTag.Object: {
        const props = kind.value;
        if (props.some(PatProp, prop => prop.default() !== null)) return true;
        for (const prop of props.each(PatProp)) pending.push(prop.value());
        break;
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        if (elems.some(PatElem, elem => elem.default() !== null)) return true;
        for (const elem of elems.each(PatElem)) {
          if (elem.isRest()) continue;
          const pat = elem.pat();
          if (pat === null) continue;
          pending.push(pat);
        }
        break;
      }
    }
  }
  return false;
}

/**
 * oxlint 1.87's fix. There's none if a variable is referenced outside the declaration's parent. The keyword is `const`
 * if nothing is assigned later and every variable has an initializer. The fix replaces the whole declaration, so that
 * no other fix changes it in the same pass.
 */
function fixAsOxlint(fixer: File, statement: Stmt, declarations: List<VarDecl>): Pinned<Fix> | null {
  const var_ = varKeyword(statement);
  if (var_ === null) return null;
  // A variable can't escape the file. A parameter's default value is outside the function's body.
  const parent = statement.parent();
  let enclosingSpan: Span | null;
  matched: {
    if (statement.isExported()) {
      enclosingSpan = statement.span();
      break matched;
    }
    switch (parent.kind) {
      case NodeKind.Stmt:
        enclosingSpan = parent.value.span();
        break matched;
      case NodeKind.Case:
        enclosingSpan = parent.value.span();
        break matched;
      case NodeKind.Func:
        enclosingSpan = parent.value.bodySpan();
        break matched;
    }
    enclosingSpan = null;
  }
  if (enclosingSpan !== null) {
    const enclosingSpan2 = enclosingSpan;
    const isBody = statement.parent().kind === NodeKind.Func;
    let escapes: boolean = false;
    for (const it of declarations.each(VarDecl)) {
      it.pat().forEachBinding(pat => {
        // oxlint doesn't count a parameter getting its default value as a reference.
        const patIt = pat.symbol();
        let holds: boolean;
        if (patIt !== null) {
          const all = referenceList(patIt.file).ofVariable(patIt.index);
          const list = referenceList(patIt.file).all.all();
          holds = all.some(x => {
            const it = new Reference(patIt.file, list[x]);
            return !enclosingSpan2.contains(it.span()) && !(isBody && it.isInit());
          });
        } else {
          holds = false;
        }
        escapes ||= holds;
      });
    }
    if (escapes) return null;
  }
  const found = declarations.some(VarDecl, it => it.init() === null || oxlintIsWrittenTo(it.pat()));
  const span = statement.spanWithoutExport();
  const before = slice(fixer, Span.before(span.start, var_));
  const after = slice(fixer, Span.after(var_, span.end));
  const keyword = found ? letters("let") : letters("const");
  return fixerReplace<Span, Pinned<Buf>>(fixer, span, concat(before, keyword, after));
}
