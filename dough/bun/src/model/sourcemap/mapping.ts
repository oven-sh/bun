"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Vec, pinned, sortPart } from "../../../rust/vec.ts";
import { ParseMappingsState } from "../highway.ts";
import {
  type List,
  ListValueKind,
  Mapping,
  MappingWithoutName,
  type ParseOptions,
  type SimdResult,
  SimdResultKind,
} from "../../sourcemap/mapping.ts";

export function parseSimd(given: Bytes, given2: Pinned<List>, given3: i32, given4: ParseOptions): SimdResult {
  "use inline";
  return { kind: SimdResultKind.Done, resumeAt: 0, state: ParseMappingsState.default(), hasNames: false };
}

export function sort(it: Pinned<List>): void {
  const impl = it.impl;
  if (impl.kind === ListValueKind.WithoutNames) {
    const list = impl.value;
    const end = list.len;
    const all = pinned(new Vec<MappingWithoutName>());
    all.reserve(end);
    for (let i = 0; i < end; i++) all.push(new MappingWithoutName(list.generated.room[i], list.original.room[i], list.sourceIndex.room[i]));
    sortPart(
      all.room,
      0,
      all.length,
      (x, y) => orderOf(x.generated.lines, y.generated.lines) || orderOf(x.generated.columns, y.generated.columns),
    );
    const mappingWithoutNames = all.all();
    for (let item = 0; item < mappingWithoutNames.length; item++) {
      const it = mappingWithoutNames[item];
      list.generated.room[item] = it.generated;
      list.original.room[item] = it.original;
      list.sourceIndex.room[item] = it.sourceIndex;
    }
    return;
  }
  const list = impl.value;
  const end = list.len;
  const all = pinned(new Vec<Mapping>());
  all.reserve(end);
  for (let i = 0; i < end; i++) {
    all.push(new Mapping(list.generated.room[i], list.original.room[i], list.sourceIndex.room[i], list.nameIndex.room[i]));
  }
  sortPart(
    all.room,
    0,
    all.length,
    (x, y) => orderOf(x.generated.lines, y.generated.lines) || orderOf(x.generated.columns, y.generated.columns),
  );
  const mappings = all.all();
  for (let item = 0; item < mappings.length; item++) {
    const it = mappings[item];
    list.generated.room[item] = it.generated;
    list.original.room[item] = it.original;
    list.sourceIndex.room[item] = it.sourceIndex;
    list.nameIndex.room[item] = it.nameIndex;
  }
}
