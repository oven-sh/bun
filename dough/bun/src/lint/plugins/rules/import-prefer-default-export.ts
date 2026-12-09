"use on demand";
"use among threads";
import { holdsFor, orderOf } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type ExportSpec, Modifier } from "../../ast/decl.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../../ast/pat.ts";
import { type Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { exportDefault } from "../../oxlint/import.ts";
import { type ExportEntry, ModuleRecord } from "../../oxlint/module-record.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { FLAGS_DEFAULT, FLAGS_EXPORT } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer a default export if module exports a single name or multiple names. */
export class PreferDefaultExport implements Value {
  constructor(
    /** True for `target: "any"`, false for `"single"`. */
    readonly targetIsAny: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "prefer-default-export", Kind.Suggestion).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return PREFER_DEFAULT_EXPORT_ON;
  }

  static new(options: Lasting<Json[]>): PreferDefaultExport {
    "use inline";
    return new PreferDefaultExport(objectStr(optionsObject(options, 0), "target") === "any");
  }

  narrow(file: File): On {
    // oxlint only uses its module record.
    if (file.language.isOxlint) return On.new().finish();
    return PREFER_DEFAULT_EXPORT_ON.copy();
  }

  start(given: File): ExportSummary | null {
    return ExportSummary.default();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<PreferDefaultExport, ExportSummary>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.ExportStar || tag === StmtTag.ExportDefault) {
      cx.state = cx.state.withIsExempt(true);
      return;
    }
    // typescript-estree turns a declaration whose first modifier is `export` into an export, wherever it is.
    const left = pinned(stmt.modifiers().iter());
    let export_: Modifier | null = null;
    for (let next = left.next(Modifier); next !== null; next = left.next(Modifier)) {
      if (next.decorator() !== null) continue;
      export_ = next;
      break;
    }
    if (!(export_ !== null && export_.flag() === FLAGS_EXPORT)) return;
    let modifier: Modifier | null = null;
    for (let next = left.next(Modifier); next !== null; next = left.next(Modifier)) {
      if (next.decorator() !== null) continue;
      modifier = next;
      break;
    }
    const isDefault = modifier !== null && modifier.flag() === FLAGS_DEFAULT;
    if (isDefault || holdsFor(stmt.tag(), tag => tag === StmtTag.TypeAlias || tag === StmtTag.Interface)) {
      cx.state = cx.state.withIsExempt(true);
      return;
    }
    const kind = stmt.kind();
    let x: u32;
    if (kind.kind === StmtKindTag.Var) {
      const declarations = kind.value;
      let sum: u32 = 0;
      for (const declaration of declarations.each(VarDecl)) sum += captureDeclaration(declaration.pat());
      x = sum;
    } else {
      x = 1;
    }
    cx.state = cx.state.withCount((cx.state.count + x) >>> 0);
    cx.state = cx.state.recordNamedExport(Span.new(export_.span().start, stmt.span().end));
  }

  onExportSpec(spec: ExportSpec, cx: Pinned<Cx<PreferDefaultExport, ExportSummary>>): void {
    if (spec.exported().name.is("default")) {
      cx.state = cx.state.withIsExempt(true);
      return;
    }
    cx.state = cx.state.withCount((cx.state.count + 1) >>> 0);
    cx.state = cx.state.recordNamedExport(spec.span());
  }

  finish(cx: Pinned<Cx<PreferDefaultExport, ExportSummary>>): void {
    if (cx.base.file.language.isOxlint) cx.state = ExportSummary.fromModuleRecord(cx.base.file, this.targetIsAny);
    const state = cx.state;
    if (!(!state.isExempt && state.last !== null)) return;
    const count = state.count;
    const last = state.last;
    if (this.targetIsAny && count > 0) {
      cx.report(last, ANY).drop();
      return;
    }
    if (!this.targetIsAny && count === 1) cx.report(last, SINGLE).drop();
  }
}

const SINGLE: Message = Message.new("", "Prefer default export on a file with single export.");

const ANY: Message = Message.new("", "Prefer default export to be present on every file that has export.");

export class ExportSummary implements Value {
  constructor(
    /** True if there's a default export, an `export *` or a type export. */
    readonly isExempt: boolean,
    readonly count: u32,
    /** upstream's `namedExportNode`: the span to report. */
    readonly last: Span | null,
  ) {}

  withIsExempt(value: boolean): ExportSummary {
    "use inline";
    return new ExportSummary(value, this.count, this.last);
  }

  withCount(value: u32): ExportSummary {
    "use inline";
    return new ExportSummary(this.isExempt, value, this.last);
  }

  withLast(value: Span | null): ExportSummary {
    "use inline";
    return new ExportSummary(this.isExempt, this.count, value);
  }

  static default(): ExportSummary {
    return new ExportSummary(false, 0, null);
  }

  /** Listeners run in no particular order. ESLint visits the node that starts later last. */
  recordNamedExport(node: Span): ExportSummary {
    "use inline";
    let self: ExportSummary = this;
    const span = self.last;
    if (span === null || span.start < node.start) {
      self = self.withLast(node);
      return self;
    }
    return self;
  }

  /** oxlint's version, which uses its module record. That only has the top level, with one entry per name. */
  static fromModuleRecord(file: File, targetIsAny: boolean): ExportSummary {
    if (exportDefault(file) !== null) return new ExportSummary(true, 0, null);
    const record = pinned(ModuleRecord.new(file));
    const { indirectExportEntries: indirect, localExportEntries: local } = record;
    let x2 = record.starExportEntries.length !== 0;
    if (!x2) {
      const all = indirect.all();
      const exportEntrys = local.all();
      let found: boolean = false;
      outer: {
        for (const item of all) {
          if (item.isType) {
            found = true;
            break outer;
          }
        }
        for (const exportEntry of exportEntrys) {
          if (exportEntry.isType) {
            found = true;
            break outer;
          }
        }
      }
      x2 = found;
    }
    const count = indirect.length + local.length;
    let last: Span | null;
    if (targetIsAny) {
      const all = indirect.all();
      const exportEntrys = local.all();
      let best: Pinned<ExportEntry> | null = null;
      let top: u32 | null = null;
      for (const item of all) {
        const key = item.statementSpan.start;
        if (top === null || orderOf(key, top) >= 0) {
          best = item;
          top = key;
        }
      }
      for (const exportEntry of exportEntrys) {
        const key = exportEntry.statementSpan.start;
        if (top === null || orderOf(key, top) >= 0) {
          best = exportEntry;
          top = key;
        }
      }
      last = best !== null ? best.statementSpan : null;
    } else if (indirect.length > 0) {
      const entry = indirect.room[0];
      last = entry.span;
    } else {
      last = local.length > 0 ? local.room[0].statementSpan : null;
    }
    return new ExportSummary(x2, count, last);
  }
}

/** upstream's `captureDeclaration`. A hole counts as one, and so does an element that has a default or follows `...`. */
function captureDeclaration(pattern: Pat): u32 {
  let count: u32 = 0;
  const pending = pinned(new Vec<Pat>(96));
  pending.push(pattern);
  while (pending.length > 0) {
    const pat = pending.pop();
    const kind = pat.kind();
    switch (kind.kind) {
      case PatKindTag.Object: {
        const properties = kind.value;
        for (const it of properties.each(PatProp)) {
          if (it.isRest() || it.default() !== null) count = (count + 1) >>> 0;
          else pending.push(it.value());
        }
        break;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        for (const it of elements.each(PatElem)) {
          const element = it.pat();
          if (element !== null && !it.isRest() && it.default() === null) pending.push(element);
          else count = (count + 1) >>> 0;
        }
        break;
      }
      case PatKindTag.Ident:
      case PatKindTag.Missing:
        count = (count + 1) >>> 0;
        break;
    }
  }
  return count;
}

const PREFER_DEFAULT_EXPORT_ON: Pinned<On> = On.new()
  .withStmts([
    StmtTag.Var,
    StmtTag.Fn,
    StmtTag.Class,
    StmtTag.Interface,
    StmtTag.TypeAlias,
    StmtTag.Enum,
    StmtTag.Module,
    StmtTag.ImportEquals,
    StmtTag.ExportStar,
    StmtTag.ExportDefault,
  ])
  .exportSpecs()
  .finish();
