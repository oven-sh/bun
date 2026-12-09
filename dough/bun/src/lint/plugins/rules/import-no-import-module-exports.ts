"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Class } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import type { Cx } from "../../context.ts";
import type { Minimatch } from "../../glob.ts";
import { type Lookup, LookupKind, type Modules, modules as modulesModules } from "../../modules.ts";
import { objectStrings, optionsObject } from "../../options.ts";
import { dirname, join, portable, resolve } from "../../paths.ts";
import { globMatches, newGlob } from "../import-minimatch.ts";
import { readPkgUp } from "../import-package-path.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  Scope,
  ScopeKind,
  type SemanticSymbol,
  declarationKind_586,
  newDeclaration,
  scopeTree,
  variables,
} from "../../semantic/index.ts";
import { type Variable, VariableKindTag } from "../../semantic/variable.ts";
import { fileNameOf, mentionsBit } from "../../source.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsStr, jsonGet } from "../../../sema/json.ts";

const MODULE_OR_EXPORTS_BITS: Lasting<u32[]> = bitsOfNames(["module", "exports"]);

/** Forbid import statements with CommonJS module.exports. */
export class NoImportModuleExports implements Value {
  constructor(readonly exceptions: Pinned<Vec<Minimatch>>) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-import-module-exports", Kind.Problem).withFixable(Fixable.Code).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Dot, ExprTag.Index]).classes().withStmts([StmtTag.Interface]).finish();
  }

  /** Records a `MemberExpression` that starts at `start`, if `object` is `module` or `exports`. */
  static recordMember(object: Name, start: u32, cx: Pinned<Cx<NoImportModuleExports, Lasting<[Name, u32][]>>>): void {
    for (let i = 0; i < 2; i++) if (cx.state[i][0].eq2(object)) cx.state[i] = [cx.state[i][0], Math.min(start, cx.state[i][1])];
  }

  /** `implements a.b`, and an interface's `extends a.b`: ESTree has a `MemberExpression` there. */
  static recordHeritage(ty: TypeNode, cx: Pinned<Cx<NoImportModuleExports, Lasting<[Name, u32][]>>>): void {
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Ref) {
      const name = kind.name;
      if (name.len() > 1) {
        const object = name.first();
        if (object !== null) NoImportModuleExports.recordMember(object.name, object.start, cx);
      }
    }
  }

  static new(options: Lasting<Json[]>): NoImportModuleExports {
    const exceptions = pinned(objectStrings(optionsObject(options, 0), "exceptions"));
    return new NoImportModuleExports(mappedList<string, Minimatch>(exceptions.all(), item => newGlob(bytesNear(item))));
  }

  start(file: File): Lasting<[Name, u32][]> | null {
    if (!file.hasStmts([StmtTag.Import]) || !MODULE_OR_EXPORTS_BITS.some(x => mentionsBit(file, x))) return null;
    return [
      [fileNameOf(file, "module"), 0xffffffff],
      [fileNameOf(file, "exports"), 0xffffffff],
    ];
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoImportModuleExports, Lasting<[Name, u32][]>>>): void {
    const kind = e.kind();
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return;
    const object = kind.obj.asIdent();
    if (object !== null) {
      if (cx.state.some(x => x[0].eq2(object)) && isMemberExpression(e)) NoImportModuleExports.recordMember(object, e.span().start, cx);
    }
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoImportModuleExports, Lasting<[Name, u32][]>>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Interface) {
      const interface_ = kind.value;
      for (const ty of interface_.extends().each(TypeNode)) NoImportModuleExports.recordHeritage(ty, cx);
    }
  }

  onClass(class_: Class, cx: Pinned<Cx<NoImportModuleExports, Lasting<[Name, u32][]>>>): void {
    for (const ty of class_.implements().each(TypeNode)) NoImportModuleExports.recordHeritage(ty, cx);
  }

  finish(cx: Pinned<Cx<NoImportModuleExports, Lasting<[Name, u32][]>>>): void {
    const file = cx.base.file;
    const all = cx.state;
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of all) {
      if (!(item[1] !== 0xffffffff && hasCjsExportReference(file, item[0]))) continue;
      const item2 = item[1];
      if (top === null || orderOf(item2, top) < 0) {
        best = item2;
        top = item2;
      }
    }
    const modules = modulesModules(file);
    if (!(best !== null && modules !== null)) return;
    const fileName = pinned(portable(file.path, file.path));
    const isException = this.exceptions.all().some(x => globMatches(x, fileName.bytes()));
    if (isException) return;
    const entryPoint = getEntryPoint(modules, fileName.bytes());
    if (entryPoint !== null && isSame(entryPoint.bytes(), fileName.bytes())) return;
    // Upstream reports the imports ESLint has visited before the first such expression, and nothing after it.
    for (const item of file.stmtsOf(StmtTag.Import)) {
      const importDeclaration = Stmt.fromRaw(file, item);
      if (!(importDeclaration.spannedSpan().start < best)) continue;
      cx.report(importDeclaration, NO_IMPORT).drop();
    }
  }
}

const NO_IMPORT: Message = Message.new(
  "",
  "Cannot use import declarations in modules that export using CommonJS (module.exports = 'foo' or exports.bar = 'hi')",
);

/** `Object.keys(Module._extensions)` */
const EXTENSIONS: [Bytes, Bytes, Bytes] = [letters(".js"), letters(".json"), letters(".node")];

/**
 * `getEntryPoint`: `require.resolve` of the closest `package.json`'s directory. Unlike upstream, this doesn't follow
 * symlinks.
 */
function getEntryPoint(modules: Modules, fileName: Bytes): Pinned<Buf> | null {
  const pkgUp = readPkgUp(modules, fileName);
  if (pkgUp === null) return null;
  if (pkgUp[0].kind !== JsonKind.Object) return null;
  const pkg: Json = pkgUp[0];
  const pkgPath = pkgUp[1];
  // With no extensions to try, a path only resolves to itself, and only if it's a file.
  const lookup: Lookup = { kind: LookupKind.Node, value: new Vec<Bytes>(64) };
  const directory = dirname(pkgPath.bytes());
  // `require.resolve` prefers a file with the directory's name plus an extension, and that file isn't in the
  // directory.
  let found: Pinned<Buf> | null = null;
  for (const item of [EXTENSIONS[0], EXTENSIONS[1], EXTENSIONS[2]] as const) {
    const path = pinned(concat(directory, item));
    const file = modules.resolveFile(pkgPath.bytes(), path.bytes(), true, lookup);
    if (file !== null && isSame(file.bytes(), path.bytes())) {
      found = file;
      break;
    }
  }
  if (found !== null) return null;
  // `tryPackage`
  const json: Json | null = jsonGet(pkg, letters("main"));
  const bytes = json !== null ? jsonAsStr(json) : null;
  const main = bytes !== null && bytes.length !== 0 ? bytes : null;
  const main2: Pinned<Buf> | null = main !== null ? resolve(directory, main) : null;
  let buf: Pinned<Buf> | null;
  if (main2 !== null) {
    const path = pinned(main2.clone());
    const file = modules.resolveFile(pkgPath.bytes(), path.bytes(), true, lookup);
    let buf2: Pinned<Buf> | null;
    if (file !== null && isSame(file.bytes(), path.bytes())) {
      buf2 = file;
    } else {
      const path = main2.bytes();
      let buf: Pinned<Buf> | null = null;
      for (const item of [EXTENSIONS[0], EXTENSIONS[1], EXTENSIONS[2]] as const) {
        const path2 = pinned(concat(path, item));
        const file = modules.resolveFile(pkgPath.bytes(), path2.bytes(), true, lookup);
        if (file !== null && isSame(file.bytes(), path2.bytes())) {
          buf = file;
          break;
        }
      }
      buf2 = buf;
    }
    if (buf2 !== null) {
      buf = buf2;
    } else {
      const directory = main2.bytes();
      const path = join(directory, letters("index")).bytes();
      let buf2: Pinned<Buf> | null = null;
      for (const item of [EXTENSIONS[0], EXTENSIONS[1], EXTENSIONS[2]] as const) {
        const path2 = pinned(concat(path, item));
        const file = modules.resolveFile(pkgPath.bytes(), path2.bytes(), true, lookup);
        if (file !== null && isSame(file.bytes(), path2.bytes())) {
          buf2 = file;
          break;
        }
      }
      buf = buf2;
    }
  } else {
    buf = null;
  }
  if (buf !== null) return buf;
  const path = join(directory, letters("index")).bytes();
  let buf2: Pinned<Buf> | null = null;
  for (const item of [EXTENSIONS[0], EXTENSIONS[1], EXTENSIONS[2]] as const) {
    const path2 = pinned(concat(path, item));
    const file = modules.resolveFile(pkgPath.bytes(), path2.bytes(), true, lookup);
    if (file !== null && isSame(file.bytes(), path2.bytes())) {
      buf2 = file;
      break;
    }
  }
  return buf2;
}

/** `hasCJSExportReference && !isImportBinding` */
function hasCjsExportReference(file: File, identifier: Name): boolean {
  // `findScope`: the last scope that declares the name, wherever it is.
  const end = scopeTree(file).scopes.length;
  let found: Variable | null = null;
  for (let i = end - 1; i >= 0; i--) {
    const it = Scope.new(file, i);
    const variable = it.variable(identifier);
    if (variable !== null && variable.symbol() !== null) {
      found = variable;
      break;
    }
  }
  if (found === null) return true;
  if (found.scope().kind() !== ScopeKind.Module) return false;
  found.symbol();
  const variableSymbol = found.symbol();
  const symbols: Lasting<SemanticSymbol[]> = variableSymbol !== null ? [variableSymbol] : [];
  let declaration: Declaration | null = null;
  outer: for (const part of symbols) {
    const file = part.file;
    const partVariable = part.variable();
    const decls: Lasting<Decl[]> = partVariable !== null ? variables(file).declarationsOf(partVariable) : [];
    for (const decl of decls) {
      const it = newDeclaration(file, decl);
      const variableKind = found.kind;
      const holds =
        variableKind.kind === VariableKindTag.NameInClass && it.kind === DeclarationTag.Class
          ? variableKind.class_.eq2(it.value)
          : variableKind.kind === VariableKindTag.NameInClass
            ? false
            : true;
      if (!holds) continue;
      declaration = it;
      break outer;
    }
  }
  return (declaration !== null ? declarationKind_586(declaration) : null) !== DeclarationKind.ImportBinding;
}
