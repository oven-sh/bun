"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Pulled, Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { Global, SourceType } from "../../language.ts";
import { type GlobalVariable, global as globalsGlobal, nameInGlobalComment } from "../../linter/globals/index.ts";
import { globalsInComments } from "../../linter/per-file.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  type Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationNameSpan,
  fileScope,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import { lineOf } from "../../source.ts";
import { Span } from "../../span.ts";
import { isBuiltinGlobalOfOxlint } from "../../utils/ast-utils.ts";
import { estreeSpan } from "../../utils/estree-compat.ts";
import { sourceType } from "../../utils/oxlint.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FnKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow variable redeclaration. */
export class NoRedeclare implements Value {
  constructor(readonly config: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-redeclare", Kind.Suggestion).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().symbols().finish();
  }

  static new(options: Lasting<Json[]>): NoRedeclare {
    "use inline";
    return new NoRedeclare(new Config(objectBoolOr(optionsObject(options, 0), "builtinGlobals", true), null));
  }

  start(file: File): boolean | null {
    return canRedeclareGlobals(this.config, file);
  }

  onSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<NoRedeclare, boolean>>): void {
    checkSymbol(this.config, symbol, cx);
  }

  finish(cx: Pinned<Cx<NoRedeclare, boolean>>): void {
    checkGlobalsInComments(this.config, cx);
  }
}

const REDECLARED: Message = Message.new("redeclared", "'{{id}}' is already defined.");
const REDECLARED_AS_BUILTIN: Message = Message.new("redeclaredAsBuiltin", "'{{id}}' is already defined as a built-in global variable.");
const REDECLARED_BY_SYNTAX: Message = Message.new("redeclaredBySyntax", "'{{id}}' is already defined by a variable declaration.");

/** The options, shared by ESLint's rule and typescript-eslint's. */
export class Config implements Value {
  constructor(
    readonly builtinGlobals: boolean,
    /** `null` for ESLint's rule. For typescript-eslint's, its option `ignoreDeclarationMerge`. */
    readonly ignoreDeclarationMerge: boolean | null,
  ) {}
}

const enum DeclarationType {
  Builtin,
  Syntax,
  Comment,
}

/** The declaration kinds that decide whether TypeScript merges declarations. */
const enum MergeKind {
  Class,
  Interface,
  Module,
  Function,
  Enum,
  Other,
}

function mergeKind(declaration: Declaration): MergeKind {
  switch (declaration.kind) {
    case DeclarationTag.Class: {
      const class_ = declaration.value;
      if (class_.owner().kind === NodeKind.Stmt) return MergeKind.Class;
      break;
    }
    case DeclarationTag.Interface:
      return MergeKind.Interface;
    case DeclarationTag.Module:
      return MergeKind.Module;
    case DeclarationTag.Fn: {
      const func = declaration.value;
      if (func.kind() === FnKind.Decl) return MergeKind.Function;
      break;
    }
    case DeclarationTag.Enum:
      return MergeKind.Enum;
  }
  return MergeKind.Other;
}

/** The range of ESLint's `Identifier` for the name. oxlint's range excludes the type annotation. */
function identifierSpan(declaration: Declaration): Span | null {
  if (declaration.kind === DeclarationTag.Var) {
    const pat = declaration.value;
    if (!pat.file.language.isOxlint) return estreeSpan({ kind: NodeKind.Pat, value: pat });
  }
  if (declaration.kind === DeclarationTag.Param) {
    const pat = declaration.value;
    if (!pat.file.language.isOxlint) return estreeSpan({ kind: NodeKind.Pat, value: pat });
  }
  return declarationNameSpan(declaration);
}

/**
 * True if the rule checks `scope`: file, function, block, loop and `switch` scopes. ESLint's rule also checks static
 * block scopes.
 */
function isChecked(scope: Scope, config: Config): boolean {
  switch (scope.kind()) {
    case ScopeKind.Global:
    case ScopeKind.Module:
    case ScopeKind.Block:
    case ScopeKind.For:
    case ScopeKind.Switch:
      return true;
    case ScopeKind.Function: {
      const node = scope.node();
      if (node.kind === NodeKind.Func) return node.value.hasBody();
      return true;
    }
    case ScopeKind.ClassStaticBlock:
      return config.ignoreDeclarationMerge === null;
    default:
      return false;
  }
}

function addIdentifiers(config: Config, symbol: SemanticSymbol, into: Pinned<Vec<[DeclarationType, Span]>>): void {
  // oxlint treats declarations that TypeScript merges like any others, in source order.
  const isOxlint = symbol.file.language.isOxlint;
  // oxlint also reports the overloads of a function that redeclares a global.
  const redeclaresGlobal = isOxlint && into.length > 0 && into.room[0][0] === DeclarationType.Builtin;
  const ignoreDeclarationMerge = config.ignoreDeclarationMerge;
  if (!(ignoreDeclarationMerge !== null && !redeclaresGlobal)) {
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const declarations: Pulled<Declaration> = new Pulled<Declaration>(
      [],
      (function* (): Generator<Declaration> {
        for (const item of all) yield newDeclaration(file, item);
      })(),
    );
    const known = into.length;
    while (!!declarations.has()) {
      const span = identifierSpan(declarations.take());
      if (span === null) continue;
      into.push([DeclarationType.Syntax, span]);
    }
    if (isOxlint && known <= into.length) {
      const added = subarray(into.room, known, into.length);
      sortSliceUnstableByKey<[DeclarationType, Span], u32>(added, it => it[1].start, u32Cmp);
    }
    return;
  }
  // A function declaration without a body is an overload.
  if (ignoreDeclarationMerge && !isOxlint) {
    const file = symbol.file;
    const variable = symbol.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    let count = 0;
    for (const item of all) {
      const it = newDeclaration(file, item);
      if (it.kind === DeclarationTag.Fn && !it.value.hasBody()) continue;
      mergeKind(it);
      count++;
    }
    if (count > 1) {
      const file = symbol.file;
      const variable = symbol.variable();
      const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const found = all.every(item => {
        const it = newDeclaration(file, item);
        if (it.kind === DeclarationTag.Fn && !it.value.hasBody()) return true;
        return mergeKind(it) === MergeKind.Interface;
      });
      if (found) return;
      const symbolFile = symbol.file;
      const symbolVariable = symbol.variable();
      const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
      const declsFound = decls.every(item => {
        const it = newDeclaration(symbolFile, item);
        if (it.kind === DeclarationTag.Fn && !it.value.hasBody()) return true;
        return mergeKind(it) === MergeKind.Module;
      });
      if (declsFound) return;
      const mergeKinds: Lasting<[MergeKind, boolean][]> = [
        [MergeKind.Class, true],
        [MergeKind.Function, false],
        [MergeKind.Enum, false],
      ];
      for (const [main, mergesWithInterfaces] of mergeKinds) {
        const file = symbol.file;
        const variable = symbol.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        const found = decls.every(item => {
          const it = newDeclaration(file, item);
          if (it.kind === DeclarationTag.Fn && !it.value.hasBody()) return true;
          const it2 = mergeKind(it);
          return it2 === main || it2 === MergeKind.Module || (mergesWithInterfaces && it2 === MergeKind.Interface);
        });
        if (found) {
          // Exactly one `main` declaration merges safely.
          const file = symbol.file;
          const variable = symbol.variable();
          const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          let count = 0;
          for (const decl of decls) {
            const it = newDeclaration(file, decl);
            if (it.kind === DeclarationTag.Fn && !it.value.hasBody()) continue;
            if (mergeKind(it) !== main) continue;
            count++;
          }
          if (count !== 1) {
            const file = symbol.file;
            const variable = symbol.variable();
            const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
            const declarations: Pulled<Declaration> = new Pulled<Declaration>(
              [],
              (function* (): Generator<Declaration> {
                for (const decl of decls) {
                  const it = newDeclaration(file, decl);
                  if (it.kind === DeclarationTag.Fn && !it.value.hasBody()) continue;
                  if (mergeKind(it) !== main) continue;
                  yield it;
                }
              })(),
            );
            const known = into.length;
            while (!!declarations.has()) {
              const span = identifierSpan(declarations.take());
              if (span === null) continue;
              into.push([DeclarationType.Syntax, span]);
            }
            if (isOxlint && known <= into.length) {
              const added = subarray(into.room, known, into.length);
              sortSliceUnstableByKey<[DeclarationType, Span], u32>(added, it => it[1].start, u32Cmp);
            }
          }
          return;
        }
      }
    }
  }
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const declarations: Pulled<Declaration> = new Pulled<Declaration>(
    [],
    (function* (): Generator<Declaration> {
      for (const item of all) {
        const it = newDeclaration(file, item);
        if (it.kind === DeclarationTag.Fn && !it.value.hasBody()) continue;
        yield it;
      }
    })(),
  );
  const known = into.length;
  while (!!declarations.has()) {
    const span = identifierSpan(declarations.take());
    if (span === null) continue;
    into.push([DeclarationType.Syntax, span]);
  }
  if (isOxlint && known <= into.length) {
    const added = subarray(into.room, known, into.length);
    sortSliceUnstableByKey<[DeclarationType, Span], u32>(added, it => it[1].start, u32Cmp);
  }
}

function noRedeclareReport<R>(cx: Pinned<Cx<R, boolean>>, name: Bytes, declarations: Lasting<[DeclarationType, Span][]>): void {
  if (declarations.length === 0) return;
  const first = declarations[0][0];
  const firstSpan = declarations[0][1];
  const extraDeclarations = subarray(declarations, 1);
  const detail = first === DeclarationType.Builtin ? REDECLARED_AS_BUILTIN : REDECLARED_BY_SYNTAX;
  // oxlint points at the previous declaration, except when a global is redeclared.
  const isBefore = cx.base.file.language.isOxlint && first !== DeclarationType.Builtin;
  const count = Math.min(declarations.length, extraDeclarations.length);
  for (let i = 0; i < count; i++) {
    const declaration = declarations[i];
    const extraDeclaration = extraDeclarations[i];
    const previous = declaration[1];
    const [declarationType, span] = extraDeclaration;
    const message = declarationType === first ? REDECLARED : detail;
    const report = pinned(
      cx
        .report(isBefore ? previous : span, message)
        .data("id", name)
        .hintWith(() => {
          const line = lineOf(cx.base.file, firstSpan.start);
          return first !== DeclarationType.Builtin ? `First declared on line ${line}.` : null;
        }),
    );
    const gone = pinned(
      report.labelsWith(labels => {
        if (isBefore) {
          labels.first_2(`'${asUtf8(name)}' is already defined.`);
          labels.push(span, "It can not be redeclared here.");
          return;
        }
      }),
    );
    gone.drop();
  }
}

/** For [`Rule.start`]: true if a single declaration can redeclare a global variable. */
export function canRedeclareGlobals(config: Config, file: File): boolean {
  // For oxlint, outside a module, anything named like a global redeclares it, in any scope.
  if (file.language.isOxlint) return config.builtinGlobals && sourceType(file) !== SourceType.Module;
  const self = fileScope(file);
  const rangeOfScope = variables(self.file).rangeOfScope(self.id);
  const self2 = fileScope(file);
  const [from2, end]: [usize, usize] = variables(self2.file).rangeOfScope(self2.id);
  return end - from2 !== 0;
}

/** For `Rule.symbol`. The state is the result of `canRedeclareGlobals`. */
export function checkSymbol<R>(config: Config, symbol: SemanticSymbol, cx: Pinned<Cx<R, boolean>>): void {
  "use inline";
  if (symbol.declarationCount() > 1 || cx.state) checkDeclarations(config, symbol, cx);
}

function checkDeclarations<R>(config: Config, symbol: SemanticSymbol, cx: Pinned<Cx<R, boolean>>): void {
  const count = symbol.declarationCount();
  const isOxlint = cx.base.file.language.isOxlint;
  const scope = symbol.scope();
  const isGlobal = scope.kind() === ScopeKind.Global;
  // oxlint checks every scope.
  if (!isOxlint && ((count < 2 && !isGlobal) || !isChecked(scope, config))) return;
  // With `globalReturn`, a module has two file-wide scopes under the global one: a function scope and, inside it, the
  // module scope. Both rules check only the function scope.
  if (!isOxlint && scope.kind() === ScopeKind.Module && cx.base.file.language.globalReturn) return;
  const name = symbol.getName().bytes();
  let global: GlobalVariable | null;
  if (isOxlint && cx.state) {
    // Globals that an `env` defines don't count.
    const countsAsGlobal = isBuiltinGlobalOfOxlint(name) || cx.base.file.language.isEnabledOwnGlobal(name);
    if (countsAsGlobal) global = globalsGlobal(cx.base.file, name);
    else global = null;
  } else if (isOxlint) {
    global = null;
  } else if (!isOxlint && isGlobal) {
    // In a script, a top-level declaration and a configured global with the same name are the same variable.
    global = globalsGlobal(cx.base.file, name);
  } else {
    global = null;
  }
  if (count < 2 && global === null) return;
  const declarations = pinned(new Vec<[DeclarationType, Span]>());
  let isBuiltin: boolean = false;
  if (global !== null) {
    const implicitSetting = global.implicitSetting;
    if (implicitSetting !== null && (implicitSetting === Global.Readonly || implicitSetting === Global.Writable)) isBuiltin = true;
  }
  if (config.builtinGlobals && isBuiltin) declarations.push([DeclarationType.Builtin, Span.default()]);
  const comments: Lasting<Span[]> = global !== null ? global.comments : [];
  if (config.ignoreDeclarationMerge !== null) {
    for (const comment of comments) declarations.push([DeclarationType.Comment, nameInGlobalComment(cx.base.file, comment, name)]);
    addIdentifiers(config, symbol, declarations);
  } else {
    addIdentifiers(config, symbol, declarations);
    for (const comment of comments) declarations.push([DeclarationType.Comment, nameInGlobalComment(cx.base.file, comment, name)]);
  }
  noRedeclareReport(cx, name, declarations.all());
}

/** For [`Rule.finish`]: checks the variables that `/* global * /` comments define and the file doesn't declare. */
export function checkGlobalsInComments<R>(config: Config, cx: Pinned<Cx<R, boolean>>): void {
  const file = cx.base.file;
  for (const item of globalsInComments(file)) {
    const name = item.name;
    const global = globalsGlobal(file, name);
    if (global === null) continue;
    const isBuiltin =
      config.builtinGlobals &&
      global.implicitSetting !== null &&
      (global.implicitSetting === Global.Readonly || global.implicitSetting === Global.Writable);
    if (global.comments.length + bitOf(isBuiltin) < 2 || fileScope(file).getBytes(name) !== null) continue;
    const declarations = pinned(new Vec<[DeclarationType, Span]>());
    if (isBuiltin) declarations.push([DeclarationType.Builtin, Span.default()]);
    for (const comment of global.comments) declarations.push([DeclarationType.Comment, nameInGlobalComment(file, comment, name)]);
    noRedeclareReport(cx, name, declarations.all());
  }
}
