"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame, kept } from "../../../../rust/bytes.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Ident, Name } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectArray, objectObject, objectOf, objectStr, optionsObject } from "../../options.ts";
import { staticString } from "../../oxlint/ast-util.ts";
import { isEndOfPath, listOption } from "../bun.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { ExprTag, mentionBit } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Require importing a package through the project's module that wraps it. */
export class PreferLocalModule implements Value {
  constructor(
    readonly modules: Lasting<Wrapped[]>,
    readonly exemptFiles: Lasting<Bytes[]>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "prefer-local-module", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]).withExprs([ExprTag.ImportCall, ExprTag.Call]);
  }

  wrapped(specifier: Name): Pinned<Wrapped> | null {
    "use inline";
    return this.modules.find(item => isSame(item.package_, specifier.bytes())) ?? null;
  }

  static new(options: Lasting<Json[]>): PreferLocalModule {
    const all = objectArray(optionsObject(options, 0), "modules");
    const records = pinned(new Records<Wrapped>());
    for (const item of all) {
      const f = (it: Json): Pinned<Wrapped> | null => {
        const module = objectOf(it);
        const bufs = objectObject(module, "names");
        const moduleStr = objectStr(module, "package");
        if (moduleStr === null) return null;
        const package_ = bytesNear(moduleStr);
        const str2 = objectStr(module, "use");
        if (str2 === null) return null;
        const near = bytesNear(str2);
        const str3 = objectStr(module, "default");
        const default_ = str3 !== null ? bytesNear(str3) : null;
        const vec = pinned(new Vec<[Bytes, Bytes]>());
        for (const buf of bufs) {
          const f = (given: [Pinned<Buf>, Json]): [Bytes, Bytes] | null => {
            const name = given[0];
            const str2 = jsonAsStr(given[1]);
            if (str2 === null) return null;
            return [kept(name.bytes()), kept(str2)];
          };
          const bufF = f(buf);
          if (bufF === null) continue;
          vec.push(bufF);
        }
        return new Wrapped(package_, /* module */ near, default_, /* names */ vec.all());
      };
      const wrapped = f(item);
      if (wrapped === null) continue;
      records.push(wrapped);
    }
    return new PreferLocalModule(records.all(), listOption(options, "exemptFiles", []));
  }

  narrow(file: File): On {
    const on = pinned(On.new().withStmts([StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar]).withExprs([ExprTag.ImportCall]));
    if (mentionsBit(file, REQUIRE_BIT)) return on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(file: File): true | null {
    if (!this.modules.some(x => mentionsBit(file, mentionBit(x.package_))) || this.exemptFiles.some(x => isEndOfPath(file.path, x)))
      return null;
    return true;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<PreferLocalModule>>): void {
    const kind = statement.kind();
    let specifier: Name | null;
    let import_: Import | null;
    switch (kind.kind) {
      case StmtKindTag.Import: {
        const import2 = kind.value;
        specifier = import2.spec();
        import_ = import2;
        break;
      }
      case StmtKindTag.ExportNamed:
        specifier = kind.value.spec();
        import_ = null;
        break;
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        specifier = spec;
        import_ = null;
        break;
      }
      default:
        specifier = null;
        import_ = null;
    }
    const wrapped = specifier !== null ? this.wrapped(specifier) : null;
    if (wrapped !== null) {
      const span = statement.moduleSpecifierSpan();
      if (span !== null) wrapped.report(span, import_, cx);
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferLocalModule>>): void {
    const kind = e.kind();
    let specifier: Expr | null;
    if (kind.kind === ExprKindTag.ImportCall) {
      specifier = kind.args.first(Expr);
    } else {
      if (kind.kind === ExprKindTag.Call && kind.value.callee().isIdent("require")) specifier = kind.value.args().first(Expr);
      else specifier = null;
    }
    if (specifier !== null && specifier.tag() === ExprTag.String) {
      const name = staticString(specifier);
      const wrapped = name !== null ? this.wrapped(name) : null;
      if (wrapped !== null) wrapped.report(specifier.span(), null, cx);
    }
  }
}

/** One entry of the `modules` option. */
class Wrapped implements Value {
  constructor(
    public package_: Bytes,
    /** `use`: the specifier to import from instead. */
    public module: Bytes,
    /** `default`: the module's export name for the package's default export. */
    public default_: Bytes | null,
    /** `names`: exports that the module renames, as (name in the package, name in the module). */
    public names: Lasting<[Bytes, Bytes][]>,
  ) {}

  moved(): Wrapped {
    return new Wrapped(this.package_, this.module, this.default_, this.names);
  }

  become(this: Pinned<Wrapped>, other: Wrapped): void {
    this.package_ = other.package_;
    this.module = other.module;
    this.default_ = other.default_;
    this.names = other.names;
  }

  exportsTheSameNames(this: Pinned<Wrapped>): boolean {
    "use inline";
    return this.default_ === null && this.names.length === 0;
  }

  /** Returns the module's name for the package's export `name`. */
  nameFor(this: Pinned<Wrapped>, name: Bytes): Bytes {
    const result = this.names.find(item => isSame(item[0], name)) ?? null;
    return result !== null ? result[1] : name;
  }

  /** `name`, `name as local` */
  static specifier(name: Bytes, local: Bytes): Buf {
    "use inline";
    if (isSame(name, local)) return Buf.of(name);
    return concat(name, letters(" as "), local);
  }

  /**
   * Returns the text between `import` and `from` that imports the same bindings from the module, or `null` if
   * there's no equivalent clause.
   */
  clause(this: Pinned<Wrapped>, import_: Import): Pinned<Buf> | null {
    if (import_.namespace() !== null || import_.isTypeOnly()) return null;
    const ident = import_.default();
    const bytes = this.default_;
    const renamedDefault: [Ident, Bytes] | null = ident !== null && bytes !== null ? [ident, bytes] : null;
    const named = pinned(new Vec<Pinned<Buf>>());
    const buf: Pinned<Buf> | null = renamedDefault !== null ? Wrapped.specifier(renamedDefault[1], renamedDefault[0].bytes()) : null;
    if (buf !== null) named.push(buf);
    for (const it of import_.named().each(ImportSpec)) {
      const specifier = pinned(Wrapped.specifier(this.nameFor(it.imported().bytes()), it.local().bytes()));
      named.push(it.isTypeOnly() ? concat(letters("type "), specifier.bytes()) : specifier);
    }
    const all = pinned(new Buf());
    let isFirst = true;
    for (const item of named.all()) {
      if (!isFirst) all.addShort(0x202cn, 2);
      isFirst = false;
      all.add(item.bytes());
    }
    const braces = pinned(concat(letters("{ "), all.bytes(), letters(" }")));
    const default_ = import_.default();
    return default_ !== null && this.default_ === null && named.length === 0
      ? Buf.of(default_.bytes())
      : default_ !== null && this.default_ === null
        ? concat(default_.bytes(), letters(", "), braces.bytes())
        : braces;
  }

  /**
   * Reports the specifier at `span`. `import` is the statement if it's an `import`, so the fix can also rewrite its
   * clause.
   */
  report(this: Pinned<Wrapped>, span: Span, import_: Import | null, cx: Pinned<Cx<PreferLocalModule>>): void {
    const report = pinned(cx.report(span, DIRECT_IMPORT).data<Pinned<Buf>>("package", Buf.of(this.package_)));
    const gone = pinned(
      report.data<Pinned<Buf>>("module", Buf.of(this.module)).fix((fixer): Pinned<Vec<Pinned<Fix>>> | null => {
        // Keep the existing quote style.
        const all = slice(fixer, span);
        if (1 > all.length) return null;
        const quote = cut(all, 0, 1);
        const specifier = pinned(fixerReplace<Span, Pinned<Buf>>(fixer, span, concat(quote, this.module, quote)));
        const import2 = import_ !== null ? (!this.exportsTheSameNames() && !import_.isSideEffect() ? import_ : null) : null;
        if (import2 !== null) {
          const clauseSpan = import2.clauseSpan();
          const clause = this.clause(import2);
          if (clause === null) return null;
          return vecOf<Pinned<Fix>>([fixerReplace<Span, Pinned<Buf>>(fixer, clauseSpan, clause), specifier]);
        }
        if (import2 === null && (import_ !== null || this.exportsTheSameNames())) return vecOf<Pinned<Fix>>([specifier]);
        return null;
      }),
    );
    gone.drop();
  }
}

const DIRECT_IMPORT: Message = Message.new("directImport", "Import from `{{module}}` instead of `{{package}}`.");
