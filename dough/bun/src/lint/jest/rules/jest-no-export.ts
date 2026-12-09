"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { ExportSpec } from "../../ast/decl.ts";
import { body } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import {
  Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  type PossibleCall,
  PossibleJestNode,
  Runner,
  equalsJestFnKind,
  isFor,
  isJestFile,
  mentionsTest,
  meta,
  parseGeneralJestFnCall,
  possibleJestNodes,
  runnerOf,
} from "../jest.ts";
import { isTypeExportDeclaration } from "../../oxlint/import.ts";
import { ModuleRecord, inHashOrder } from "../../oxlint/module-record.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import type { Json } from "../../../sema/json.ts";

/** Prevents using exports if a file has one or more tests in it. */
export class NoExport<RUNNER extends Exact<number>> implements Value {
  constructor(readonly runner: RUNNER) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    return meta(runner, "no-export", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(given: Lasting<Json[]>, runner: RUNNER): NoExport<RUNNER> {
    return new NoExport<RUNNER>(runner);
  }

  start(file: File): true | null {
    "use inline";
    return (isFor(file, this.runner) && mentionsTest(file) && isJestFile(file)) || null;
  }

  finish(cx: Pinned<Cx<NoExport<RUNNER>>>): void {
    jestNoExportRunOnce(new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message))));
  }
}

const NO_EXPORT: Message = Message.new("", "Do not export from a test file.");

function jestNoExportRunOnce(ctx: Ctx): void {
  const file = ctx.file;
  const found = body(file).some(
    Stmt,
    it =>
      it.isExported() ||
      holdsFor(it.tag(), tag => tag === StmtTag.ExportStar || tag === StmtTag.ExportDefault || tag === StmtTag.ExportNamed),
  );
  if (!found) return;
  const runner = ctx.runner;
  const it = possibleJestNodes(file, runner);
  const bytess: [Lasting<Bytes[]>, Lasting<PossibleCall[]>] = it !== null ? [it.originals.all(), it.calls.all()] : [[], []];
  const [originals, calls] = bytess;
  const hasTests = calls.some(x => {
    const possibleNode = PossibleJestNode.of(file, runner, originals, x);
    const generalJestFnCall = parseGeneralJestFnCall(file, possibleNode);
    return (
      generalJestFnCall !== null && equalsJestFnKind(generalJestFnCall.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test })
    );
  });
  if (hasTests) {
    const moduleRecord = pinned(ModuleRecord.new(file));
    // oxlint's parser inserts them in source order, and the rule iterates that hash map, so the reports follow its
    // order.
    const iterator = pinned(moduleRecord.exportedBindings.iter<Span, Span>());
    const all = pinned(new Vec<[Name, Span]>());
    for (let it: [Name, Span] | null = iterator.next(); it !== null; it = iterator.next()) all.push([it[0], it[1]]);
    sortSliceUnstableByKey<[Name, Span], u32>(all.all(), it => it[1].start, u32Cmp);
    const bindings = pinned(inHashOrder(all));
    const names = bindings.all();
    const exportDefault = moduleRecord.exportDefault();
    const spans: Lasting<Span[]> = exportDefault !== null ? [exportDefault] : [];
    const count = names.length;
    const count2 = count + spans.length;
    for (let i = 0; i < count2; i++) {
      const span = i < count ? names[i][1] : spans[i - count];
      let holds: boolean = ctx.runner === Runner.Bun;
      if (holds) {
        const it = body(file).find(Stmt, stmt => stmt.spannedSpan().contains(span));
        if (it !== null) {
          const kind = it.kind();
          if (kind.kind === StmtKindTag.ExportNamed) {
            const export_ = kind.value;
            // Importing a type doesn't run the file, so type exports are fine under Bun. oxlint reports them.
            holds = export_.isTypeOnly() || export_.items().some(ExportSpec, it => it.isTypeOnly() && it.span().contains(span));
          } else {
            holds = isTypeExportDeclaration(it);
          }
        } else {
          holds = false;
        }
      }
      if (!holds) ctx.withReport(span, NO_EXPORT).drop();
    }
  }
}
