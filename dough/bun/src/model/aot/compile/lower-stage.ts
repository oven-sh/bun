"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { LoweredUnit, type ProjectToLower, mayFailWhereLoaded } from "../../../aot/compile/lower-stage.ts";
import type { DiagnosticBuffer } from "../../../aot/diagnostics.ts";
import { cowDeref_U8s } from "../../alloc/borrow.ts";
import { lowered, loweredSo, ofCode, ofData, remarks, throwing as aotTextsThrowing, unread as aotTextsUnread } from "../texts.ts";
import { FileOrigin } from "../../../sema/check/aot/diagnostic-effect.ts";
import type { Checker } from "../../../sema/check/flow.ts";
import type { PartsOfVisit } from "../../../sema/driver/compile/parts.ts";
import type { ExprId } from "../../../sema/hir.ts";
import type { FileId } from "../../../sema/program.ts";

export function lowerOrRefuse(
  it: Pinned<ProjectToLower>,
  checker: Checker,
  file: FileId,
  given: PartsOfVisit,
): Pinned<LoweredUnit> | null | undefined {
  const inputs = it.inputs;
  const files = it.loaded.loaded.files;
  const graph = it.keys.graph;
  const throwing = (sentence: Bytes): Pinned<LoweredUnit> | null | undefined => aotTextsThrowing(file, sentence);
  const mayFail =
    mayFailWhereLoaded(it.keys.project, inputs.runsTests, graph, file) || it.loaded.view().origin(file) === FileOrigin.EvaluatedText;
  const sentence = it.decided.refusalOf(file);
  if (sentence !== null) return throwing(sentence);
  const isPutOff = (): boolean => it.isNestedTooDeeplyToCheck(checker, file) || it.isCommonjsFileThatFoldingRefuses(file);
  if (it.cannotBeLowered(checker, file) || (mayFail && isPutOff())) {
    const sentence = mayFail ? it.describeFirstError(checker, file) : null;
    return sentence !== null ? throwing(sentence.bytes()) : null;
  }
  const unread = aotTextsUnread(files, file, it.loaded.sources.modulePaths(file).displayPath);
  if (unread !== null) return unread;
  if (it.loaded.sources.isData(file) || cowDeref_U8s(files.hir(file).text).length === 0)
    return lowered(file, ofData(files, file, inputs.pageManifests), new Buf(), false, false);
  const [diagnostics, idle]: [Pinned<DiagnosticBuffer>, Pinned<Vec<ExprId>>] = remarks(checker, files, file, inputs.removable);
  if (mayFail) {
    const sentence = diagnostics.takeErrorsFoundAtLoad(it.loaded.view());
    if (sentence !== null) return throwing(sentence.bytes());
  }
  const unit = ofCode(files, graph, file, inputs, idle.all(), it.loaded.sources.diagnosticPath(file));
  const base = pinned(loweredSo(unit));
  return new LoweredUnit(
    base.unit,
    diagnostics.moved(),
    base.queries.copy(),
    base.functionsLowered,
    base.valuesLowered,
    base.knownHelpers,
    base.functionSourcesReparsed,
    base.writtenFunctionNames.moved(),
    base.thrownAtLoad,
  );
}
