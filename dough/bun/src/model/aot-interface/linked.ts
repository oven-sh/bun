"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Vec, vecOf } from "../../../rust/vec.ts";
import type { SourceProvider } from "../../aot/load/source-provider.ts";
import type { Options } from "../../aot/options.ts";
import type { Compilation } from "../../aot/interface/compile.ts";
import { opaqueGet, opaqueGetMut } from "../../aot/interface/index.ts";
import { type ReportInput, reportEntryLine } from "../../aot/interface/report.ts";
import type { Log } from "../../ast/index.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import type { EngineModuleId } from "./engine/shared.ts";
import { compile } from "../aot/table.ts";
import type { DynAny_3 } from "../core/any.ts";
import { EXPLAIN_SET_TEXT, type ExplainSet } from "../../options-types/aot-options.ts";
import { UnseenCodeCause, UsedFeatures } from "../../trim/model.ts";

export function bunAotCompile(options: Pinned<Options>, provider: SourceProvider, log: Log): Compilation {
  return compile(options, provider, log);
}

export function bunAotCheckOptionWord(given: Lasting<Bytes[]>, given2: Bytes): void {
  "use inline";
}

export function bunAotUsedFeatures(given: DynAny_3): UsedFeatures {
  return UsedFeatures.withCause(UnseenCodeCause.OptionAdmitsCode).moved();
}

export function bunAotImage(result: DynAny_3): Bytes | null {
  "use inline";
  const table = opaqueGet(result).table;
  return table !== null ? table.bytes() : null;
}

export function bunAotImageMutAndSymbols(result: DynAny_3): [Bytes | null, Bytes] {
  "use inline";
  const table = opaqueGetMut(result).table;
  return [table !== null ? table.bytes() : null, OF_TEXT_TABLE];
}

export function bunAotEntryModuleIds(result: DynAny_3): Lasting<EngineModuleId[]> {
  return opaqueGet(result).entries.all();
}

export function bunAotCollectReportEntries(given: ReportInput, kinds: ExplainSet): Vec<DynAny_3> {
  const any2 =
    (kinds & EXPLAIN_SET_TEXT) === EXPLAIN_SET_TEXT
      ? reportEntryLine(
          EXPLAIN_SET_TEXT,
          Buf.ofText("This build of Bun goes by a rehearsal of the program and not by its types, so there is nothing to explain."),
        )
      : null;
  const all: Lasting<DynAny_3[]> = any2 !== null ? [any2] : [];
  return vecOf<DynAny_3>(all);
}

export function bunAotWriteObfuscationMap(given: DynAny_3, given2: DynAny_3, given3: Bytes, given4: Bytes | null): Buf {
  return new Buf();
}
