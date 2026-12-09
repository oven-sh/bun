"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { Relaxed, bitOf } from "dough";
import { NO_AVX, NO_AVX2 } from "../bun-core/global.ts";
import { bunCpuFeatures } from "../model/crash-handler/cpu-features.ts";

type CPUFeatures = u8;

type Flags = u8;

const FLAGS_SSE42: Flags = 1 << 1;
const FLAGS_POPCNT: Flags = 1 << 2;
const FLAGS_AVX: Flags = 1 << 3;
const FLAGS_AVX2: Flags = 1 << 4;
const FLAGS_AVX512: Flags = 1 << 5;

const NAMED_FLAGS: Lasting<[string, Flags][]> = [
  ["sse42", FLAGS_SSE42],
  ["popcnt", FLAGS_POPCNT],
  ["avx", FLAGS_AVX],
  ["avx2", FLAGS_AVX2],
  ["avx512", FLAGS_AVX512],
];

export function cpuFeaturesFmt(self: CPUFeatures, f: Formatter): true | null {
  let isFirst: boolean = true;
  for (const [name, bit] of NAMED_FLAGS) {
    if ((self & bit) === bit) {
      if (!isFirst) f.add(" ");
      isFirst = false;
      f.add(name);
    }
  }
  return true;
}

export function cpuFeaturesIsEmpty(self: CPUFeatures): boolean {
  return self === 0;
}

export function cpuFeaturesHasAnyAvx(self: CPUFeatures): boolean {
  "use inline";
  return (self & FLAGS_AVX) === FLAGS_AVX || (self & FLAGS_AVX2) !== 0 || (self & FLAGS_AVX512) !== 0;
}

export function cpuFeaturesGet(): CPUFeatures {
  const raw = bunCpuFeatures();
  // sanity check: `none` bit clear and no padding bits set
  const given = bitOf((raw & FLAGS_AVX) !== FLAGS_AVX);
  let was: usize = NO_AVX[0];
  let isDone = false;
  while (!isDone) {
    const old = Relaxed.compareExchange(NO_AVX, 0, was, was + given);
    isDone = old === was;
    was = old;
  }
  const given2 = bitOf((raw & FLAGS_AVX2) !== FLAGS_AVX2);
  let was2: usize = NO_AVX2[0];
  let isDone2 = false;
  while (!isDone2) {
    const old = Relaxed.compareExchange(NO_AVX2, 0, was2, was2 + given2);
    isDone2 = old === was2;
    was2 = old;
  }
  return raw;
}
