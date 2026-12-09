"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { u64 } from "dough";
import type { ProgramView } from "../diagnostics.ts";
import { forEachMut } from "../ir/parallel.ts";
import type { Statistics } from "../statistics.ts";
import { immutableCountChar } from "../../bun-core/string/immutable.ts";
import { StatisticId } from "../../codegen/aot-schema-interface.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { FileOrigin } from "../../sema/check/aot/diagnostic-effect.ts";
import type { RoleDecision } from "../../sema/driver/compile.ts";
import { fileInWrittenTextEnd } from "../../sema/hir.ts";
import { FileRole, filesIsCompiled } from "../../sema/program/code-graph.ts";

const PROGRAM: [StatisticId, StatisticId] = [StatisticId.SourceBytes, StatisticId.SourceLines];
const PACKAGES: [StatisticId, StatisticId] = [StatisticId.SourceBytesOfPackages, StatisticId.SourceLinesOfPackages];
const SIZES_OF_TABLE: Lasting<[StatisticId, StatisticId][]> = [PROGRAM, PACKAGES];

function statisticOf(origin: FileOrigin, role: FileRole, isData: boolean): StatisticId {
  if (role === FileRole.TypesOnly) return StatisticId.SourceFilesTypesOnly;
  if (origin === FileOrigin.Runtime && (role === FileRole.Checked || role === FileRole.Inferred)) return StatisticId.SourceFilesRuntime;
  if ((role === FileRole.Checked || role === FileRole.Inferred) && isData) return StatisticId.SourceFilesData;
  if (role === FileRole.Checked && !isData) return StatisticId.SourceFilesChecked;
  return StatisticId.SourceFilesInferred;
}

function countLines(text: Bytes): u64 {
  "use inline";
  const lineBreaks = u64(immutableCountChar(text, 10));
  if (text.length === 0 || (text.length > 0 && text[text.length - 1] === 10)) return lineBreaks;
  return lineBreaks + 1n;
}

function sizesOf(statistic: StatisticId, origin: FileOrigin): Lasting<[StatisticId, StatisticId][]> {
  "use inline";
  if (statistic === StatisticId.SourceFilesTypesOnly)
    return [[StatisticId.SourceBytesOfDeclarations, StatisticId.SourceLinesOfDeclarations]];
  if (statistic === StatisticId.SourceFilesRuntime) return [[StatisticId.SourceBytesOfBun, StatisticId.SourceLinesOfBun]];
  if (origin === FileOrigin.DependencySource || origin === FileOrigin.DependencyJavaScript) return SIZES_OF_TABLE;
  return [PROGRAM];
}

export function countFiles(
  statistics: Pinned<Statistics>,
  view: ProgramView,
  roles: Pinned<RoleDecision>,
  inParallel: (a: usize, b: (a: usize) => void) => void,
): void {
  const files = view.files();
  const countedTexts = pinned(new Vec<[Bytes, u64, Lasting<[StatisticId, StatisticId][]>]>());
  const end = roles.roles.length;
  for (let index = 0; index < end; index++) {
    const role = filesIsCompiled(files, index) ? roles.role(index) : FileRole.TypesOnly;
    const origin = view.origin(index);
    const statistic = statisticOf(origin, role, view.sources.isData(index));
    statistics.count(statistic, 1n);
    const hir = files.hir(index);
    const text = cowDeref_U8s(hir.text).subarray(0, fileInWrittenTextEnd(hir));
    countedTexts.push([text, 0n, sizesOf(statistic, origin)]);
  }
  forEachMut<[Bytes, u64, Lasting<[StatisticId, StatisticId][]>]>(countedTexts.all(), inParallel, given => {
    const next = countLines(given.value[0]);
    given.value = [given.value[0], next, given.value[2]];
  });
  for (const [text, lines, sizes] of countedTexts.all()) {
    for (const [bytesOfKind, linesOfKind] of sizes) {
      statistics.count(bytesOfKind, u64(text.length));
      statistics.count(linesOfKind, lines);
    }
  }
  const demotions = roles.demoted.all();
  let count = 0;
  for (const demotion of demotions) {
    const origin = view.origin(demotion.file);
    if (!!(origin === FileOrigin.Runtime || origin === FileOrigin.EvaluatedText)) continue;
    count++;
  }
  statistics.count(StatisticId.SourceFilesDemoted, u64(count));
}
