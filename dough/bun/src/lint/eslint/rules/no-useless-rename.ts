"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type ExportSpec, type ImportSpec, type Key, KeyKindTag, Prop } from "../../ast/decl.ts";
import { Expr } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { type Pat, PatKindTag, PatProp, PatTag } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow renaming import, export, and destructured assignments to the same name. */
export class NoUselessRename implements Value {
  constructor(
    readonly ignoreDestructuring: boolean,
    readonly ignoreImport: boolean,
    readonly ignoreExport: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-useless-rename", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new()
      .withPats([PatTag.Object])
      .withExprs([ExprTag.Assign])
      .withStmts([StmtTag.ForIn, StmtTag.ForOf])
      .importSpecs()
      .exportSpecs();
  }

  static report(cx: Pinned<Cx<NoUselessRename>>, renamed: Pinned<Renamed>): void {
    const { node, replacement, name, kind, isFixable, isTypeOnly } = renamed;
    // For an import or an export, oxlint points at the local name.
    const location = cx.base.file.language.isOxlint && kind !== "Destructuring assignment" ? replacement : node;
    const gone = pinned(
      cx
        .report(location, UNNECESSARILY_RENAMED)
        .data("name", name)
        .data("type", kind)
        .fix((fixer: File): Pinned<Fix> | null => {
          // oxlint doesn't check for comments, and keeps the `type`.
          if (fixer.language.isOxlint && isFixable) {
            const modifier = isTypeOnly ? letters("type ") : NOTHING;
            return fixerReplace<Span, Pinned<Buf>>(fixer, node, concat(modifier, slice(fixer, replacement)));
          }
          if (!isFixable || commentsIn(fixer, node).sizeHint()[0] > commentsIn(fixer, replacement).sizeHint()[0]) return null;
          return fixerReplace<Span, Bytes>(fixer, node, slice(fixer, replacement));
        }),
    );
    gone.drop();
  }

  /** Checks a `Property` of an `ObjectPattern` in an assignment target. */
  static checkProperty(prop: Prop, cx: Pinned<Cx<NoUselessRename>>): void {
    if (prop.kind() !== PropKind.Init || prop.isJsxAttribute()) return;
    const value = prop.value();
    if (value === null) return;
    const assign = value.asAssign();
    let left: Expr;
    let hasDefault: boolean;
    if (assign !== null && assign[0] === null) {
      const target = assign[1];
      left = target;
      hasDefault = true;
    } else {
      left = value;
      hasDefault = false;
    }
    const local = left.asIdent();
    if (local === null) return;
    const key = prop.key();
    const name = key !== null ? nameOfKey(key) : null;
    if (!(name !== null && name.eq2(local))) return;
    NoUselessRename.report(
      cx,
      new Renamed(
        /* node */ prop.span(),
        /* replacement */ value.span(),
        name,
        /* kind */ "Destructuring assignment",
        /* isFixable */ !(hasDefault && left.isParenthesized()),
        /* isTypeOnly */ false,
      ),
    );
  }

  /**
   * `target` is what an assignment, a `for`-`in` or a `for`-`of` assigns to. This is the top-down counterpart of
   * `Expr.isAssignmentTarget`.
   */
  static checkTarget(target: Expr, cx: Pinned<Cx<NoUselessRename>>): void {
    const tag = target.tag();
    if (!(tag === ExprTag.Object || tag === ExprTag.Array || tag === ExprTag.Spread)) return;
    const pending = pinned(new Vec<Expr>(64));
    pending.push(target);
    while (pending.length > 0) {
      const e = pending.pop();
      if (e.isParenthesized()) continue;
      const props = e.asObject();
      if (props !== null) {
        for (const prop of props.each(Prop)) {
          NoUselessRename.checkProperty(prop, cx);
          const expr = prop.value();
          if (expr !== null) pending.push(expr);
        }
      } else {
        const elements = e.asArray();
        if (elements !== null) {
          for (const element of elements.each(Expr)) pending.push(element);
        } else if (e.tag() === ExprTag.Spread) {
          const operand = e.operand();
          if (operand !== null) pending.push(operand);
        }
      }
    }
  }

  static new(options: Lasting<Json[]>): NoUselessRename {
    "use inline";
    const object = optionsObject(options, 0);
    return new NoUselessRename(
      objectBoolOr(object, "ignoreDestructuring", false),
      objectBoolOr(object, "ignoreImport", false),
      objectBoolOr(object, "ignoreExport", false),
    );
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new();
    if (!this.ignoreDestructuring) on = on.withPats([PatTag.Object]).withExprs([ExprTag.Assign]).withStmts([StmtTag.ForIn, StmtTag.ForOf]);
    if (!this.ignoreImport) on = on.importSpecs();
    if (!this.ignoreExport) on = on.exportSpecs();
    return on.copy();
  }

  /** Checks an `ObjectPattern` in a declaration or a parameter. */
  onPat(pat: Pat, cx: Pinned<Cx<NoUselessRename>>): void {
    const kind = pat.kind();
    if (kind.kind !== PatKindTag.Object) return;
    const props = kind.value;
    for (const prop of props.each(PatProp)) {
      if (prop.isShorthand()) continue;
      const key = prop.key();
      const name = key !== null ? nameOfKey(key) : null;
      if (name === null) continue;
      const ident = prop.value().asIdent();
      if (ident !== null && ident.eq2(name))
        NoUselessRename.report(
          cx,
          new Renamed(
            /* node */ prop.span(),
            /* replacement */ Span.new(prop.value().span().start, prop.span().end),
            name,
            /* kind */ "Destructuring assignment",
            /* isFixable */ true,
            /* isTypeOnly */ false,
          ),
        );
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUselessRename>>): void {
    "use inline";
    const target = e.left();
    if (target !== null) NoUselessRename.checkTarget(target, cx);
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<NoUselessRename>>): void {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.ForIn || kind.kind === StmtKindTag.ForOf) {
      const head = kind.left.asExpr();
      if (head !== null) NoUselessRename.checkTarget(head, cx);
    }
  }

  onImportSpec(spec: ImportSpec, cx: Pinned<Cx<NoUselessRename>>): void {
    if (spec.isRenamed() && spec.imported().name.eq2(spec.local().name)) {
      NoUselessRename.report(
        cx,
        new Renamed(
          /* node */ spec.span(),
          /* replacement */ spec.local().span(),
          spec.imported().name,
          /* kind */ "Import",
          /* isFixable */ true,
          spec.isTypeOnly(),
        ),
      );
    }
  }

  onExportSpec(spec: ExportSpec, cx: Pinned<Cx<NoUselessRename>>): void {
    if (spec.isRenamed() && spec.local().name.eq2(spec.exported().name)) {
      NoUselessRename.report(
        cx,
        new Renamed(
          /* node */ spec.span(),
          /* replacement */ spec.local().span(),
          spec.local().name,
          /* kind */ "Export",
          /* isFixable */ true,
          spec.isTypeOnly(),
        ),
      );
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARILY_RENAMED: Message = Message.new("unnecessarilyRenamed", "{{type}} {{name}} unnecessarily renamed.");

/** A problem to report: the node, and the part of it that the fix keeps. */
class Renamed implements Value {
  constructor(
    readonly node: Span,
    readonly replacement: Span,
    readonly name: Name,
    readonly kind: string,
    public isFixable: boolean,
    /** `type a as a` */
    readonly isTypeOnly: boolean,
  ) {}
}

/** Returns a non-computed key's name as a string. */
function nameOfKey(key: Key): Name | null {
  "use inline";
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Ident || kind.kind === KeyKindTag.String) return kind.value;
  return null;
}
