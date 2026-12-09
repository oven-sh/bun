"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { bunAotNewReportLine } from "./linked.ts";
import type { DynAny_3 } from "../../model/core/any.ts";
import type { ExplainSet } from "../../options-types/aot-options.ts";

class SourceChanged implements Value {
  constructor(readonly path: Pinned<Buf>) {}
}

export function reportEntryLine(kind: ExplainSet, text: Pinned<Buf>): DynAny_3 {
  return bunAotNewReportLine(kind, text);
}

export class ReportInput implements Value {}

export class ThrownSourceChanged {
  constructor(readonly error: SourceChanged) {}
}
