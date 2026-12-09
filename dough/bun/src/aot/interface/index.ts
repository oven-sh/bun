"use on demand";
"use among threads";
import { Ref, unreachable } from "../../../rust/core.ts";
import { boxed } from "../../../rust/pointers.ts";
import type { ReportEntry } from "../report/entry.ts";
import type { SourceTexts } from "../report/source-texts.ts";
import type { Statistics } from "../statistics.ts";
import type { Made } from "../../model/aot/table.ts";
import { DynAny_3 } from "../../model/core/any.ts";

class EntryReportEntryAsAny_3 extends DynAny_3 {
  constructor(readonly it: Gc<Ref<ReportEntry>>) {
    super();
  }
}

class MadeAsAny_3 extends DynAny_3 {
  constructor(readonly it: Pinned<Made>) {
    super();
  }
}

class SourceTextsSourceTextsAsAny_3 extends DynAny_3 {
  constructor(readonly it: Pinned<SourceTexts>) {
    super();
  }
}

class StatisticsStatisticsAsAny_3 extends DynAny_3 {
  constructor(readonly it: Pinned<Statistics>) {
    super();
  }
}

export function newOpaque_EntryReportEntry(value: ReportEntry): DynAny_3 {
  return new EntryReportEntryAsAny_3(boxed(value));
}

export function newOpaque_Made(value: Pinned<Made>): DynAny_3 {
  return new MadeAsAny_3(value);
}

export function newOpaque_SourceTextsSourceTexts(value: Pinned<SourceTexts>): DynAny_3 {
  return new SourceTextsSourceTextsAsAny_3(value);
}

export function newOpaque(value: Pinned<Statistics>): DynAny_3 {
  return new StatisticsStatisticsAsAny_3(value);
}

export function opaqueGet_EntryReportEntry(self: DynAny_3): ReportEntry {
  "use inline";
  if (!(self instanceof EntryReportEntryAsAny_3)) unreachable();
  return self.it.value;
}

export function opaqueGet(self: DynAny_3): Pinned<Made> {
  "use inline";
  if (!(self instanceof MadeAsAny_3)) unreachable();
  return self.it;
}

export function opaqueGet_SourceTextsSourceTexts(self: DynAny_3): Pinned<SourceTexts> {
  "use inline";
  if (!(self instanceof SourceTextsSourceTextsAsAny_3)) unreachable();
  return self.it;
}

export function opaqueGet_StatisticsStatistics(self: DynAny_3): Pinned<Statistics> {
  "use inline";
  if (!(self instanceof StatisticsStatisticsAsAny_3)) unreachable();
  return self.it;
}

export function opaqueGetMut(self: DynAny_3): Pinned<Made> {
  "use inline";
  if (!(self instanceof MadeAsAny_3)) unreachable();
  return self.it;
}
