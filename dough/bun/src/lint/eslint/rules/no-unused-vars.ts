"use on demand";
"use among threads";
import { Buf, utf8Of } from "../../../../rust/buf.ts";
import { startsWithText } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { displayed, stripPrefixOfText, stripSuffixOfText } from "../../../../rust/formatting.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { type Class, type Func, type Import, ImportSpec, Member, Modifier, ModuleNameKind, Param, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAsFunc, nodeAsStmt, nodeEnclosingFunction, nodeParent } from "../../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Fix, Removal, fixerRemove, fixerReplace } from "../../fix.ts";
import { Global } from "../../language.ts";
import { nameInGlobalComment } from "../../linter/globals/index.ts";
import { globalsInComments, isExportedInComments } from "../../linter/per-file.ts";
import {
  objectBoolOr,
  objectRegex,
  objectStr as lintOptionsObjectStr,
  optionsObject,
  optionsStr as lintOptionsOptionsStr,
} from "../../options.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DECLARATION_KINDS_CLASS_NAME,
  DECLARATION_KINDS_FUNCTION_NAME,
  DECLARATION_KINDS_VARIABLE,
  type Declaration,
  DeclarationTag,
  Reference,
  type Scope,
  ScopeKind,
  SemanticSymbol,
  declarationIsCatchParameter,
  declarationNameSpan,
  declarationNode,
  fileScope,
  isGlobalMarkedUsed,
  newDeclaration,
  referenceList,
  topLevelScope,
  variables,
} from "../../semantic/index.ts";
import { type Variable, VariableKindTag, globalVariable, isClassName } from "../../semantic/variable.ts";
import { Variables } from "../../semantic/variables.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { TokenKind, type TokensToken, tokensAfter, tokensBefore } from "../../tokens/index.ts";
import { isFunctionWithBody, isLoop } from "../../utils/ast-utils.ts";
import { isClosingBraceToken, isOpeningBraceToken, isSemicolonToken } from "../../utils/eslint-utils/token-predicate.ts";
import { estreeSpan as estreeCompatEstreeSpan, getNodeByRangeIndex } from "../../utils/estree-compat.ts";
import { hasModuleSyntax } from "../../utils/oxlint.ts";
import {
  Walks,
  getRhsNode,
  hasRestSibling,
  isDefinedInArrayPattern,
  isReadForItself,
  isReferencedInArrayPattern,
} from "../../utils/ts-scope/collect-unused-variables.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, FLAGS_ABSTRACT, FLAGS_STATIC, FnKind, MemberKind, PropKind, UnOp, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const REQUIRE_OR_MODULE_ETC_BITS: Lasting<u32[]> = bitsOfNames(["require", "module", "exports"]);

/** Disallow unused variables. */
export class NoUnusedVars implements Value {
  constructor(
    readonly vars: Vars,
    readonly args: Args,
    public ignoreRestSiblings: boolean,
    readonly checksCaughtErrors: boolean,
    readonly ignoreClassWithStaticInitBlock: boolean,
    readonly ignoreUsingDeclarations: boolean,
    readonly reportUsedIgnorePattern: boolean,
    public varsIgnorePattern: Pattern | null,
    public argsIgnorePattern: Pattern | null,
    readonly caughtErrorsIgnorePattern: Pattern | null,
    readonly destructuredArrayIgnorePattern: Pattern | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unused-vars", Kind.Problem).getHasSuggestions().recommended().reportsAtTheEnd().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  start(this: Pinned<NoUnusedVars>, given: File): true | null {
    return true;
  }

  /** ESLint's `getVariableDescription`. */
  description(this: Pinned<NoUnusedVars>, kind: VariableType): [string, Pattern | null] {
    switch (kind) {
      case VariableType.ArrayDestructure:
        return ["elements of array destructuring", this.destructuredArrayIgnorePattern];
      case VariableType.CatchClause:
        return ["caught errors", this.caughtErrorsIgnorePattern];
      case VariableType.Parameter:
        return ["args", this.argsIgnorePattern];
      default:
        return ["vars", this.varsIgnorePattern];
    }
  }

  /**
   * `additional` in ESLint's `getDefinedMessageData` and `getAssignedMessageData`. Empty for `^_` when there's no config
   * file, because it's the default there and [the hint](Self::hint) mentions it.
   */
  unusedMessageData(this: Pinned<NoUnusedVars>, kind: VariableType, file: File): string {
    const description = this.description(kind);
    if (description[1] !== null) {
      const pattern = description[1];
      if (file.language.hasNoForeignConfig && pattern.source() === "^_") return "";
    }
    if (description[1] !== null) {
      const description2 = description[0];
      const pattern = description[1];
      return `. Allowed unused ${description2} must match ${pattern.text}`;
    }
    return "";
  }

  /** The `additional` of `getUsedIgnoredMessageData`. */
  usedIgnoredMessageData(this: Pinned<NoUnusedVars>, kind: VariableType): string {
    "use inline";
    const description = this.description(kind);
    if (description[1] !== null) {
      const description2 = description[0];
      const pattern = description[1];
      return `. Used ${description2} must not match ${pattern.text}`;
    }
    return "";
  }

  /** Reports a variable whose name matches an ignore pattern, if it's used. */
  reportIfUsed(
    this: Pinned<NoUnusedVars>,
    cx: Pinned<Cx<Pinned<NoUnusedVars>>>,
    variable: Variable,
    isMarkedAsUsed: boolean,
    given: [Name, Declaration],
    kind: VariableType,
  ): void {
    const [name, def] = given;
    if (!this.reportUsedIgnorePattern || !(isMarkedAsUsed || isUsedVariable(variable))) return;
    const at = nameSpan(def);
    if (at === null) return;
    cx.report(at, USED_IGNORED_VAR).data("varName", name).data("additional", this.usedIgnoredMessageData(kind)).drop();
  }

  /** ESLint's `hasRestSpreadSibling`. */
  hasRestSpreadSibling(this: Pinned<NoUnusedVars>, variable: Variable): boolean {
    if (!this.ignoreRestSiblings) return false;
    const variableSymbol = variable.symbol();
    const all: Lasting<SemanticSymbol[]> = variableSymbol !== null ? [variableSymbol] : [];
    let found: boolean = false;
    outer: for (const part of all) {
      const file = part.file;
      const partVariable = part.variable();
      const decls: Lasting<Decl[]> = partVariable !== null ? variables(file).declarationsOf(partVariable) : [];
      for (const decl of decls) {
        const it = newDeclaration(file, decl);
        const kind = variable.kind;
        const holds: boolean =
          kind.kind === VariableKindTag.NameInClass && it.kind === DeclarationTag.Class
            ? kind.class_.eq2(it.value)
            : kind.kind === VariableKindTag.NameInClass
              ? false
              : true;
        if (!holds) continue;
        if (
          (it.kind === DeclarationTag.Var || it.kind === DeclarationTag.Param) &&
          hasRestSibling({ kind: NodeKind.Pat, value: it.value })
        ) {
          found = true;
          break outer;
        }
      }
    }
    if (found) return true;
    const list = referenceList(variable.file);
    const symbol = variable.symbol();
    const candidates = symbol !== null ? list.ofVariable(symbol.index) : list.unresolvedNamed(variable.getName().atom);
    const kind = variable.kind;
    let isAll: boolean;
    switch (kind.kind) {
      case VariableKindTag.Declared: {
        const symbol2 = kind.value;
        isAll = !isClassName(symbol2);
        break;
      }
      case VariableKindTag.FileArguments:
        isAll = true;
        break;
      case VariableKindTag.NameInClass:
      case VariableKindTag.Global:
        isAll = false;
        break;
    }
    const rawReferences = referenceList(variable.file).all.all();
    let holds: boolean = false;
    for (const candidate of candidates) {
      const reference = new Reference(variable.file, rawReferences[candidate]);
      if (!(isAll || reference.variable()?.eq(variable) === true)) continue;
      if (hasRestSibling(reference.node())) {
        holds = true;
        break;
      }
    }
    return holds;
  }

  check(this: Pinned<NoUnusedVars>, symbol: SemanticSymbol, cx: Pinned<Cx<Pinned<NoUnusedVars>>>): void {
    // Without `reportUsedIgnorePattern`, a used variable is never reported.
    if (!this.reportUsedIgnorePattern && isObviouslyUsed(symbol)) return;
    const file = symbol.file;
    const symbolVariable = symbol.variable();
    const all: Lasting<Decl[]> = symbolVariable !== null ? variables(file).declarationsOf(symbolVariable) : [];
    let found: Declaration | null = null;
    for (const item of all) {
      const it = newDeclaration(file, item);
      if (it.kind !== DeclarationTag.Other) {
        found = it;
        break;
      }
    }
    const def = found;
    if (def === null) return;
    let variableType: VariableType;
    matched: {
      switch (def.kind) {
        case DeclarationTag.Param:
          variableType = VariableType.Parameter;
          break matched;
        case DeclarationTag.Var:
          if (declarationIsCatchParameter(def)) {
            variableType = VariableType.CatchClause;
            break matched;
          }
          break;
        case DeclarationTag.Fn: {
          const func = def.value;
          if (func.kind() !== FnKind.Decl) return;
          break;
        }
        case DeclarationTag.Class: {
          const class_ = def.value;
          if (class_.owner().kind !== NodeKind.Stmt) return;
          break;
        }
        case DeclarationTag.Module: {
          const module = def.value;
          if (module.getName().kind !== ModuleNameKind.Ident) return;
          break;
        }
      }
      variableType = VariableType.Variable;
    }
    let kind: VariableType = variableType;
    const name = symbol.getName();
    if (this.vars === Vars.Local && symbol.scope().kind() === ScopeKind.Global) return;
    const isMarkedAsUsed = symbol.isMarkedUsed();
    if (isMarkedAsUsed && !this.reportUsedIgnorePattern) return;
    const variable = symbol.variableIn(symbol.scope());
    const pattern = this.destructuredArrayIgnorePattern;
    if (pattern !== null && pattern.test(name)) {
      let isDefined = isDefinedInArrayPattern(def);
      if (!isDefined) {
        const list = referenceList(variable.file);
        const variableSymbol = variable.symbol();
        const candidates = variableSymbol !== null ? list.ofVariable(variableSymbol.index) : list.unresolvedNamed(variable.getName().atom);
        const kind = variable.kind;
        let isAll: boolean;
        switch (kind.kind) {
          case VariableKindTag.Declared: {
            const symbol2 = kind.value;
            isAll = !isClassName(symbol2);
            break;
          }
          case VariableKindTag.FileArguments:
            isAll = true;
            break;
          case VariableKindTag.NameInClass:
          case VariableKindTag.Global:
            isAll = false;
            break;
        }
        const rawReferences = referenceList(variable.file).all.all();
        let holds: boolean = false;
        for (const candidate of candidates) {
          const reference = new Reference(variable.file, rawReferences[candidate]);
          if (!(isAll || reference.variable()?.eq(variable) === true)) continue;
          if (isReferencedInArrayPattern(reference)) {
            holds = true;
            break;
          }
        }
        isDefined = holds;
      }
      if (isDefined) {
        this.reportIfUsed(cx, variable, isMarkedAsUsed, [name, def], VariableType.ArrayDestructure);
        // The name of a function expression.
        // The name of a class expression.
        return;
      }
    }
    if (this.ignoreClassWithStaticInitBlock && def.kind === DeclarationTag.Class) {
      const class_ = def.value;
      if (class_.members().some(Member, member => member.kind() === MemberKind.StaticBlock)) return;
    }
    let function_: Func | null;
    if (def.kind === DeclarationTag.Param) {
      const pat = def.value;
      const astNodeNode = declarationNode(def);
      const func = astNodeNode !== null ? nodeAsFunc(astNodeNode) : null;
      function_ = func ?? nodeEnclosingFunction({ kind: NodeKind.Pat, value: pat });
    } else {
      function_ = null;
    }
    if (kind === VariableType.CatchClause && !this.checksCaughtErrors) return;
    if (kind === VariableType.Parameter) {
      if (
        this.args === Args.None ||
        (function_ !== null && holdsFor(function_, func => isSetter(func) || func.kind() === FnKind.IndexSignature))
      )
        return;
    }
    const pattern2 = this.description(kind)[1];
    if (pattern2 !== null && pattern2.test(name)) {
      this.reportIfUsed(cx, variable, isMarkedAsUsed, [name, def], kind);
      return;
    }
    if (
      isMarkedAsUsed ||
      isUsedVariable(variable) ||
      isExported(def) ||
      (this.ignoreUsingDeclarations && usesExplicitResourceManagement(def)) ||
      this.hasRestSpreadSibling(variable)
    )
      return;
    if (this.args === Args.AfterUsed && def.kind === DeclarationTag.Param) {
      const pat = def.value;
      const estree = estreeParent({ kind: EstreeKind.Identifier, value: pat });
      if (estree.kind === EstreeKind.Function) {
        const func = estree.value;
        if (!isAfterLastUsedArg(func, symbol)) return;
      }
    }
    const at = nameSpan(def);
    if (at === null) return;
    // The last assignment in the function that declares the variable, if there is one.
    const scope = symbol.scope().variableScope();
    let isAssigned: boolean = false;
    let lastWrite: Reference | null = null;
    const list = referenceList(variable.file);
    const variableSymbol = variable.symbol();
    const candidates = variableSymbol !== null ? list.ofVariable(variableSymbol.index) : list.unresolvedNamed(variable.getName().atom);
    const variableKind = variable.kind;
    let isAll: boolean;
    switch (variableKind.kind) {
      case VariableKindTag.Declared: {
        const variableKindSymbol = variableKind.value;
        isAll = !isClassName(variableKindSymbol);
        break;
      }
      case VariableKindTag.FileArguments:
        isAll = true;
        break;
      case VariableKindTag.NameInClass:
      case VariableKindTag.Global:
        isAll = false;
        break;
    }
    const rawReferences = referenceList(variable.file).all.all();
    for (const candidate of candidates) {
      const reference = new Reference(variable.file, rawReferences[candidate]);
      if (!(isAll || reference.variable()?.eq(variable) === true)) continue;
      if (!reference.isWrite()) continue;
      isAssigned = true;
      if (reference.scope().variableScope().eq2(scope)) lastWrite = reference as Reference | null;
    }
    if (this.destructuredArrayIgnorePattern !== null && isDefinedInArrayPattern(def)) kind = VariableType.ArrayDestructure as VariableType;
    const gone = pinned(
      cx
        .report(lastWrite !== null ? identifierSpan(lastWrite) : at, UNUSED_VAR)
        .data("varName", name)
        .data("action", isAssigned ? "assigned a value" : "defined")
        .data("additional", this.unusedMessageData(kind, cx.base.file))
        .hint(this.hint(def, kind))
        .suggestWith(REMOVE_VAR, [["varName", name.bytes()]], (fixer): Pinned<Fix> | null => {
          if (!cx.base.file.language.hasNoForeignConfig) return handleFixes(fixer, variable, def, at);
          const fix = handleFixes(fixer, variable, def, at);
          if (!(fix !== null && isSafeToRemoveWithoutReview(symbol, def))) return null;
          if (fix.text.length !== 0) return fix;
          // If the statement was the only thing on its lines, remove the lines too.
          return new Fix(Removal.of(cx.base.file.hir.text, fix.span).withoutLeftovers(), fix.text.moved());
        }),
    );
    gone.drop();
  }

  /** Reports the unreferenced names in `/* global a, b * /` comments. */
  checkGlobalComments(this: Pinned<NoUnusedVars>, cx: Pinned<Cx<Pinned<NoUnusedVars>>>): void {
    const file = cx.base.file;
    for (const item of globalsInComments(file)) {
      const name = item.name;
      if (item.comments.length === 0) continue;
      const comment = item.comments.room[0];
      // A name that the script also declares is checked as a declared variable.
      if (
        item.setting === Global.Off ||
        isGlobalMarkedUsed(file, name) ||
        fileScope(file).getBytes(name) !== null ||
        isExportedInComments(file, name)
      )
        continue;
      const variable = globalVariable(file, name);
      if (variable === null) continue;
      if (isUsedVariable(variable) || this.hasRestSpreadSibling(variable)) continue;
      cx.report(nameInGlobalComment(file, comment, name), UNUSED_VAR)
        .data("varName", name)
        .data("action", "defined")
        .data("additional", "")
        .drop();
    }
  }

  /** The hint for an unused variable. `def` is its first definition. */
  hint(this: Pinned<NoUnusedVars>, def: Declaration, kind: VariableType): string {
    switch (def.kind) {
      case DeclarationTag.Var: {
        const pat = def.value;
        if (declarationIsCatchParameter(def) && pat.parent().kind === NodeKind.VarDecl) {
          // If the handler throws, the caught error should be the `cause`, so don't suggest removing the parameter.
          const node = nodeParent(pat.parent());
          if (node.kind === NodeKind.Stmt) {
            const kind = node.value.kind();
            if (kind.kind === StmtKindTag.Try && kind.handler !== null) {
              const body = kind.handler.asBlock();
              if (body !== null && body.some(Stmt, stmt => stmt.tag() === StmtTag.Throw)) return "";
            }
          }
          return "The parameter is optional. Write catch { }.";
        }
        const defPat = def.value;
        if (hasRestSibling({ kind: NodeKind.Pat, value: defPat })) return "To omit a property this way, turn on ignoreRestSiblings.";
        break;
      }
      case DeclarationTag.Param: {
        const pat = def.value;
        if (hasRestSibling({ kind: NodeKind.Pat, value: pat })) return "To omit a property this way, turn on ignoreRestSiblings.";
        break;
      }
      case DeclarationTag.ImportDefault:
      case DeclarationTag.ImportNamespace:
      case DeclarationTag.ImportSpec:
      case DeclarationTag.ImportEquals:
        return "";
    }
    const pattern = this.description(kind)[1];
    if (pattern !== null && pattern.source() === "^_") return "Remove it, or prefix it with _.";
    return "";
  }

  static new(options: Lasting<Json[]>): NoUnusedVars {
    const object = optionsObject(options, 0);
    const optionsStr = lintOptionsOptionsStr(options, 0) ?? lintOptionsObjectStr(object, "vars");
    const vars = optionsStr !== null && optionsStr === "local" ? Vars.Local : Vars.All;
    const objectStr = lintOptionsObjectStr(object, "args");
    return new NoUnusedVars(
      vars,
      objectStr !== null && objectStr === "all" ? Args.All : objectStr !== null && objectStr === "none" ? Args.None : Args.AfterUsed,
      /* ignoreRestSiblings */ objectBoolOr(object, "ignoreRestSiblings", false),
      /* checksCaughtErrors */ lintOptionsObjectStr(object, "caughtErrors") !== "none",
      /* ignoreClassWithStaticInitBlock */ objectBoolOr(object, "ignoreClassWithStaticInitBlock", false),
      /* ignoreUsingDeclarations */ objectBoolOr(object, "ignoreUsingDeclarations", false),
      /* reportUsedIgnorePattern */ objectBoolOr(object, "reportUsedIgnorePattern", false),
      /* varsIgnorePattern */ Pattern.new(object, "varsIgnorePattern"),
      /* argsIgnorePattern */ Pattern.new(object, "argsIgnorePattern"),
      /* caughtErrorsIgnorePattern */ Pattern.new(object, "caughtErrorsIgnorePattern"),
      /* destructuredArrayIgnorePattern */ Pattern.new(object, "destructuredArrayIgnorePattern"),
    );
  }

  finish(this: Pinned<NoUnusedVars>, cx: Pinned<Cx<Pinned<NoUnusedVars>>>): void {
    const all = variables(cx.base.file).list.all();
    for (let symbol = 0; symbol < all.length; symbol++) {
      if (Variables.isImplicit(all[symbol])) continue;
      const symbol2 = SemanticSymbol.at(cx.base.file, symbol >>> 0);
      this.check(symbol2, cx);
    }
    if (this.vars === Vars.All) this.checkGlobalComments(cx);
  }
}

export const enum Vars {
  All,
  Local,
}

export const enum Args {
  All,
  AfterUsed,
  None,
}

export const UNUSED_VAR: Message = Message.new("unusedVar", "'{{varName}}' is {{action}} but never used{{additional}}.");
export const USED_IGNORED_VAR: Message = Message.new("usedIgnoredVar", "'{{varName}}' is marked as ignored but is used{{additional}}.");
const REMOVE_VAR: Message = Message.new("removeVar", "Remove unused variable '{{varName}}'.");

/** One of the `..IgnorePattern` options. */
export class Pattern implements Value {
  constructor(
    /** `null` means `^_`, the most common pattern and the default with no config file. It's matched without JavaScriptCore. */
    readonly regex: Pinned<Regex> | null,
    /** `String(regex)` */
    readonly text: string,
  ) {}

  static new(options: Lasting<[Pinned<Buf>, Json][]>, key: string): Pattern | null {
    const source = lintOptionsObjectStr(options, key);
    if (!(source !== null && source !== "")) return null;
    if (source === "^_") return new Pattern(null, "/^_/u");
    const optionsRegex = objectRegex(options, key, "u");
    if (optionsRegex === null) return null;
    return new Pattern(optionsRegex, displayed(optionsRegex));
  }

  test(name: Name): boolean {
    const regex = this.regex;
    if (regex !== null) return regex.test(name.bytes());
    return startsWithText(name.bytes(), "_");
  }

  /** The pattern as written in the config. */
  source(): string {
    "use inline";
    const rest = stripPrefixOfText(this.text, utf8Of(ch("/")));
    const x = rest !== null ? stripSuffixOfText(rest, "/u") : null;
    return x ?? this.text;
  }
}

/** How a message describes a variable, which also decides which ignore pattern it mentions. */
export const enum VariableType {
  ArrayDestructure,
  CatchClause,
  Parameter,
  Variable,
}

/** Returns the `VarDecl` that the pattern `pat` is part of. */
function declarator(pat: Pat): VarDecl | null {
  const parent = pat.parent();
  if (parent.kind === NodeKind.VarDecl) return parent.value;
  const node2 = declarationNode({ kind: DeclarationTag.Var, value: pat });
  if (node2 === null) return null;
  if (node2.kind === NodeKind.VarDecl) return node2.value;
  return null;
}

/** The range of ESLint's `def.name`. */
function nameSpan(def: Declaration): Span | null {
  "use inline";
  if (def.kind === DeclarationTag.Var || def.kind === DeclarationTag.Param) {
    const pat = def.value;
    return estreeCompatEstreeSpan({ kind: NodeKind.Pat, value: pat });
  }
  return declarationNameSpan(def);
}

/** The range of ESLint's `reference.identifier`. */
function identifierSpan(reference: Reference): Span {
  const node = reference.node();
  if (node.kind === NodeKind.Pat) {
    const pat = node.value;
    return estreeCompatEstreeSpan({ kind: NodeKind.Pat, value: pat });
  }
  return reference.span();
}

/** ESLint's `isExported`. */
function isExported(def: Declaration): boolean {
  let statement: Stmt | null;
  switch (def.kind) {
    case DeclarationTag.Var: {
      const pat = def.value;
      const varDecl = declarator(pat);
      statement = varDecl !== null ? nodeAsStmt(varDecl.parent()) : null;
      break;
    }
    case DeclarationTag.Fn: {
      const func = def.value;
      statement = nodeAsStmt(func.owner());
      break;
    }
    case DeclarationTag.Class: {
      const class_ = def.value;
      statement = nodeAsStmt(class_.owner());
      break;
    }
    case DeclarationTag.Interface:
      statement = def.value.stmt();
      break;
    case DeclarationTag.TypeAlias:
      statement = def.value.stmt();
      break;
    case DeclarationTag.Enum:
      statement = def.value.stmt();
      break;
    case DeclarationTag.Module:
      statement = def.value.stmt();
      break;
    case DeclarationTag.ImportEquals:
      statement = def.value.stmt();
      break;
    default:
      statement = null;
  }
  return statement !== null && statement.isExported();
}

/** ESLint's `usesExplicitResourceManagement`. */
function usesExplicitResourceManagement(def: Declaration): boolean {
  if (def.kind === DeclarationTag.Var) {
    const pat = def.value;
    const it = declarator(pat);
    if (it === null) return false;
    const varKind = it.varKind();
    return varKind === VarKind.Using || varKind === VarKind.AwaitUsing;
  }
  return false;
}

/**
 * ESLint's `isSelfReference` with `getFunctionDefinitions`: `reference` is in a function that the variable names, or
 * is initialized with.
 */
function isSelfReference(variable: Variable, reference: Reference): boolean {
  const symbol = variable.symbol();
  if (symbol === null) return false;
  const file = symbol.file;
  const symbolVariable = symbol.variable();
  const all: Lasting<Decl[]> = symbolVariable !== null ? variables(file).declarationsOf(symbolVariable) : [];
  let found: boolean = false;
  for (const item of all) {
    const f = (def: Declaration): Scope | null => {
      if (def.kind === DeclarationTag.Fn) return def.value.scope();
      if (def.kind === DeclarationTag.Var) {
        const pat = def.value;
        const varDecl = declarator(pat);
        if (varDecl === null) return null;
        const init = varDecl.init();
        if (init === null) return null;
        const fn = init.asFn();
        if (fn === null) return null;
        return fn.scope();
      }
      return null;
    };
    const scope = f(newDeclaration(file, item));
    if (scope === null) continue;
    if (scope.contains(reference.scope())) {
      found = true;
      break;
    }
  }
  return found;
}

/** ESLint's `isForInOfRef`. */
function isForInOfRef(reference: Reference): boolean {
  const expr = reference.expr();
  const node: Node = expr !== null ? { kind: NodeKind.Expr, value: expr } : reference.node();
  let target: Node;
  if (node.kind === NodeKind.Pat) {
    const pat = node.value;
    const patParent = pat.parent();
    if (patParent.kind === NodeKind.VarDecl) {
      const declaration = patParent.value;
      target = nodeParent(declaration.parent());
    } else {
      return false;
    }
  } else if (node.kind === NodeKind.Expr) {
    target = node.value.parent();
  } else {
    return false;
  }
  if (target.kind !== NodeKind.Stmt) return false;
  let target2: Stmt = target.value;
  if (target2.isWrapper()) {
    const parent2 = target2.parent();
    if (parent2.kind === NodeKind.Stmt) target2 = parent2.value;
  }
  const kind = target2.kind();
  if (!(kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf)) return false;
  const body = kind.body;
  const bodyKind = body.kind();
  const first: Stmt | null = bodyKind.kind === StmtKindTag.Block ? bodyKind.value.first(Stmt) : body;
  return first !== null && first.tag() === StmtTag.Return;
}

/** ESLint's `isUsedVariable`, except for the `eslintUsed` check. */
function isUsedVariable(variable: Variable): boolean {
  let rhs: Expr | null = null;
  let walks: Pinned<Walks> | null = null;
  const list = referenceList(variable.file);
  const symbol = variable.symbol();
  const candidates = symbol !== null ? list.ofVariable(symbol.index) : list.unresolvedNamed(variable.getName().atom);
  const kind = variable.kind;
  let isAll: boolean;
  switch (kind.kind) {
    case VariableKindTag.Declared: {
      const symbol2 = kind.value;
      isAll = !isClassName(symbol2);
      break;
    }
    case VariableKindTag.FileArguments:
      isAll = true;
      break;
    case VariableKindTag.NameInClass:
    case VariableKindTag.Global:
      isAll = false;
      break;
  }
  const all = referenceList(variable.file).all.all();
  let found: boolean = false;
  for (const candidate of candidates) {
    const reference = new Reference(variable.file, all[candidate]);
    if (!(isAll || reference.variable()?.eq(variable) === true)) continue;
    let holds: boolean;
    if (isForInOfRef(reference)) {
      holds = true;
    } else {
      // Only a write reference can be an assignment's left side or an update's operand, and without an earlier
      // assignment there's no right side to be in.
      let isForItself: boolean = false;
      if (reference.isWrite() || rhs !== null) {
        if (walks === null) walks = Walks.default();
        isForItself = isReadForItself(reference, rhs, walks);
        rhs = getRhsNode(reference, rhs, walks);
      }
      holds = reference.isRead() && !isForItself && !isSelfReference(variable, reference);
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Fast path: true if the first reference that reads `symbol` is enough to prove `isUsedVariable`. That's the case
 * for nearly every variable.
 */
function isObviouslyUsed(symbol: SemanticSymbol): boolean {
  const kinds = symbol.declarationKinds();
  // A variable that's never modified is never an assignment's left side, so it's never read just to update itself.
  if ((kinds & DECLARATION_KINDS_CLASS_NAME) === DECLARATION_KINDS_CLASS_NAME || symbol.hasModifyingReferences()) return false;
  // A reference directly in the function that declares the variable can't be inside a function the variable names.
  const namesFunctions = (kinds & (DECLARATION_KINDS_VARIABLE | DECLARATION_KINDS_FUNCTION_NAME)) !== 0;
  const all = referenceList(symbol.file).ofVariable(symbol.index);
  const list = referenceList(symbol.file).all.all();
  let found: Reference | null = null;
  for (const item of all) {
    const reference = new Reference(symbol.file, list[item]);
    if (reference.isRead()) {
      found = reference;
      break;
    }
  }
  return found !== null && (!namesFunctions || found.scope().variableScope().eq2(symbol.scope().variableScope()));
}

/**
 * True if, in ESLint, `func` is the `value` of a `Property` or `MethodDefinition` whose `kind` is `"set"`. An abstract
 * setter is a `TSAbstractMethodDefinition`, and a setter in an interface or type literal is a `TSMethodSignature`.
 */
function isSetter(func: Func): boolean {
  if (func.kind() !== FnKind.Setter) return false;
  const owner = func.owner();
  return !(owner.kind === NodeKind.Member && (owner.value.isSignature() || (owner.value.flags() & FLAGS_ABSTRACT) !== 0));
}

/** True if `pat` is the first occurrence of the parameter `symbol`: `function (a, b, a) {}` */
export function isFirstParameterNamed(symbol: SemanticSymbol, pat: Pat): boolean {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  let first: Pat | null = null;
  for (const item of all) {
    const def = newDeclaration(file, item);
    const pat = def.kind === DeclarationTag.Param ? def.value : null;
    if (pat !== null) {
      first = pat;
      break;
    }
  }
  return first !== null && first.eq(pat);
}

/** Returns the start offset of `func`'s last used parameter (its first occurrence), or 0. */
function lastUsedArg(func: Func): u32 {
  let last: u32 = 0;
  const thisParam = func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  for (const param of all) {
    param.pat().forEachBinding(pat => {
      const it = pat.symbol();
      if (it !== null) {
        const ofVariable = referenceList(it.file).ofVariable(it.index);
        referenceList(it.file).all.all();
        const ofVariable2 = referenceList(it.file).ofVariable(it.index);
        referenceList(it.file).all.all();
        if ((0 < ofVariable2.length || it.isMarkedUsed()) && isFirstParameterNamed(it, pat)) {
          last = Math.max(last, pat.span().start);
          return;
        }
      }
    });
  }
  for (let param: Param | null = iterator.next(Param); param !== null; param = iterator.next(Param)) {
    param.pat().forEachBinding(pat => {
      const it = pat.symbol();
      if (it !== null) {
        const ofVariable = referenceList(it.file).ofVariable(it.index);
        referenceList(it.file).all.all();
        const ofVariable2 = referenceList(it.file).ofVariable(it.index);
        referenceList(it.file).all.all();
        if ((0 < ofVariable2.length || it.isMarkedUsed()) && isFirstParameterNamed(it, pat)) {
          last = Math.max(last, pat.span().start);
          return;
        }
      }
    });
  }
  return last;
}

/** ESLint's `isAfterLastUsedArg`, for a parameter `symbol` of `func`. */
function isAfterLastUsedArg(func: Func, symbol: SemanticSymbol): boolean {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  let best: u32 | null = null;
  let top: u32 | null = null;
  for (const item of all) {
    const def = newDeclaration(file, item);
    const x = def.kind === DeclarationTag.Param ? def.value.span().start : null;
    if (x === null) continue;
    if (top === null || orderOf(x, top) < 0) {
      best = x;
      top = x;
    }
  }
  return best === null || lastUsedArg(func) <= best;
}

/** A node that can have a `...` or a default value. */
const enum HolderKind {
  Prop,
  Elem,
  Param,
}
type Holder =
  | { readonly kind: HolderKind.Prop; readonly value: PatProp }
  | { readonly kind: HolderKind.Elem; readonly value: PatElem }
  | { readonly kind: HolderKind.Param; readonly value: Param };

/** An ESTree node that's part of a binding pattern, or has one. */
const enum EstreeKind {
  Identifier,
  ArrayPattern,
  ObjectPattern,
  /** In an `ObjectPattern`. */
  Property,
  RestElement,
  AssignmentPattern,
  VariableDeclarator,
  /** A `FunctionDeclaration`, a `FunctionExpression` or an `ArrowFunctionExpression`. */
  Function,
  CatchClause,
  Other,
}
type Estree =
  | { readonly kind: EstreeKind.Identifier; readonly value: Pat }
  | { readonly kind: EstreeKind.ArrayPattern; readonly value: Pat }
  | { readonly kind: EstreeKind.ObjectPattern; readonly value: Pat }
  | { readonly kind: EstreeKind.Property; readonly value: PatProp }
  | { readonly kind: EstreeKind.RestElement; readonly value: Holder }
  | { readonly kind: EstreeKind.AssignmentPattern; readonly value: Holder }
  | { readonly kind: EstreeKind.VariableDeclarator; readonly value: VarDecl }
  | { readonly kind: EstreeKind.Function; readonly value: Func }
  | { readonly kind: EstreeKind.CatchClause }
  | { readonly kind: EstreeKind.Other };

function estreeOf(pat: Pat): Estree {
  switch (pat.kind().kind) {
    case PatKindTag.Object:
      return { kind: EstreeKind.ObjectPattern, value: pat };
    case PatKindTag.Array:
      return { kind: EstreeKind.ArrayPattern, value: pat };
    case PatKindTag.Ident:
    case PatKindTag.Missing:
      return { kind: EstreeKind.Identifier, value: pat };
  }
}

/** Returns the pattern that contains a `PatProp` or `PatElem` whose parent is `node`. */
function estreeFromOwner(node: Node): Estree {
  "use inline";
  if (node.kind === NodeKind.Pat) {
    const pat = node.value;
    return estreeOf(pat);
  }
  return { kind: EstreeKind.Other };
}

function estreeAboveParam(param: Param): Estree {
  const func = param.func();
  if (func !== null && !param.isParameterProperty() && isFunctionWithBody(func)) return { kind: EstreeKind.Function, value: func };
  return { kind: EstreeKind.Other };
}

function estreeParent(self: Estree): Estree {
  let pat: Pat;
  switch (self.kind) {
    case EstreeKind.Identifier:
      pat = self.value;
      break;
    case EstreeKind.ArrayPattern:
      pat = self.value;
      break;
    case EstreeKind.ObjectPattern:
      pat = self.value;
      break;
    case EstreeKind.AssignmentPattern: {
      const x = self.value;
      switch (x.kind) {
        case HolderKind.Prop:
          return { kind: EstreeKind.Property, value: x.value };
        case HolderKind.Elem:
          return estreeFromOwner(x.value.parent());
        case HolderKind.Param:
          return estreeAboveParam(x.value);
      }
      unreachable();
    }
    case EstreeKind.Property:
      return estreeFromOwner(self.value.parent());
    case EstreeKind.RestElement: {
      const x = self.value;
      switch (x.kind) {
        case HolderKind.Prop:
          return estreeFromOwner(x.value.parent());
        case HolderKind.Elem:
          return estreeFromOwner(x.value.parent());
        case HolderKind.Param:
          return estreeAboveParam(x.value);
      }
      unreachable();
    }
    case EstreeKind.VariableDeclarator:
    case EstreeKind.Function:
    case EstreeKind.CatchClause:
    case EstreeKind.Other:
      return { kind: EstreeKind.Other };
  }
  const patParent = pat.parent();
  switch (patParent.kind) {
    case NodeKind.PatProp: {
      const it = patParent.value;
      if (it.isRest()) return { kind: EstreeKind.RestElement, value: { kind: HolderKind.Prop, value: it } };
      const patParentIt = patParent.value;
      if (patParentIt.default() !== null) {
        return { kind: EstreeKind.AssignmentPattern, value: { kind: HolderKind.Prop, value: patParentIt } };
      }
      return { kind: EstreeKind.Property, value: patParent.value };
    }
    case NodeKind.PatElem: {
      const it = patParent.value;
      if (it.isRest()) return { kind: EstreeKind.RestElement, value: { kind: HolderKind.Elem, value: it } };
      const patParentIt = patParent.value;
      if (patParentIt.default() !== null) {
        return { kind: EstreeKind.AssignmentPattern, value: { kind: HolderKind.Elem, value: patParentIt } };
      }
      return estreeFromOwner(patParent.value.parent());
    }
    case NodeKind.Param: {
      const it = patParent.value;
      if (it.isRest()) return { kind: EstreeKind.RestElement, value: { kind: HolderKind.Param, value: it } };
      const patParentIt = patParent.value;
      if (patParentIt.default() !== null) {
        return { kind: EstreeKind.AssignmentPattern, value: { kind: HolderKind.Param, value: patParentIt } };
      }
      return estreeAboveParam(patParent.value);
    }
    case NodeKind.VarDecl:
      if (declarationIsCatchParameter({ kind: DeclarationTag.Var, value: pat })) return { kind: EstreeKind.CatchClause };
      return { kind: EstreeKind.VariableDeclarator, value: patParent.value };
    default:
      return { kind: EstreeKind.Other };
  }
}

function estreeSpan(self: Estree): Span {
  switch (self.kind) {
    case EstreeKind.Identifier: {
      const pat = self.value;
      return estreeCompatEstreeSpan({ kind: NodeKind.Pat, value: pat });
    }
    case EstreeKind.ArrayPattern: {
      const pat = self.value;
      return estreeCompatEstreeSpan({ kind: NodeKind.Pat, value: pat });
    }
    case EstreeKind.ObjectPattern: {
      const pat = self.value;
      return estreeCompatEstreeSpan({ kind: NodeKind.Pat, value: pat });
    }
    case EstreeKind.Property:
      return self.value.span();
    case EstreeKind.RestElement: {
      const x = self.value;
      switch (x.kind) {
        case HolderKind.Prop:
          return x.value.span();
        case HolderKind.Elem:
          return x.value.span();
        case HolderKind.Param:
          return estreeCompatEstreeSpan({ kind: NodeKind.Param, value: x.value });
      }
      unreachable();
    }
    case EstreeKind.AssignmentPattern: {
      const x = self.value;
      switch (x.kind) {
        case HolderKind.Prop: {
          const it = x.value;
          return Span.new(it.value().span().start, it.span().end);
        }
        case HolderKind.Elem:
          return x.value.span();
        case HolderKind.Param:
          return estreeCompatEstreeSpan({ kind: NodeKind.Param, value: x.value });
      }
      unreachable();
    }
    case EstreeKind.VariableDeclarator:
      return self.value.span();
    case EstreeKind.Function: {
      const func = self.value;
      return estreeCompatEstreeSpan({ kind: NodeKind.Func, value: func });
    }
    case EstreeKind.CatchClause:
    case EstreeKind.Other:
      return Span.default();
  }
}

function propertyCount(object: Pat): usize {
  const kind = object.kind();
  if (kind.kind === PatKindTag.Object) return kind.value.getLen(PatProp);
  return 0;
}

/** ESLint's `hasSingleElement`. */
function hasSingleElement(array: Pat): boolean {
  const kind = array.kind();
  if (kind.kind === PatKindTag.Array) {
    const elements = kind.value;
    const iterator: Pinned<Iter<PatElem>> = elements.iter();
    let count = 0;
    let count2 = 0;
    while (count2 < 2) {
      const next: PatElem | null = iterator.next(PatElem);
      if (next === null) break;
      if (next.pat() === null) continue;
      count2++;
      count++;
    }
    if (count === 1) return true;
  }
  return false;
}

function paramCount(func: Func): usize {
  return func.params().getLen(Param) + bitOf(func.thisParam() !== null);
}

/**
 * The ESLint function to run next, on a node further out. In ESLint they call each other, which takes a stack frame
 * per level of the pattern, and the parser accepts deeper patterns than the stack can handle.
 */
const enum StepKind {
  Done,
  Variables,
  NestedObjectVariable,
  NestedArrayVariable,
  RestInPattern,
}
type Step =
  | { readonly kind: StepKind.Done; readonly value: Pinned<Fix> | null }
  | { readonly kind: StepKind.Variables; readonly value: Estree }
  | { readonly kind: StepKind.NestedObjectVariable; readonly value: Estree }
  | { readonly kind: StepKind.NestedArrayVariable; readonly value: Estree }
  | { readonly kind: StepKind.RestInPattern; readonly value: Estree };

/** ESLint's `handleFixes`. */
class Fixes implements Value {
  constructor(
    readonly fixer: File,
    readonly file: File,
  ) {}

  before(at: Span): TokensToken | null {
    return tokensBefore(this.file, at).next();
  }

  after(at: Span): TokensToken | null {
    return tokensAfter(this.file, at).next();
  }

  isBefore(at: Span, text: string): boolean {
    return this.before(at)?.is(text) === true;
  }

  isAfter(at: Span, text: string): boolean {
    return this.after(at)?.is(text) === true;
  }

  remove(start: u32, end: u32): Pinned<Fix> | null {
    "use inline";
    return pinned(fixerRemove(this.fixer, Span.new(start, end)));
  }

  /** Removes `at` and the token before it. */
  removeWithPrevious(at: Span): Pinned<Fix> | null {
    const before = this.before(at);
    if (before === null) return null;
    return this.remove(before.raw.start, at.end);
  }

  /** Removes `at` and the two tokens before it. */
  removeWithTwoPrevious(at: Span): Pinned<Fix> | null {
    const iterator = pinned(tokensBefore(this.file, at));
    let found: TokensToken | null = null;
    let count = 0;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (!(count++ >= 1)) continue;
      found = next;
      break;
    }
    if (found === null) return null;
    return this.remove(found.raw.start, at.end);
  }

  /** Removes `at` and the token after it. */
  removeWithNext(at: Span): Pinned<Fix> | null {
    const start = at.start;
    const after = this.after(at);
    if (after === null) return null;
    return this.remove(start, after.raw.end);
  }

  /** ESLint's `isClosingBraceOfBlock`. */
  isClosingBraceOfBlock(token: TokensToken): boolean {
    if (!isClosingBraceToken(token)) return false;
    const nodeByRangeIndex = getNodeByRangeIndex(this.file, token.raw.start);
    switch (nodeByRangeIndex.kind) {
      case NodeKind.Stmt: {
        const statement = nodeByRangeIndex.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Block || kind.kind === StmtKindTag.Switch) return true;
        return false;
      }
      case NodeKind.Func: {
        const func = nodeByRangeIndex.value;
        if (func.kind() !== FnKind.Decl) return false;
        const bodySpan = func.bodySpan();
        return bodySpan !== null && bodySpan.end === token.raw.end;
      }
      case NodeKind.Class: {
        const class_ = nodeByRangeIndex.value;
        if (class_.owner().kind === NodeKind.Stmt) return true;
        return false;
      }
      default:
        return false;
    }
  }

  /** `next && isDeclarationNotSafeToRemove(next, previous)` */
  isNotSafeToRemove(next: TokensToken | null, previous: TokensToken | null): boolean {
    "use inline";
    return (
      next !== null &&
      (next.raw.kind === TokenKind.String ||
        (previous !== null && !isSemicolonToken(previous) && !isOpeningBraceToken(previous) && !this.isClosingBraceOfBlock(previous)))
    );
  }

  /** Removes a whole declaration, unless that could change how the surrounding code parses. */
  removeDeclaration(at: Span): Pinned<Fix> | null {
    if (this.isNotSafeToRemove(this.after(at), this.before(at))) return null;
    return pinned(fixerRemove(this.fixer, at));
  }

  /** Removes one of `statement`'s several declarators. */
  removeDeclarator(declarator: VarDecl, statement: Stmt, isLast: boolean): Pinned<Fix> | null {
    const span = declarator.span();
    const previous = this.before(span);
    if (previous === null) return null;
    if (!previous.is(",")) return this.removeWithNext(span);
    if (isLast && statement.semicolon() === null) {
      const next = this.after(statement.span());
      const iterator = pinned(tokensBefore(this.file, span));
      let lastRemaining: TokensToken | null = null;
      let count = 0;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!(count++ >= 1)) continue;
        lastRemaining = next;
        break;
      }
      if (this.isNotSafeToRemove(next, lastRemaining)) return null;
    }
    return this.remove(previous.raw.start, span.end);
  }

  /** ESLint's `fixFunctionParameters`. */
  fixFunctionParameters(node: Estree): Pinned<Fix> | null {
    const estree = estreeParent(node);
    if (estree.kind !== EstreeKind.Function) return null;
    const func = estree.value;
    const span = estreeSpan(node);
    if (paramCount(func) === 1) return pinned(fixerRemove(this.fixer, span));
    if (this.isBefore(span, "(") && this.isAfter(span, ",")) return this.removeWithNext(span);
    return this.removeWithPrevious(span);
  }

  runSteps(step: Step): Pinned<Fix> | null {
    for (;;) {
      let step3: Step;
      switch (step.kind) {
        case StepKind.Done:
          return step.value;
        case StepKind.Variables: {
          const node = step.value;
          step3 = this.variables(node);
          break;
        }
        case StepKind.NestedObjectVariable: {
          const node = step.value;
          step3 = this.nestedObjectVariable(node);
          break;
        }
        case StepKind.NestedArrayVariable: {
          const node = step.value;
          step3 = this.nestedArrayVariable(node);
          break;
        }
        case StepKind.RestInPattern: {
          const node = step.value;
          step3 = this.restInPattern(node);
          break;
        }
      }
      step = step3;
    }
  }

  fixVariables(node: Estree): Pinned<Fix> | null {
    return this.runSteps({ kind: StepKind.Variables, value: node });
  }

  fixNestedArrayVariable(node: Estree): Pinned<Fix> | null {
    return this.runSteps({ kind: StepKind.NestedArrayVariable, value: node });
  }

  fixRestInPattern(node: Estree): Pinned<Fix> | null {
    return this.runSteps({ kind: StepKind.RestInPattern, value: node });
  }

  /** The part of ESLint's `fixVariables` for a pattern that's the whole `id` of `declarator`. */
  fixWholeDeclarator(declarator: VarDecl): Pinned<Fix> | null {
    const statement = nodeAsStmt(declarator.parent());
    if (statement === null) return null;
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Var) return null;
    const declarations = kind.value;
    if (isLoop(statement.parent())) return null;
    if (declarations.getLen(VarDecl) === 1) return this.removeDeclaration(statement.spanWithoutExport());
    const isLast = declarations.last(VarDecl)?.eq(declarator) === true;
    return this.removeDeclarator(declarator, statement, isLast);
  }

  /** ESLint's `fixVariables`. */
  variables(node: Estree): Step {
    const parent = estreeParent(node);
    if (parent.kind === EstreeKind.VariableDeclarator) {
      const declarator = parent.value;
      return { kind: StepKind.Done, value: this.fixWholeDeclarator(declarator) };
    }
    if (this.isBefore(estreeSpan(node), ":") && estreeParent(parent).kind === EstreeKind.ObjectPattern)
      return this.objectWithValueSeparator(node);
    return { kind: StepKind.Done, value: this.fixFunctionParameters(node) };
  }

  /** ESLint's `fixNestedObjectVariable`. */
  nestedObjectVariable(node: Estree): Step {
    const property = estreeParent(node);
    const object = estreeParent(property);
    if (object.kind !== EstreeKind.ObjectPattern) return { kind: StepKind.Done, value: null };
    const pat = object.value;
    if (propertyCount(pat) === 1) {
      if (estreeParent(estreeParent(object)).kind === EstreeKind.ObjectPattern) {
        return { kind: StepKind.NestedObjectVariable, value: object };
      }
      return { kind: StepKind.Variables, value: object };
    }
    const span = estreeSpan(property);
    if (this.isBefore(span, "{")) return { kind: StepKind.Done, value: this.removeWithNext(span) };
    return { kind: StepKind.Done, value: this.removeWithPrevious(span) };
  }

  /** ESLint's `fixNestedArrayVariable`. */
  nestedArrayVariable(node: Estree): Step {
    const parent = estreeParent(node);
    if (parent.kind !== EstreeKind.ArrayPattern) return { kind: StepKind.Done, value: null };
    const array = parent.value;
    if (hasSingleElement(array)) {
      const rest = estreeParent(parent);
      if (rest.kind === EstreeKind.ArrayPattern) return { kind: StepKind.NestedArrayVariable, value: parent };
      if (this.isBefore(estreeSpan(parent), ":")) return { kind: StepKind.Variables, value: parent };
      if (rest.kind === EstreeKind.RestElement) return { kind: StepKind.RestInPattern, value: rest };
      return { kind: StepKind.Variables, value: parent };
    }
    const span = estreeSpan(node);
    if (this.isBefore(span, ",") && this.isAfter(span, "]")) return { kind: StepKind.Done, value: this.removeWithPrevious(span) };
    return { kind: StepKind.Done, value: pinned(fixerRemove(this.fixer, span)) };
  }

  /** ESLint's `fixObjectWithValueSeparator`. */
  objectWithValueSeparator(node: Estree): Step {
    const object = estreeParent(estreeParent(node));
    if (object.kind === EstreeKind.ObjectPattern) {
      const pat = object.value;
      if (propertyCount(pat) === 1 && estreeParent(object).kind === EstreeKind.ArrayPattern)
        return { kind: StepKind.NestedArrayVariable, value: object };
    }
    return { kind: StepKind.NestedObjectVariable, value: node };
  }

  /** ESLint's `fixRestInPattern`. */
  restInPattern(node: Estree): Step {
    const span = estreeSpan(node);
    const parent = estreeParent(node);
    switch (parent.kind) {
      case EstreeKind.Function: {
        const func = parent.value;
        if (paramCount(func) === 1) return { kind: StepKind.Done, value: pinned(fixerRemove(this.fixer, span)) };
        return { kind: StepKind.Done, value: this.removeWithPrevious(span) };
      }
      case EstreeKind.ArrayPattern: {
        const array = parent.value;
        if (hasSingleElement(array)) {
          if (estreeParent(parent).kind === EstreeKind.ArrayPattern) return { kind: StepKind.NestedArrayVariable, value: parent };
          return { kind: StepKind.Variables, value: parent };
        }
        return { kind: StepKind.Done, value: this.removeWithPrevious(span) };
      }
      default:
        return { kind: StepKind.Done, value: null };
    }
  }

  /** The identifier is the whole `id` of `declarator`: `var a = b`. */
  fixDeclaredIdentifier(declarator: VarDecl): Pinned<Fix> | null {
    const statement = nodeAsStmt(declarator.parent());
    if (statement === null) return null;
    const kind = statement.kind();
    if (kind.kind !== StmtKindTag.Var) return null;
    const declarations = kind.value;
    if (declarations.getLen(VarDecl) > 1) {
      const isLast = declarations.last(VarDecl)?.eq(declarator) === true;
      return this.removeDeclarator(declarator, statement, isLast);
    }
    const parent = statement.parent();
    if (parent.kind === NodeKind.Stmt) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      let keepsStatement: boolean;
      matched: {
        let body: Stmt;
        switch (kind.kind) {
          case StmtKindTag.For:
            body = kind.body;
            break;
          case StmtKindTag.ForIn:
            body = kind.body;
            break;
          case StmtKindTag.ForOf:
            body = kind.body;
            break;
          case StmtKindTag.While:
            body = kind.body;
            break;
          case StmtKindTag.DoWhile:
            body = kind.body;
            break;
          case StmtKindTag.If:
            keepsStatement = true;
            break matched;
          case StmtKindTag.With:
            keepsStatement = kind.body.eq(statement);
            break matched;
          default:
            keepsStatement = false;
            break matched;
        }
        // It's in the loop's head.
        if (!body.eq(statement)) return null;
        keepsStatement = true;
      }
      if (keepsStatement) return pinned(fixerReplace(this.fixer, statement.spanWithoutExport(), ";"));
    }
    return this.removeDeclaration(statement.spanWithoutExport());
  }

  /** The fallback when nothing more specific applies to the identifier at `id`. */
  fixIdentifier(id: Span, parent: Estree): Pinned<Fix> | null {
    const before = this.before(id);
    const after = this.after(id);
    if (before !== null && before.is(",")) return this.remove(before.raw.start, id.end);
    if (after !== null && after.is(",") && before !== null && (before.is("(") || before.is("{")))
      return this.remove(id.start, after.raw.end);
    if (parent.kind === EstreeKind.Function) {
      const func = parent.value;
      if (func.isArrow() && paramCount(func) === 1 && !(after !== null && after.is(")"))) return pinned(fixerReplace(this.fixer, id, "()"));
    }
    return pinned(fixerRemove(this.fixer, id));
  }

  /** Fixes the identifier `pat` of a variable declaration, a parameter or a `catch` clause. */
  fixBinding(pat: Pat): Pinned<Fix> | null {
    const id: Estree = { kind: EstreeKind.Identifier, value: pat };
    const span = estreeSpan(id);
    const parent = estreeParent(id);
    const grandparent = estreeParent(parent);
    if (parent.kind === EstreeKind.VariableDeclarator) {
      const declarator = parent.value;
      return this.fixDeclaredIdentifier(declarator);
    }
    if (grandparent.kind === EstreeKind.ObjectPattern) {
      const object = grandparent.value;
      if (propertyCount(object) === 1) {
        const rest = estreeParent(grandparent);
        if (rest.kind === EstreeKind.RestElement) return this.fixRestInPattern(rest);
        if (rest.kind === EstreeKind.ArrayPattern) return this.fixNestedArrayVariable(grandparent);
        return this.fixVariables(grandparent);
      }
      if (this.isBefore(span, ":")) {
        const property = estreeSpan(parent);
        if (this.isBefore(property, "{") && this.isAfter(property, ",")) return this.removeWithNext(property);
        const before = this.before(property);
        if (before === null) return null;
        return this.remove(before.raw.start, span.end);
      }
    }
    if (parent.kind === EstreeKind.ArrayPattern) {
      const array = parent.value;
      if (hasSingleElement(array)) {
        if (grandparent.kind === EstreeKind.RestElement) return this.fixRestInPattern(grandparent);
        if (grandparent.kind === EstreeKind.ArrayPattern) return this.fixNestedArrayVariable(parent);
        return this.fixVariables(parent);
      }
    }
    if (parent.kind === EstreeKind.ArrayPattern) {
      if (this.isBefore(span, ",") && this.isAfter(span, ",")) return pinned(fixerRemove(this.fixer, span));
    } else {
      if (parent.kind === EstreeKind.RestElement && grandparent.kind === EstreeKind.ArrayPattern) {
        const array = grandparent.value;
        if (hasSingleElement(array)) {
          if (estreeParent(grandparent).kind === EstreeKind.ArrayPattern) return this.fixNestedArrayVariable(grandparent);
          return this.fixVariables(grandparent);
        }
      }
      if (
        parent.kind === EstreeKind.RestElement &&
        (grandparent.kind === EstreeKind.ArrayPattern || grandparent.kind === EstreeKind.ObjectPattern)
      )
        return this.removeWithTwoPrevious(span);
      if (parent.kind === EstreeKind.RestElement && grandparent.kind === EstreeKind.Function) {
        const func = grandparent.value;
        if (paramCount(func) === 1) return pinned(fixerRemove(this.fixer, estreeSpan(parent)));
        return this.removeWithPrevious(estreeSpan(parent));
      }
      if (parent.kind === EstreeKind.AssignmentPattern && grandparent.kind === EstreeKind.ArrayPattern)
        return this.fixNestedArrayVariable(parent);
      if (parent.kind === EstreeKind.AssignmentPattern && grandparent.kind === EstreeKind.Property) {
        const object = estreeParent(grandparent);
        if (object.kind === EstreeKind.ObjectPattern) {
          const pat = object.value;
          if (propertyCount(pat) === 1) {
            if (estreeParent(object).kind === EstreeKind.ArrayPattern) return this.fixNestedArrayVariable(object);
            return this.fixVariables(object);
          }
          const property = estreeSpan(grandparent);
          if (this.isBefore(property, "{") && this.isAfter(property, ",")) return this.removeWithNext(property);
          return this.removeWithPrevious(property);
        }
      } else {
        if (parent.kind === EstreeKind.AssignmentPattern && grandparent.kind === EstreeKind.Function)
          return this.fixFunctionParameters(parent);
        if (parent.kind === EstreeKind.CatchClause) return null;
      }
    }
    return this.fixIdentifier(span, parent);
  }

  fixImportDefault(import_: Import, id: Span): Pinned<Fix> | null {
    if (import_.named().isEmpty(ImportSpec) && import_.namespace() === null) {
      const start = id.start;
      const moduleSpecifierSpan = import_.stmt().moduleSpecifierSpan();
      if (moduleSpecifierSpan === null) return null;
      return this.remove(start, moduleSpecifierSpan.start);
    }
    return this.removeWithNext(id);
  }

  fixImportSpecifier(specifier: ImportSpec, id: Span): Pinned<Fix> | null {
    const import_ = specifier.import();
    const span = specifier.span();
    if (import_.named().getLen(ImportSpec) === 1) {
      if (import_.default() === null) return pinned(fixerRemove(this.fixer, import_.stmt().span()));
      // From the `,` after the default import to the `}`.
      const iterator = pinned(tokensBefore(this.file, span));
      let comma: TokensToken | null = null;
      let count = 0;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!(count++ >= 1)) continue;
        comma = next;
        break;
      }
      if (comma === null) return null;
      const start = comma.raw.start;
      const after = this.after(id);
      if (after === null) return null;
      return this.remove(start, after.raw.end);
    }
    if (this.isBefore(span, "{")) return this.removeWithNext(span);
    return this.removeWithPrevious(span);
  }

  fixImportNamespace(import_: Import): Pinned<Fix> | null {
    const span = import_.namespaceSpan();
    if (span === null) return null;
    if (import_.default() !== null) return this.removeWithPrevious(span);
    const start = span.start;
    const moduleSpecifierSpan = import_.stmt().moduleSpecifierSpan();
    if (moduleSpecifierSpan === null) return null;
    return this.remove(start, moduleSpecifierSpan.start);
  }
}

/** `id` is the range of ESLint's `variable.identifiers[0]`. */
function handleFixes(fixer: File, variable: Variable, def: Declaration, id: Span): Pinned<Fix> | null {
  // Assignments would be left behind.
  const list = referenceList(variable.file);
  const symbol = variable.symbol();
  const candidates = symbol !== null ? list.ofVariable(symbol.index) : list.unresolvedNamed(variable.getName().atom);
  const kind = variable.kind;
  let isAll: boolean;
  switch (kind.kind) {
    case VariableKindTag.Declared: {
      const symbol2 = kind.value;
      isAll = !isClassName(symbol2);
      break;
    }
    case VariableKindTag.FileArguments:
      isAll = true;
      break;
    case VariableKindTag.NameInClass:
    case VariableKindTag.Global:
      isAll = false;
      break;
  }
  const all = referenceList(variable.file).all.all();
  let found: boolean = false;
  for (const candidate of candidates) {
    const it = new Reference(variable.file, all[candidate]);
    if (!(isAll || it.variable()?.eq(variable) === true)) continue;
    if (it.isWrite() && it.span().start !== id.start) {
      found = true;
      break;
    }
  }
  if (found) return null;
  const fixes = new Fixes(fixer, fixer);
  switch (def.kind) {
    case DeclarationTag.Var: {
      const pat = def.value;
      return fixes.fixBinding(pat);
    }
    case DeclarationTag.Param: {
      const pat = def.value;
      return fixes.fixBinding(pat);
    }
    case DeclarationTag.Fn: {
      const func = def.value;
      if (func.hasBody()) return fixes.removeDeclaration(estreeCompatEstreeSpan({ kind: NodeKind.Func, value: func }));
      break;
    }
    case DeclarationTag.Class: {
      const class_ = def.value;
      return fixes.removeDeclaration(estreeCompatEstreeSpan({ kind: NodeKind.Class, value: class_ }));
    }
    case DeclarationTag.ImportDefault: {
      const import_ = def.value;
      return fixes.fixImportDefault(import_, id);
    }
    case DeclarationTag.ImportSpec: {
      const specifier = def.value;
      return fixes.fixImportSpecifier(specifier, id);
    }
    case DeclarationTag.ImportNamespace: {
      const import_ = def.value;
      return fixes.fixImportNamespace(import_);
    }
  }
  return fixes.fixIdentifier(id, { kind: EstreeKind.Other });
}

/**
 * True if evaluating `e` runs no other code, so nothing is lost if it's deleted. Anything not listed here counts as
 * impure: calls, `new`, `await`, member access (it can run a getter), spread, tagged templates, JSX.
 */
export function isPure(e: Expr): boolean {
  const rest = pinned(vecOf([e]));
  while (rest.length > 0) {
    const e = rest.pop();
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Missing:
      case ExprKindTag.Ident:
      case ExprKindTag.This:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.String:
      case ExprKindTag.BigInt:
      case ExprKindTag.Regex:
      case ExprKindTag.Fn:
        continue;
      case ExprKindTag.Template: {
        const template = kind.value;
        if (template.getExprs().isEmpty(Expr)) continue;
        break;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        for (const element of elements.each(Expr)) rest.push(element);
        continue;
      }
      case ExprKindTag.Object: {
        const props = kind.value;
        for (const prop of props.each(Prop)) {
          if (prop.kind() === PropKind.Spread || prop.hasComputedKey()) return false;
          const expr = prop.value();
          if (expr !== null) rest.push(expr);
        }
        continue;
      }
      case ExprKindTag.Class: {
        const class_ = kind.value;
        if (!isPureClassDefinition(class_, rest)) return false;
        continue;
      }
      case ExprKindTag.Unary:
        switch (kind.op) {
          case UnOp.Plus:
          case UnOp.Minus:
          case UnOp.BitNot:
          case UnOp.Not:
          case UnOp.Typeof:
          case UnOp.Void:
            rest.push(kind.operand);
            continue;
        }
        break;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        if (!(op === BinOp.In || op === BinOp.Instanceof)) {
          rest.pushAll(left, right);
          continue;
        }
        break;
      }
      case ExprKindTag.Cond:
        rest.pushAll(kind.test, kind.yes, kind.no);
        continue;
    }
    return false;
  }
  return true;
}

/** True if defining `class` runs no other code, provided the expressions this adds to `evaluated` are [pure](is_pure). */
function isPureClassDefinition(class_: Class, evaluated: Pinned<Vec<Expr>>): boolean {
  const iterator = class_.modifiers().iter();
  let found: Expr | null = null;
  for (const modifier of class_.modifiers().each(Modifier)) {
    const decorator = modifier.decorator();
    if (decorator === null) continue;
    found = decorator;
    break;
  }
  if (found !== null) return false;
  const extends2 = class_.extends();
  if (extends2 !== null) evaluated.push(extends2);
  let holds: boolean = true;
  for (const member of class_.members().each(Member)) {
    if ((member.flags() & FLAGS_STATIC) !== 0) {
      const init = member.init();
      if (init !== null) evaluated.push(init);
    }
    let memberHolds: boolean = member.kind() !== MemberKind.StaticBlock && member.key()?.isComputed() !== true;
    if (memberHolds) {
      const iterator = member.modifiers().iter();
      let expr: Expr | null = null;
      for (const modifier of member.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        expr = decorator;
        break;
      }
      memberHolds = expr === null;
    }
    if (!memberHolds) {
      holds = false;
      break;
    }
  }
  return holds;
}

/**
 * True if the file is neither an ES module nor CommonJS, so a page's other `<script>`s and inline event handlers can
 * use its top-level declarations.
 */
function isClassicScript(file: File): boolean {
  "use inline";
  return !hasModuleSyntax(file) && !REQUIRE_OR_MODULE_ETC_BITS.some(x => mentionsBit(file, x));
}

/**
 * True if deleting the declaration `def` of the unused `symbol` can't change what the program does.
 * `--fix-suggestions` applies every suggestion without review, so with no config file the rule only suggests a removal
 * that passes this.
 *
 * A parameter is kept, because the number of parameters can matter: Express treats a function with four as an error
 * handler. So is a name in a destructuring pattern, which reads a property or runs an iterator.
 *
 * Imports are the exception. An unused import is always removed. `import { a } from "b"` is removed entirely, even
 * though the module is then no longer loaded for its side effects, as in ESLint, oxlint and every "remove unused
 * imports" command. `import a from "b"` becomes `import "b"`.
 */
function isSafeToRemoveWithoutReview(symbol: SemanticSymbol, def: Declaration): boolean {
  const file = symbol.file;
  if (symbol.scope().eq2(topLevelScope(file)) && isClassicScript(file)) return false;
  switch (def.kind) {
    case DeclarationTag.Var: {
      const pat = def.value;
      const parent = pat.parent();
      if (parent.kind === NodeKind.VarDecl) {
        const declarator = parent.value;
        const varKind = declarator.varKind();
        if (varKind === VarKind.Using || varKind === VarKind.AwaitUsing) return false;
        const init = declarator.init();
        return init === null || isPure(init);
      }
      return false;
    }
    case DeclarationTag.Fn:
      return true;
    case DeclarationTag.Class: {
      const class_ = def.value;
      const evaluated = pinned(new Vec<Expr>());
      return isPureClassDefinition(class_, evaluated) && evaluated.all().every(x => isPure(x));
    }
    case DeclarationTag.ImportDefault:
    case DeclarationTag.ImportNamespace:
    case DeclarationTag.ImportSpec:
      return true;
    default:
      return false;
  }
}
