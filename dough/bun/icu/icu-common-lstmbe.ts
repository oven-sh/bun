// Made by tools/from-rust/bun.sh.
import { ch, floatOf32, i64, load16, load32, subarray, u64, wrapI64 } from "dough";
import { Ref } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { lastIndexOfChar, listed, zeros } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { usizeOfInt } from "../rust/integers.ts";
import { numberTanh } from "../rust/formatting.ts";
import { saturatingMulUsize } from "../rust/rare.ts";
import { BEGIN, MAX_CLUSTER_LENGTH } from "./constants.ts";
import { MIN_WORD_SPAN, SINGLE, UBRK_DONE } from "./constants-2.ts";
import {
  URES_INT_VECTOR,
  U_BUFFER_OVERFLOW_ERROR,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
  U_RESOURCE_TYPE_MISMATCH,
} from "./constants-3.ts";
import { HashMapU8sUsize, LSTMBreakEngine } from "./records-4.ts";
import { MapEntryU8sUsizeKind } from "./records-5.ts";
import type { LocidStorage, MapEntryU8sUsize } from "./records-5.ts";
import { MapOccupiedEntryU8sUsize, MapVacantEntryU8sUsize, Matrix } from "./records-6.ts";
import { Opened } from "./records-7.ts";
import { ResourceValue } from "./records-8.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode, Weights } from "./records-11.ts";
import { BYTES_DATA, BYTES_DICT, BYTES_EMBEDDINGS, BYTES_HUNITS } from "./literals.ts";
import { BYTES_LSTM, BYTES_MODEL, BYTES_TYPE } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_BRKITR } from "./tables-3.ts";
import { DEFAULT_LOCALE } from "./tables-6.ts";
import { put2 } from "./members.ts";
import { bytesViewSlice_I324RangeFromUsize, bytesViewSlice_I324RangeUsize, bytesViewSlice_U162RangeUsize } from "./icu-common-bytes.ts";
import { smallCharsAdd, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import { breakCacheNext, breakCachePreceding } from "./icu-common-rbbi-cache.ts";
import { breakIteratorCreateCharacterRules } from "./icu-common-brkiter.ts";
import { placesAdd, placesFind_Fn } from "./model-entry.ts";
import { initDefaultLocale } from "./icu-common-locid-2.ts";
import { entryOpenDirect, openWithType } from "./icu-common-uresbund-2.ts";
import {
  uResourceBundleGetByKey,
  uResourceBundleGetByKeyWithFallback,
  uResourceBundleGetDataStringByKey,
  uResourceBundleRoot,
} from "./icu-common-uresbund-3.ts";
import { resGetDataString, resourceDataItemAt } from "./icu-common-uresdata.ts";
import { resourceValueGetArray, resourceValueGetInt, resourceValuePayload } from "./icu-common-uresdata-2.ts";
import { fnsCopyAt_F32 } from "./icu-common-slice-ext.ts";
import { hashMapDefault_U8sUsizeBuildHasherDefaultOneShotHasher } from "./model-hashbrown-map.ts";
import { oneShotHasherWrite } from "./model-bun-wyhash.ts";

/** Computes one step of an LSTM with a forget gate. `ifco` is scratch space. */
export function lstmbeCompute_MapMapIterU8s4FnFn(
  weights: Pinned<Weights>,
  x: Lasting<f32[]>,
  h: Lasting<f32[]>,
  c: Lasting<f32[]>,
  ifco: Lasting<f32[]>,
): void {
  const rows: Bytes = bytesViewSlice_I324RangeUsize(weights.b.data, [0 * weights.b.d2, (0 + 1) * weights.b.d2]);
  const to = Math.trunc(rows.length / 4);
  const count = Math.min(ifco.length, to);
  for (let i = 0; i < count; i++) {
    const value: f32 = floatOf32((load32(rows, i * 4) | 0) >>> 0);
    ifco[i] = value as f32;
  }
  for (let j = 0; j < x.length; j++) {
    const aJ: f32 = x[j];
    const rows2: Bytes = bytesViewSlice_I324RangeUsize(weights.w.data, [j * weights.w.d2, (j + 1) * weights.w.d2]);
    const to2 = Math.trunc(rows2.length / 4);
    const count2 = Math.min(ifco.length, to2);
    for (let i = 0; i < count2; i++) {
      const bJi: f32 = floatOf32((load32(rows2, i * 4) | 0) >>> 0);
      ifco[i] = Math.fround(+ifco[i] + +Math.fround(+aJ * +bJi));
    }
  }
  for (let j = 0; j < h.length; j++) {
    const aJ = h[j];
    const rows2: Bytes = bytesViewSlice_I324RangeUsize(weights.u.data, [j * weights.u.d2, (j + 1) * weights.u.d2]);
    const to2 = Math.trunc(rows2.length / 4);
    const count2 = Math.min(ifco.length, to2);
    for (let i = 0; i < count2; i++) {
      const bJi: f32 = floatOf32((load32(rows2, i * 4) | 0) >>> 0);
      ifco[i] = Math.fround(+ifco[i] + +Math.fround(+aJ * +bJi));
    }
  }
  const hunits = h.length;
  const count2 = Math.min(h.length, c.length);
  for (let unit = 0; unit < count2; unit++) {
    const gate = (number: usize): f32 => {
      const at = number * hunits + unit;
      let x2: f32;
      if (at < ifco.length) {
        const value = ifco[at];
        x2 = value;
      } else {
        x2 = 0;
      }
      const x22: f32 = x2;
      return x22;
    };
    const next: f32 = Math.fround(
      +Math.fround(
        +c[unit] * +Math.fround(+Math.fround(1) / +Math.fround(+Math.fround(1) + +Math.fround(Math.exp(+Math.fround(-gate(1)))))),
      ) +
        +Math.fround(
          +Math.fround(+Math.fround(1) / +Math.fround(+Math.fround(1) + +Math.fround(Math.exp(+Math.fround(-gate(0)))))) *
            +Math.fround(numberTanh(+gate(2))),
        ),
    );
    c[unit] = next;
    const next2: f32 = Math.fround(
      +Math.fround(numberTanh(+c[unit])) *
        +Math.fround(+Math.fround(1) / +Math.fround(+Math.fround(1) + +Math.fround(Math.exp(+Math.fround(-gate(3)))))),
    );
    h[unit] = next2;
  }
}

/** Calls `add` with each cluster. ICU4C: lstmbe.cpp, GraphemeClusterVectorizer::vectorize */
export function graphemeClusters(text: Lasting<u16[]>, range: [usize, usize], add: (a: [usize, usize]) => void): void {
  const x: Gc<Ref<Gc<Ref<LocidStorage>> | null>> | null = DEFAULT_LOCALE.value;
  const iter = pinned(breakIteratorCreateCharacterRules(x !== null ? x.value!.value : initDefaultLocale()));
  iter.segmenter.languageBreakEngines.findsClusters = true as boolean;
  if (range[0] !== 0) breakCachePreceding(iter.breakCache, iter.segmenter, text, range[0] | 0) ?? UBRK_DONE;
  let last: usize = range[0];
  while (last < range[1]) {
    const current2 = breakCacheNext(iter.breakCache, iter.segmenter, text) ?? UBRK_DONE;
    const current = current2 === UBRK_DONE ? range[1] : Math.min(range[1], usizeOfInt(current2));
    if (current <= range[0]) continue;
    if (current - last > MAX_CLUSTER_LENGTH) throw new ThrownUErrorCode(U_BUFFER_OVERFLOW_ERROR);
    add([last, current]);
    last = current;
  }
}

export function newLSTMBreakEngine(scriptName: Bytes): Pinned<LSTMBreakEngine> {
  "use cold";
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const root = pinned(openWithType(U_ICUDATA_BRKITR, NOTHING, UResOpenType.LocaleDefaultRoot, lent));
  const x: Bytes = uResourceBundleGetDataStringByKey(pinned(uResourceBundleGetByKeyWithFallback(root, BYTES_LSTM)), scriptName);
  const to = Math.trunc(x.length / 2);
  let x2: Bytes;
  if (to > 0) {
    const to2 = to - 1;
    const units: Bytes = x.subarray(0, to2 * 2);
    x2 = units;
  } else {
    x2 = listed([]);
  }
  const file: Bytes = x2;
  const to2 = Math.trunc(file.length / 2);
  const chars2 = pinned(smallCharsDefault());
  if (
    !allFrom(0, to2, i => {
      const c = load16(file, i * 2);
      const at = c >>> 5;
      return at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (c & 31))) !== 0;
    })
  ) {
    throw new ThrownUErrorCode(U_INVARIANT_CONVERSION_ERROR);
  }
  if (smallCharsDeref(chars2).length + to2 >= 0x7fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  const x4 = smallCharsReserveAppend(chars2, to2);
  for (let i = 0; i < to2; i++) {
    const item = load16(file, i * 2) & 255;
    smallCharsAdd(chars2, item);
  }
  const all = smallCharsDeref(chars2);
  const to3 = lastIndexOfChar(smallCharsDeref(chars2), ch(".")) ?? 0;
  let x3: Bytes;
  if (to3 <= all.length) {
    const value: Bytes = cut(all, 0, to3);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  let count = 0;
  for (const item of x3) {
    if (item === 0) break;
    count++;
  }
  let x5: Bytes;
  if (count <= x3.length) {
    const value: Bytes = cut(x3, 0, count);
    x5 = value;
  } else {
    x5 = NOTHING;
  }
  const x6 = entryOpenDirect(U_ICUDATA_BRKITR, x5);
  const model = pinned(uResourceBundleRoot(x6, x6));
  const embeddingSize = resourceValueGetInt(pinned(uResourceBundleGetByKey(model, BYTES_EMBEDDINGS)).resource);
  const hunits = resourceValueGetInt(pinned(uResourceBundleGetByKey(model, BYTES_HUNITS)).resource);
  const x7: Bytes = uResourceBundleGetDataStringByKey(model, BYTES_TYPE);
  const to4 = Math.trunc(x7.length / 2);
  let x8: Bytes;
  if (to4 > 0) {
    const to5 = to4 - 1;
    const units: Bytes = x7.subarray(0, to5 * 2);
    x8 = units;
  } else {
    x8 = listed([]);
  }
  const to5 = Math.trunc(x8.length / 2);
  let count2 = 0;
  for (let i = 0; i < to5; i++) {
    const item = load16(x8, i * 2);
    if (item === 0) break;
    count2++;
  }
  const embeddingType: Bytes = bytesViewSlice_U162RangeUsize(x8.subarray(0, to5 * 2), [0, count2]);
  const x9: Bytes = uResourceBundleGetDataStringByKey(model, BYTES_MODEL);
  const to6 = Math.trunc(x9.length / 2);
  let x10: Bytes;
  if (to6 > 0) {
    const to7 = to6 - 1;
    const units: Bytes = x9.subarray(0, to7 * 2);
    x10 = units;
  } else {
    x10 = listed([]);
  }
  const x11: Bytes = resourceValuePayload(pinned(uResourceBundleGetByKey(model, BYTES_DATA)).resource, URES_INT_VECTOR, 4);
  const length = x11.length;
  const count3 = Math.trunc(length / 4);
  let data: Bytes = x11.subarray(0, count3 * 4);
  const strings = pinned(uResourceBundleGetByKeyWithFallback(model, BYTES_DICT));
  const strings2 = resourceValueGetArray(strings.resource);
  const dict: Gc<Ref<HashMapU8sUsize>> = new Ref<HashMapU8sUsize>(hashMapDefault_U8sUsizeBuildHasherDefaultOneShotHasher());
  const origin = strings2.origin;
  const items = strings2.items;
  const length2 = items.second;
  for (let index = 0; index < length2; index++) {
    const value = new ResourceValue(origin.entry, origin.validLocaleEntry, resourceDataItemAt(origin.entry.data, items, index));
    const x12: Bytes | null = resGetDataString(value.entry.data, value.res);
    if (x12 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
    const to7 = Math.trunc(x12.length / 2);
    let x13: Bytes;
    if (to7 > 0) {
      const to8 = to7 - 1;
      const units: Bytes = x12.subarray(0, to8 * 2);
      x13 = units;
    } else {
      x13 = listed([]);
    }
    const to8 = Math.trunc(x13.length / 2);
    let count4 = 0;
    for (let i = 0; i < to8; i++) {
      const item = load16(x13, i * 2);
      if (item === 0) break;
      count4++;
    }
    const token: Bytes = bytesViewSlice_U162RangeUsize(x13.subarray(0, to8 * 2), [0, count4]);
    const to9 = Math.trunc(token.length / 2) * 2;
    let state: u32 = 0;
    state = Math.imul((state ^ to9) >>> 0, 0x1000193) >>> 0;
    const lent2 = new Ref<u32>(state);
    oneShotHasherWrite(lent2, cut(token, 0, to9));
    state = lent2.value;
    const hash: u64 = u64(state);
    const at: usize | null = placesFind_Fn(dict.value.places, hash, (i: usize): boolean =>
      isSame(dict.value.keys.room[i], cut(token, 0, to9)),
    );
    const x15: MapEntryU8sUsize =
      at !== null
        ? { kind: MapEntryU8sUsizeKind.Occupied, value: new MapOccupiedEntryU8sUsize(dict, at) }
        : { kind: MapEntryU8sUsizeKind.Vacant, value: new MapVacantEntryU8sUsize(dict, hash, cut(token, 0, to9)) };
    let x14: usize | null;
    if (x15.kind === MapEntryU8sUsizeKind.Occupied) {
      const it = x15.value;
      const to10 = it.map;
      const at6 = it.at;
      const old = to10.value.values.room[at6];
      to10.value.values.room[at6] = index as usize;
      x14 = old;
    } else {
      const it = x15.value;
      const to10 = it.map;
      const hash2: u64 = it.hash;
      to10.value.keys.push(it.key);
      to10.value.values.push(index);
      placesAdd(to10.value.places, hash2);
      x14 = null;
    }
  }
  const to7 = Math.trunc(embeddingType.length / 2);
  const all2 = "graphclust";
  const embedsClusters = to7 === 10 && allFrom(0, to7, i => load16(embeddingType, i * 2) === all2.charCodeAt(i));
  const x13 = strings2.items;
  const length3 = x13.second;
  const rows = length3 + 1;
  const e: i64 = i64(embeddingSize);
  const h: i64 = i64(hunits);
  let holds: boolean = !embedsClusters;
  if (holds) {
    const to8 = Math.trunc(embeddingType.length / 2);
    const all3 = "codepoints";
    holds = !(to8 === 10 && allFrom(0, to8, i => load16(embeddingType, i * 2) === all3.charCodeAt(i)));
  }
  if (
    holds ||
    e < 0n ||
    h < 0n ||
    i64(Math.trunc(data.length / 4)) <
      wrapI64(wrapI64(wrapI64(i64(rows) * e) + wrapI64(wrapI64(8n * h) * wrapI64(wrapI64(e + h) + 2n))) + 4n)
  )
    throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  const embeddingSize2 = usizeOfInt(embeddingSize);
  const hunits2 = usizeOfInt(hunits);
  const matrix = (d1: usize, d2: usize): Matrix => {
    const matrix = new Matrix(bytesViewSlice_I324RangeUsize(data, [0, d1 * d2]), d2);
    data = bytesViewSlice_I324RangeFromUsize(data, [d1 * d2, d1 * d2]);
    return matrix;
  };
  const embedding = matrix(rows, embeddingSize2);
  const weights = (): Pinned<Weights> =>
    pinned(new Weights(matrix(embeddingSize2, 4 * hunits2), matrix(hunits2, 4 * hunits2), matrix(1, 4 * hunits2)));
  const forward = weights();
  const backward = weights();
  const outputW = matrix(2 * hunits2, 4);
  const outputB = matrix(1, 4);
  return pinned(new LSTMBreakEngine(dict.value, embedsClusters, hunits2, embedding, forward.moved(), backward.moved(), outputW, outputB));
}

/** Returns the last index of `token` in the data, or the number of distinct tokens if `token` is unknown. */
export function lstmBreakEngineStringToIndex(lstmBreakEngine: Pinned<LSTMBreakEngine>, token: Lasting<u16[]>): usize {
  const bytes: Bytes = zeros(20);
  const count = Math.min(10, token.length);
  for (let i = 0; i < count; i++) {
    const bytes2 = cut(bytes, i * 2, i * 2 + 2);
    const unit = token[i];
    put2(bytes2, 0, listed([(unit >>> 0) & 255, (unit >>> 8) & 255]));
  }
  let x: Bytes;
  if (token.length <= 10) {
    const value: Bytes = bytes.subarray(0, token.length * 2);
    x = value;
  } else {
    x = listed([]);
  }
  const x2: Bytes = x;
  const to = Math.trunc(x2.length / 2) * 2;
  let state: u32 = 0;
  state = Math.imul((state ^ to) >>> 0, 0x1000193) >>> 0;
  const lent = new Ref<u32>(state);
  oneShotHasherWrite(lent, cut(x2, 0, to));
  state = lent.value;
  const x3: usize | null = placesFind_Fn(lstmBreakEngine.dict.places, u64(state), (i: usize): boolean =>
    isSame(cut(x2, 0, to), lstmBreakEngine.dict.keys.room[i]),
  );
  return x3 !== null ? lstmBreakEngine.dict.values.room[x3] : lstmBreakEngine.dict.keys.length;
}

/** Appends the boundaries inside `range`, which has BMP characters only. ICU4C: lstmbe.cpp, LSTMBreakEngine::divideUpDictionaryRange */
export function lstmBreakEngineDivideUp(
  lstmBreakEngine: Pinned<LSTMBreakEngine>,
  text: Lasting<u16[]>,
  range: [usize, usize],
  foundBreaks: Pinned<Vec<i32>>,
  findsClusters: boolean,
): void {
  "use noinline";
  if (Math.max(range[1] - range[0], 0) > 0x1fffffff) throw new ThrownUErrorCode(U_ILLEGAL_ARGUMENT_ERROR);
  if (Math.max(range[1] - range[0], 0) <= MIN_WORD_SPAN || (lstmBreakEngine.embedsClusters && findsClusters)) return;
  const tokens = pinned(new Vec<[i32, usize]>());
  const add = (token: [usize, usize]): void => {
    const x3 = token[0] | 0;
    const from = token[0];
    const to = token[1];
    let x: Lasting<u16[]>;
    if (from <= to && to <= text.length) {
      const value: Lasting<u16[]> = subarray(text, from, to);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    tokens.push([x3, lstmBreakEngineStringToIndex(lstmBreakEngine, x2)]);
  };
  if (lstmBreakEngine.embedsClusters as boolean) {
    graphemeClusters(text, range, add);
  } else {
    const from = range[0];
    const end = range[1];
    for (let item = from; item < end; item++) {
      add([item, item + 1]);
    }
  }
  const hunits = lstmBreakEngine.hunits;
  const all = pinned(new Vec<f32>());
  all.resize(saturatingMulUsize(tokens.length + 6, hunits), Math.fround(0));
  const at = 4 * hunits;
  const x: [Lasting<f32[]>, Lasting<f32[]>] = at <= all.length ? [subarray(all.room, 0, at), subarray(all.room, at, all.length)] : [[], []];
  const ifco: Lasting<f32[]> = x[0];
  const rest: Lasting<f32[]> = x[1];
  const x2: [Lasting<f32[]>, Lasting<f32[]>] = hunits <= rest.length ? [subarray(rest, 0, hunits), subarray(rest, hunits)] : [[], []];
  const c: Lasting<f32[]> = x2[0];
  const rest2: Lasting<f32[]> = x2[1];
  const x3: [Lasting<f32[]>, Lasting<f32[]>] = hunits <= rest2.length ? [subarray(rest2, 0, hunits), subarray(rest2, hunits)] : [[], []];
  const h: Lasting<f32[]> = x3[0];
  const hBackward: Lasting<f32[]> = x3[1];
  const all2: Lasting<[i32, usize][]> = tokens.all();
  for (let i = all2.length - 1; i >= 0; i--) {
    const x4 = all2[i];
    const index = x4[1];
    const rows: Bytes = bytesViewSlice_I324RangeUsize(lstmBreakEngine.embedding.data, [
      index * lstmBreakEngine.embedding.d2,
      (index + 1) * lstmBreakEngine.embedding.d2,
    ]);
    const to = Math.trunc(rows.length / 4);
    const all3: Pinned<Vec<f32>> = pinned(new Vec<f32>());
    all3.reserve(0 + to);
    for (let i2 = 0; i2 < to; i2++) {
      all3.push(floatOf32((load32(rows, i2 * 4) | 0) >>> 0));
    }
    lstmbeCompute_MapMapIterU8s4FnFn(lstmBreakEngine.backward, all3.all(), h, c, ifco);
    fnsCopyAt_F32(hBackward, i * hunits, h);
  }
  h.fill(Math.fround(0));
  c.fill(Math.fround(0));
  const all3: Lasting<[i32, usize][]> = tokens.all();
  for (let i = 0; i < all3.length; i++) {
    const x4 = all3[i];
    const offset = x4[0];
    const index = x4[1];
    const rows: Bytes = bytesViewSlice_I324RangeUsize(lstmBreakEngine.embedding.data, [
      index * lstmBreakEngine.embedding.d2,
      (index + 1) * lstmBreakEngine.embedding.d2,
    ]);
    const to = Math.trunc(rows.length / 4);
    const all4: Pinned<Vec<f32>> = pinned(new Vec<f32>());
    all4.reserve(0 + to);
    for (let i2 = 0; i2 < to; i2++) {
      all4.push(floatOf32((load32(rows, i2 * 4) | 0) >>> 0));
    }
    lstmbeCompute_MapMapIterU8s4FnFn(lstmBreakEngine.forward, all4.all(), h, c, ifco);
    const x5: f32 = Math.fround(0);
    const logp: Lasting<f32[]> = [x5, x5, x5, x5];
    const rows2: Bytes = bytesViewSlice_I324RangeUsize(lstmBreakEngine.outputB.data, [
      0 * lstmBreakEngine.outputB.d2,
      (0 + 1) * lstmBreakEngine.outputB.d2,
    ]);
    const to2 = Math.trunc(rows2.length / 4);
    const count = Math.min(4, to2);
    for (let i2 = 0; i2 < count; i2++) {
      const value: f32 = floatOf32((load32(rows2, i2 * 4) | 0) >>> 0);
      logp[i2] = value as f32;
    }
    const from = i * hunits;
    const to3 = (i + 1) * hunits;
    let x6: Lasting<f32[]>;
    if (from <= to3 && to3 <= hBackward.length) {
      const value: Lasting<f32[]> = subarray(hBackward, from, to3);
      x6 = value;
    } else {
      x6 = [];
    }
    let count2 = 0;
    {
      for (const j of h) {
        const i2 = count2++;
        const rows3: Bytes = bytesViewSlice_I324RangeUsize(lstmBreakEngine.outputW.data, [
          i2 * lstmBreakEngine.outputW.d2,
          (i2 + 1) * lstmBreakEngine.outputW.d2,
        ]);
        const to4 = Math.trunc(rows3.length / 4);
        const count3 = Math.min(4, to4);
        for (let i3 = 0; i3 < count3; i3++) {
          const bJi: f32 = floatOf32((load32(rows3, i3 * 4) | 0) >>> 0);
          logp[i3] = Math.fround(+logp[i3] + +Math.fround(+j * +bJi));
        }
      }
      for (const j of x6) {
        const i2 = count2++;
        const rows3: Bytes = bytesViewSlice_I324RangeUsize(lstmBreakEngine.outputW.data, [
          i2 * lstmBreakEngine.outputW.d2,
          (i2 + 1) * lstmBreakEngine.outputW.d2,
        ]);
        const to4 = Math.trunc(rows3.length / 4);
        const count3 = Math.min(4, to4);
        for (let i3 = 0; i3 < count3; i3++) {
          const bJi: f32 = floatOf32((load32(rows3, i3 * 4) | 0) >>> 0);
          logp[i3] = Math.fround(+logp[i3] + +Math.fround(+j * +bJi));
        }
      }
    }
    const numbers: [f32, f32, f32, f32] = [logp[0], logp[1], logp[2], logp[3]];
    let sum: usize = 0;
    for (let item = 1; item < 4; item++) {
      const max = sum;
      const all5: Lasting<f32[]> = [numbers[0], numbers[1], numbers[2], numbers[3]];
      let x9: f32;
      if (item < 4) {
        const value = all5[item];
        x9 = value;
      } else {
        x9 = 0;
      }
      const all6: Lasting<f32[]> = [numbers[0], numbers[1], numbers[2], numbers[3]];
      let x10: f32;
      if (max < 4) {
        const value = all6[max];
        x10 = value;
      } else {
        x10 = 0;
      }
      sum = x9 > x10 ? item : max;
    }
    if ((sum === BEGIN || sum === SINGLE) && i !== 0) foundBreaks.push(offset);
  }
}
