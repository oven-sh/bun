"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { boxU8sCmp, u32Cmp } from "../../../common/answers.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerReplace } from "../../fix.ts";
import { isReactHook } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, nodeScope, referenceList, topLevelScope } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { REACT_BIT } from "../../tables.ts";
import { isMemberExpression } from "../../utils/ast-utils.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Json } from "../../../sema/json.ts";

/** Require React hooks to be imported by name: `useState()`, not `React.useState()`. */
export class ReactNoNamespaceHooks implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "react-no-namespace-hooks", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): ReactNoNamespaceHooks {
    return new ReactNoNamespaceHooks();
  }

  start(file: File): true | null {
    "use inline";
    if (!mentionsBit(file, REACT_BIT)) return null;
    return true;
  }

  finish(cx: Pinned<Cx<ReactNoNamespaceHooks>>): void {
    const file = cx.base.file;
    const all = namespaceHooks(file).all();
    const hooks = pinned(new Vec<[Expr, Name]>());
    for (const item of all) {
      const f = (it: Expr): [Expr, Name] | null => {
        const name = hookName(it);
        if (name === null) return null;
        return [it, name];
      };
      const expr = f(item);
      if (expr === null) continue;
      hooks.push(expr);
    }
    // Maps each hook that's already imported by name to its local name.
    const stmtsOf = file.stmtsOf(StmtTag.Import);
    const map = pinned(HashMap.default2<Bytes, Name, typeof OfBytes4>(OfBytes4));
    for (const item of stmtsOf) {
      const statement = Stmt.fromRaw(file, item);
      const kind = statement.kind();
      const stmt: [Stmt, Import] | null =
        kind.kind === StmtKindTag.Import && kind.value.spec().is("react") && !kind.value.isTypeOnly() ? [statement, kind.value] : null;
      if (stmt === null) continue;
      for (const it of stmt[1].named().each(ImportSpec)) {
        if (it.isTypeOnly()) continue;
        const k = it.imported().bytes();
        const v = it.local().name;
        map.insert(k, v);
      }
    }
    const exprs = hooks.all();
    const missing = pinned(new Vec<Name>());
    for (const expr of exprs) {
      const k = expr[1].bytes();
      if (map.has(k)) continue;
      missing.push(expr[1]);
    }
    sortSliceUnstableByKey(missing.all(), it => it.bytes(), boxU8sCmp);
    missing.dedup((x, y) => x.eq2(y));
    // Can't import a name that already refers to something else where the hook is used.
    const found = hooks.all().every(item => {
      const k = item[1].bytes();
      if (map.has(k)) return true;
      return nodeScope({ kind: NodeKind.Expr, value: item[0] }).resolveName(item[1]) === null;
    });
    const hooksExprs = hooks.all();
    for (const [hook, name] of hooksExprs) {
      const report = pinned(cx.report(hook, NAMESPACE_HOOK).data("name", name));
      let reportLives = true;
      try {
        const k = name.bytes();
        const mapIsSame = map.find(k);
        done: {
          if (mapIsSame !== null) {
            const local = map.rows.values.room[mapIsSame];
            const name = nodeScope({ kind: NodeKind.Expr, value: hook }).resolveName(local);
            const name2 = topLevelScope(file).getName(local);
            if (name === null || name2 === null ? name === null && name2 === null : name.eq(name2)) {
              reportLives = false;
              report.fix(fixer => pinned(fixerReplace(fixer, hook, local))).drop();
              break done;
            }
          }
          if (mapIsSame === null && found) {
            reportLives = false;
            const gone = pinned(
              report.fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
                const fix = importFix(file, missing.all(), fixer);
                if (fix === null) return null;
                return vecOf<Pinned<Fix>>([fix, pinned(fixerReplace(fixer, hook, name))]);
              }),
            );
            gone.drop();
          }
        }
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
}

const NAMESPACE_HOOK: Message = Message.new("namespaceHook", 'Import `{{name}}` by name from "react".');

/** Returns every `React.useState` and the like in the file, in source order. */
function namespaceHooks(file: File): Vec<Expr> {
  const scope = topLevelScope(file);
  const all = file.stmtsOf(StmtTag.Import);
  const vec = pinned(new Vec<Expr>());
  for (const item of all) {
    const statement = Stmt.fromRaw(file, item);
    const kind = statement.kind();
    const stmt: [Stmt, Import] | null =
      kind.kind === StmtKindTag.Import && kind.value.spec().is("react") && !kind.value.isTypeOnly() ? [statement, kind.value] : null;
    if (stmt === null) continue;
    const it = stmt;
    const idents: Lasting<(Ident | null)[]> = [it[1].default(), it[1].namespace()];
    for (const part of idents) {
      if (part === null) continue;
      const name = scope.getName(part.name);
      if (name === null) continue;
      const ofVariable = referenceList(name.file).ofVariable(name.index);
      const list = referenceList(name.file).all.all();
      for (const item of ofVariable) {
        const f = (it: Reference): Expr | null => {
          const expr = it.expr();
          if (expr === null) return null;
          const parent = expr.parent();
          if (parent.kind === NodeKind.Expr) {
            const member = parent.value;
            return isMemberExpression(member) && isReactHook(member) ? member : null;
          }
          return null;
        };
        const expr = f(new Reference(name.file, list[item]));
        if (expr === null) continue;
        vec.push(expr);
      }
    }
  }
  sortSliceUnstableByKey(vec.all(), it => it.spannedSpan().start, u32Cmp);
  return vec.moved();
}

/** Returns the `useState` in `React.useState`. */
function hookName(member: Expr): Name | null {
  "use inline";
  const kind = member.kind();
  if (kind.kind === ExprKindTag.Dot) return kind.name.name;
  return null;
}

/** Returns the fix that adds `names` to the imports from `"react"`. */
function importFix(file: File, names: Lasting<Name[]>, fixer: File): Pinned<Fix> | null {
  const all = mappedList<Name, Bytes>(names, item => item.bytes());
  const list = pinned(new Buf());
  let isFirst = true;
  for (const item of all.all()) {
    if (!isFirst) list.addShort(0x202cn, 2);
    isFirst = false;
    list.add(item);
  }
  const stmtsOf = file.stmtsOf(StmtTag.Import);
  let last: ImportSpec | null = null;
  for (const item of stmtsOf) {
    const statement = Stmt.fromRaw(file, item);
    const kind = statement.kind();
    const stmt: [Stmt, Import] | null =
      kind.kind === StmtKindTag.Import && kind.value.spec().is("react") && !kind.value.isTypeOnly() ? [statement, kind.value] : null;
    if (stmt === null) continue;
    const named = stmt[1].named().last(ImportSpec);
    if (named !== null) {
      last = named;
      break;
    }
  }
  if (last !== null) return fixerInsertAfter<ImportSpec, Pinned<Buf>>(fixer, last, concat(letters(", "), list.bytes()));
  const fileStmtsOf = file.stmtsOf(StmtTag.Import);
  let stmt: [Stmt, Import] | null = null;
  for (const item of fileStmtsOf) {
    const statement = Stmt.fromRaw(file, item);
    const kind = statement.kind();
    const stmt2: [Stmt, Import] | null =
      kind.kind === StmtKindTag.Import && kind.value.spec().is("react") && !kind.value.isTypeOnly() ? [statement, kind.value] : null;
    if (stmt2 === null) continue;
    if (!stmt2[1].hasNamedImports()) {
      stmt = stmt2;
      break;
    }
  }
  if (stmt === null) return null;
  const [statement, import_] = stmt;
  const default_ = import_.default();
  const namespace = import_.namespace();
  if (default_ !== null && namespace === null)
    return fixerInsertAfter<Ident, Pinned<Buf>>(fixer, default_, concat(letters(", { "), list.bytes(), letters(" }")));
  const span = statement.moduleSpecifierSpan();
  if (span === null) return null;
  const specifier = slice(file, span);
  return fixerInsertAfter<Stmt, Pinned<Buf>>(
    fixer,
    statement,
    concat(letters("\nimport { "), list.bytes(), letters(" } from "), specifier, letters(";")),
  );
}
