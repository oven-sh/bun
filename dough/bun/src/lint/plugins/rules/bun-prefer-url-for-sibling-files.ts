"use on demand";
"use among threads";
import { type Bytes, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { isModule } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { calleeName, isGlobalReference, staticString } from "../../oxlint/ast-util.ts";
import { BunEach, BunEachAsTrace, CALLED, moduleCalls } from "../bun.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { type TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Prefer `new URL("./file", import.meta.url)` to a path joined onto the module's directory.
 *
 * Bundlers understand the `new URL` form. See "new URL(url, import.meta.url)" in Vite's static assets guide and "URL
 * assets" in webpack's asset modules guide.
 */
export class PreferUrlForSiblingFiles implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "prefer-url-for-sibling-files", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Template]).withBinaries([BinOp.Add]).finish();
  }

  static new(given: Lasting<Json[]>): PreferUrlForSiblingFiles {
    return new PreferUrlForSiblingFiles();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Template]).withBinaries([BinOp.Add]));
    if (PATH.names.some(x => mentionsBit(file, bitOfName(x)))) return on.finish();
    return on.copy();
  }

  start(file: File): true | null {
    // A script has no `import.meta.url`.
    if (!isModule(file)) return null;
    const all: Lasting<string[]> = ["__dirname", "dirname", "dir"];
    if (!all.some(x => mentionsBit(file, bitOfName(x)))) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferUrlForSiblingFiles>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Template) {
      const template = kind.value;
      if (template.getExprs().getLen(Expr) === 1) {
        const cooked = template.cooked(0);
        if (cooked !== null && cooked.bytes().length === 0 && isPathSuffix(template.cooked(1))) {
          const exprs = template.getExprs().first(Expr);
          if (exprs !== null && isOwnDirectory(exprs)) cx.report(e, JOINED_PATH).drop();
        }
      }
    }
  }

  onBinary(e: Expr, cx: Pinned<Cx<PreferUrlForSiblingFiles>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Binary) {
      const left = kind.left;
      if (isPathSuffix(staticString(kind.right)) && isOwnDirectory(left)) cx.report(e, JOINED_PATH).drop();
    }
  }

  finish(cx: Pinned<Cx<PreferUrlForSiblingFiles>>): void {
    const all = moduleCalls(cx.base.file, new BunEachAsTrace(boxed(PATH))).all();
    for (const [e] of all) {
      const call = e.asCall();
      if (call !== null) {
        const arguments_ = call.args();
        if (arguments_.getLen(Expr) > 1) {
          const expr = arguments_.first(Expr);
          if (expr !== null && isOwnDirectory(expr)) {
            let found: boolean = true;
            let count = 0;
            for (const expr of arguments_.each(Expr)) {
              if (!(count++ >= 1)) continue;
              if (staticString(expr) === null) {
                found = false;
                break;
              }
            }
            if (found) {
              const expr = arguments_.last(Expr);
              const name = expr !== null ? staticString(expr) : null;
              if (name !== null && canBeFilePath(name.bytes())) cx.report(e, JOINED_PATH).drop();
            }
          }
        }
      }
    }
  }
}

const JOINED_PATH: Message = Message.new("joinedPath", 'Bundlers cannot follow this path. Use `new URL("./file", import.meta.url)`.');

const PATH: BunEach = new BunEach(
  ["node:path", "path"],
  new BunEachAsTrace(boxed(new BunEach(["join", "resolve"], new TraceMapAsTrace(boxed<TraceMap>(CALLED))))),
);

/** `import.meta.name` for one of `names`. */
function isMetaProperty(e: Expr, names: Lasting<string[]>): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    if (obj.tag() === ExprTag.ImportMeta && name.name.isAny(names)) return true;
  }
  return false;
}

/** Returns the only argument of `name(argument)` or `object.name(argument)`. */
function argumentOf(e: Expr, name: string): Expr | null {
  const it = e.asCall();
  const call = it !== null ? (it.args().getLen(Expr) === 1 && calleeName(it)?.is(name) === true ? it : null) : null;
  if (call === null) return null;
  return call.args().first(Expr);
}

/** `__filename`, `import.meta.filename`, `import.meta.path`, `fileURLToPath(import.meta.url)` */
function isOwnFile(e: Expr): boolean {
  if ((e.isIdent("__filename") && isGlobalReference(e)) || isMetaProperty(e, ["filename", "path"])) return true;
  const argument = argumentOf(e, "fileURLToPath");
  return argument !== null && isMetaProperty(argument, ["url"]);
}

/** `__dirname`, `import.meta.dirname`, `import.meta.dir`, `dirname()` of the module's own file */
function isOwnDirectoryExpression(e: Expr): boolean {
  if ((e.isIdent("__dirname") && isGlobalReference(e)) || isMetaProperty(e, ["dirname", "dir"])) return true;
  const argument = argumentOf(e, "dirname");
  return argument !== null && isOwnFile(argument);
}

/** Like `isOwnDirectoryExpression`, but also follows a constant initialized to one of those. */
function isOwnDirectory(e: Expr): boolean {
  if (isOwnDirectoryExpression(e)) return true;
  const f = (): Expr | null => {
    const symbol2 = e.symbol();
    if (symbol2 === null) return null;
    const file = symbol2.file;
    const variable = symbol2.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const symbol3 = e.symbol();
    if (symbol3 === null) return null;
    const file2 = symbol3.file;
    const variable2 = symbol3.variable();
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
      const declaration = node2.value;
      if (declaration.varKind() === VarKind.Const) return declaration.init();
    }
    return null;
  };
  const expr = f();
  return expr !== null && isOwnDirectoryExpression(expr);
}

/** True if a path ending with `end` can be a file's path: not `..`, `a/.`, `a/`. */
function canBeFilePath(end: Bytes): boolean {
  const lastIndex = immutableLastIndexOfChar(end, ch("/"));
  const from = lastIndex !== null ? lastIndex + 1 : 0;
  const name = from <= end.length ? cut(end, from) : null;
  return !(name === null || (name !== null && (name.length === 0 || (name.length === 1 && name[0] === ch(".")) || isText(name, ".."))));
}

/** `/a.txt`, to be appended to a directory. */
function isPathSuffix(literal: Name | null): boolean {
  "use inline";
  return literal !== null && startsWithText(literal.bytes(), "/") && canBeFilePath(literal.bytes());
}
