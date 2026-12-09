"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { saturatingAddU64 } from "../../rust/integers.ts";
import { anyFrom } from "../../rust/lists.ts";
import { Vec, isSameList, pinned } from "../../rust/vec.ts";
import { letters, u64 } from "dough";
import { type Uncut, UncutReasonKind, uncutReasonName } from "../exe-format/cut-model.ts";
import type { TrimSummary } from "./model.ts";
import { featureSetIsEmpty, featureSetIsSubsetOf } from "./removable-features/feature-set.ts";
import { type TrimFeature, trimFeatureFeatures, trimFeatureName } from "./removable-features/index.ts";
import { TRIM_FEATURE_ALL } from "./removable-features/index-tables.ts";

export function writeLogLines(summary: Pinned<TrimSummary>, lines: Pinned<Vec<Pinned<Buf>>>): void {
  if (featureSetIsEmpty(summary.removed) && summary.removedBytes() === 0n) return;
  lines.push(removedLine(summary));
  const uncut = summary.uncut;
  if (uncut !== null) lines.push(uncutLine(uncut));
}

/** The lines of `writeLogLines` that a build that does not log prints too. */
export function writeWarningLines(summary: Pinned<TrimSummary>, lines: Pinned<Vec<Pinned<Buf>>>): void {
  "use inline";
  const uncut = summary.uncut;
  if (uncut !== null && uncut.reason.kind === UncutReasonKind.NoCuts) lines.push(uncutLine(uncut));
}

function coveringNames(removed: Lasting<u64[]>): Vec<TrimFeature> {
  const candidates = pinned(new Vec<[TrimFeature, Lasting<u64[]>]>());
  for (const item of TRIM_FEATURE_ALL) {
    const features2 = trimFeatureFeatures(item);
    if (!(!featureSetIsEmpty(features2) && featureSetIsSubsetOf(features2, removed))) continue;
    candidates.push([item, features2]);
  }
  const isCovered = (index: usize, features: Lasting<u64[]>): boolean => {
    const trimFeatures = candidates.all();
    return anyFrom(0, trimFeatures.length, i => {
      const other = trimFeatures[i][1];
      return featureSetIsSubsetOf(features, other) && (!isSameList(features, other, (x, y) => x === y) || i < index);
    });
  };
  const trimFeatures = candidates.all();
  const vec = pinned(new Vec<TrimFeature>());
  for (let item = 0; item < trimFeatures.length; item++) {
    const trimFeature = trimFeatures[item];
    const features = trimFeature[1];
    if (isCovered(item, features)) continue;
    const name = trimFeature[0];
    vec.push(name);
  }
  return vec.moved();
}

function writeMegabytes(out: Pinned<Buf>, bytes: u64): void {
  "use inline";
  const tenths: u64 = saturatingAddU64(bytes, 50000n) / 0x186a0n;
  out.addText(`${tenths / 10n}.${tenths % 10n}`);
}

function removedLine(summary: Pinned<TrimSummary>): Buf {
  const line = pinned(Buf.ofText("compile.trim: removed "));
  writeMegabytes(line, summary.removedBytes());
  line.addText(" MB of the runtime, ");
  writeMegabytes(line, summary.fileBytesSaved);
  line.addText(" MB of it from the file");
  const all = coveringNames(summary.removed).all();
  for (let index = 0; index < all.length; index++) {
    const name = all[index];
    const separator = index === 0 ? letters(": ") : letters(", ");
    line.add(separator);
    line.addText(trimFeatureName(name));
  }
  return line.moved();
}

function uncutLine(uncut: Uncut): Buf {
  let prefix: Bytes;
  let beforeReason: Bytes;
  let afterReason: Bytes;
  if (uncut.reason.kind === UncutReasonKind.NoCuts) {
    prefix = letters("compile.trim: warning: ");
    beforeReason = letters(" MB could not leave the file (");
    afterReason = letters(") and was overwritten in place");
  } else {
    prefix = letters("compile.trim: ");
    beforeReason = letters(" MB stayed in the file as filler (");
    afterReason = letters(")");
  }
  const line = pinned(Buf.of(prefix));
  writeMegabytes(line, uncut.bytes);
  line.add(beforeReason);
  line.addText(uncutReasonName(uncut.reason));
  line.add(afterReason);
  return line.moved();
}
