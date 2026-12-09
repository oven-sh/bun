"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { numberFract, u32OfFloat } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { OfBytes4 } from "../../../common/manuals.ts";
import { type Import, ImportSpec } from "../../ast/decl.ts";
import { type Iter, body } from "../../ast/index.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectNumber, optionsIsEmpty, optionsNumber, optionsObject } from "../../options.ts";
import { ImportEntry, type ImportImportName, ImportImportNameKind } from "../../oxlint/import.ts";
import { Systems, visit } from "../module-visitor.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { REQUIRE_BIT } from "../../tables.ts";
import { numberToString } from "../../utils/text.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce the maximum number of dependencies a module can have. */
export class MaxDependencies implements Value {
  constructor(
    /** `max` as oxlint parses it. */
    readonly max: u32,
    /**
     * `max` as the plugin reads it. `null` if there are options without a `max`, because no count is greater than
     * `undefined`.
     */
    readonly pluginMax: number | null,
    readonly ignoreTypeImports: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "max-dependencies", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(options: Lasting<Json[]>): MaxDependencies {
    const n = optionsNumber(options, 0);
    const max = n !== null ? (numberFract(+n) === 0 && n >= 0 && n <= (0xffffffff as number) ? u32OfFloat(n) : null) : null;
    if (max !== null) return new MaxDependencies(max, null, false);
    const pluginMax = optionsIsEmpty(options) ? 10 : objectNumber(optionsObject(options, 0), "max");
    const options2 = optionsObject(options, 0);
    const n2 = objectNumber(options2, "max");
    const x = n2 !== null ? (numberFract(+n2) === 0 && n2 >= 0 && n2 <= (0xffffffff as number) ? u32OfFloat(n2) : null) : null;
    return new MaxDependencies(x ?? 10, pluginMax, objectBoolOr(options2, "ignoreTypeImports", false));
  }

  start(file: File): true | null {
    if (file.language.isOxlint) {
      // Upper bound: a file can't depend on more modules than it has statements and calls that can load one.
      const iterator = body(file).iter();
      let found: Import | null = null;
      let count = 0;
      for (const stmt of body(file).each(Stmt)) {
        const kind = stmt.kind();
        const import2 = kind.kind === StmtKindTag.Import ? kind.value : null;
        if (import2 === null) continue;
        if (!(count++ >= this.max)) continue;
        found = import2;
        break;
      }
      return found !== null ? true : null;
    }
    let sum: usize = 0;
    for (const item of [StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar] as const) {
      const stmtsOf = file.stmtsOf(item);
      let count = 0;
      for (const item of stmtsOf) {
        Stmt.fromRaw(file, item);
        count++;
      }
      sum += count;
    }
    let candidates: usize = sum;
    const exprsOf = file.exprsOf(ExprTag.ImportCall);
    candidates += exprsOf.length;
    if (mentionsBit(file, REQUIRE_BIT)) {
      const exprsOf = file.exprsOf(ExprTag.Call);
      candidates += exprsOf.length;
    }
    const pluginMax = this.pluginMax;
    if (pluginMax === null) return null;
    return candidates > pluginMax ? true : null;
  }

  finish(cx: Pinned<Cx<MaxDependencies>>): void {
    const dependencySources = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
    // Returns true for the first dependency over the limit.
    // oxlint only iterates over the bindings that top-level `import`s declare, and reports the first source over
    // the limit.
    if (cx.base.file.language.isOxlint) {
      let firstExceeding: Span | null = null;
      for (const stmt of body(cx.base.file).each(Stmt)) {
        const kind = stmt.kind();
        const declaration: Import | null = kind.kind === StmtKindTag.Import ? kind.value : null;
        if (declaration === null) continue;
        const ident = declaration.default();
        const all: Lasting<ImportImportName[]> = ident !== null ? [{ kind: ImportImportNameKind.Default, value: ident }] : [];
        const namespace = declaration.namespace();
        const importImportNames: Lasting<ImportImportName[]> =
          namespace !== null ? [{ kind: ImportImportNameKind.NamespaceObject, value: namespace }] : [];
        const iterator: Pinned<Iter<ImportSpec>> = declaration.named().iter();
        for (const entry of all) {
          const entry2 = new ImportEntry(declaration, entry);
          const source = entry2.declaration.spec().bytes();
          const isType = entry2.isType();
          if (!(this.ignoreTypeImports && isType) && dependencySources.insert(source) && dependencySources.all.length === this.max + 1)
            firstExceeding = entry2.declaration.specSpan();
        }
        for (const entry of importImportNames) {
          const entry2 = new ImportEntry(declaration, entry);
          const source = entry2.declaration.spec().bytes();
          const isType = entry2.isType();
          if (!(this.ignoreTypeImports && isType) && dependencySources.insert(source) && dependencySources.all.length === this.max + 1)
            firstExceeding = entry2.declaration.specSpan();
        }
        for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
          const entry = new ImportEntry(declaration, { kind: ImportImportNameKind.Name, value: next });
          const source = entry.declaration.spec().bytes();
          const isType = entry.isType();
          if (!(this.ignoreTypeImports && isType) && dependencySources.insert(source) && dependencySources.all.length === this.max + 1)
            firstExceeding = entry.declaration.specSpan();
        }
      }
      if (firstExceeding !== null) {
        cx.report(firstExceeding, MAX_DEPENDENCIES)
          .data<usize>("module_count", dependencySources.all.length)
          .data<u32>("max", this.max)
          .drop();
      }
      return;
    }
    const visited = pinned(visit(cx.base.file, SYSTEMS));
    for (const it of visited.all()) {
      const importer = it.importer;
      let isType: boolean = false;
      if (importer.kind === NodeKind.Stmt) {
        const kind = importer.value.kind();
        if (kind.kind === StmtKindTag.Import && kind.value.isTypeOnly()) isType = true;
      }
      const source = it.specifier;
      !(this.ignoreTypeImports && isType) && dependencySources.insert(source) && dependencySources.all.length === this.max + 1;
    }
    const max = this.pluginMax;
    if (visited.length > 0 && max !== null) {
      const lastNode = visited.room[visited.length - 1];
      if (dependencySources.all.length > max) cx.report(lastNode.source, EXCEEDED).data<Pinned<Buf>>("max", numberToString(max)).drop();
    }
  }
}

const EXCEEDED: Message = Message.new("", "Maximum number of dependencies ({{max}}) exceeded.");
const MAX_DEPENDENCIES: Message = Message.new("", "File has too many dependencies ({{module_count}}). Maximum allowed is {{max}}.");
const SYSTEMS: Pinned<Systems> = new Systems(true, true, false);
