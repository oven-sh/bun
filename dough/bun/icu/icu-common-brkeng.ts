// Made by tools/from-rust/bun.sh.
import { ch, load16, subarray } from "dough";
import { Ref, unreachable } from "../rust/core.ts";
import { allFrom } from "../rust/lists.ts";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { lastIndexOfChar, listed } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import {
  USCRIPT_HAN,
  USCRIPT_HANGUL,
  USCRIPT_HIRAGANA,
  USCRIPT_KATAKANA,
  USCRIPT_KHMER,
  USCRIPT_LAO,
  USCRIPT_MYANMAR,
  USCRIPT_THAI,
  U_ILLEGAL_ARGUMENT_ERROR,
  U_INVALID_FORMAT_ERROR,
  U_INVARIANT_CONVERSION_ERROR,
} from "./constants-3.ts";
import { CjkBreakEngine, CodePoints } from "./records-2.ts";
import { EngineKind } from "./records-3.ts";
import type { DictionaryMatcher, Engine } from "./records-3.ts";
import { LSTMBreakEngine, LanguageBreakEngines } from "./records-4.ts";
import { Opened } from "./records-7.ts";
import { UResOpenType } from "./records-10.ts";
import { ThrownUErrorCode, WordBreakEngine, WordScript } from "./records-11.ts";
import { BYTES_DICTIONARIES, BYTES_HANG, BYTES_HANI, BYTES_HIRA, BYTES_KANA, BYTES_KHMR } from "./literals.ts";
import { BYTES_LAOO, BYTES_MYMR, BYTES_THAI } from "./literals-2.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { U_ICUDATA_BRKITR } from "./tables-3.ts";
import { ENGINES, THAI } from "./tables-5.ts";
import { BURMESE, KHMER, LAO } from "./tables-6.ts";
import { codePointsNext, getSupplementary } from "./icu-common-utf16.ts";
import { smallCharsAdd, smallCharsDefault, smallCharsDeref, smallCharsReserveAppend } from "./icu-common-charstr.ts";
import {
  cjkBreakEngineDivideUp,
  cjkBreakEngineForChineseJapanese,
  newCjkBreakEngine,
  wordBreakEngineDivideUp,
  wordScriptHandles,
} from "./icu-common-dictbe.ts";
import { onceBoxInitialize_EngineFn } from "./icu-common-umutex.ts";
import { newDictionaryMatcher } from "./icu-common-dictionarydata.ts";
import { udataOpen } from "./icu-common-udata.ts";
import { openWithType } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKeyWithFallback } from "./icu-common-uresbund-3.ts";
import { uResourceBundleGetStringByKeyWithFallback } from "./icu-common-uresbund-4.ts";
import { lstmBreakEngineDivideUp, newLSTMBreakEngine } from "./icu-common-lstmbe.ts";
import { uscriptGetScript } from "./icu-common-uchar.ts";

export function loadDictionary(scriptName: Bytes): DictionaryMatcher {
  const lent: Gc<Ref<Opened>> = new Ref<Opened>(Opened.Requested);
  const root = pinned(openWithType(U_ICUDATA_BRKITR, NOTHING, UResOpenType.LocaleDefaultRoot, lent));
  const table = pinned(uResourceBundleGetByKeyWithFallback(root, BYTES_DICTIONARIES));
  const x: Bytes = uResourceBundleGetStringByKeyWithFallback(table, scriptName);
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
  const at = lastIndexOfChar(smallCharsDeref(chars2), ch(".")) ?? smallCharsDeref(chars2).length;
  const x3: [Bytes, Bytes] = at <= all.length ? [cut(all, 0, at), cut(all, at)] : [NOTHING, NOTHING];
  const name: Bytes = x3[0];
  const type_: Bytes = x3[1];
  const x5: Bytes = 1 <= type_.length ? cut(type_, 1) : NOTHING;
  const all2 = 1 <= type_.length ? cut(type_, 1) : NOTHING;
  let count = 0;
  for (const item of all2) {
    if (item === 0) break;
    count++;
  }
  let x6: Bytes;
  if (count <= x5.length) {
    const value: Bytes = cut(x5, 0, count);
    x6 = value;
  } else {
    x6 = NOTHING;
  }
  let count2 = 0;
  for (const item of name) {
    if (item === 0) break;
    count2++;
  }
  let x7: Bytes;
  if (count2 <= name.length) {
    const value: Bytes = cut(name, 0, count2);
    x7 = value;
  } else {
    x7 = NOTHING;
  }
  const item = udataOpen(U_ICUDATA_BRKITR, x6, x7);
  const x8: DictionaryMatcher | null = newDictionaryMatcher(item.memory);
  if (x8 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return x8;
}

export function engineFor(script: i32): Engine | null {
  let x: [One<Gc<Ref<Engine>> | null>, Bytes, WordScript | null];
  matched: {
    switch (script) {
      case USCRIPT_THAI: {
        x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 0), BYTES_THAI, THAI];
        break matched;
      }
      case USCRIPT_LAO: {
        x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 1), BYTES_LAOO, LAO];
        break matched;
      }
      case USCRIPT_MYANMAR: {
        x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 2), BYTES_MYMR, BURMESE];
        break matched;
      }
      case USCRIPT_KHMER: {
        x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 3), BYTES_KHMR, KHMER];
        break matched;
      }
      case USCRIPT_HIRAGANA: {
        x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 4), BYTES_HIRA, null];
        break matched;
      }
      case USCRIPT_KATAKANA: {
        x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 4), BYTES_KANA, null];
        break matched;
      }
      case USCRIPT_HAN: {
        x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 4), BYTES_HANI, null];
        break matched;
      }
      case USCRIPT_HANGUL: {
        let result: boolean | ThrownUErrorCode;
        try {
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result = e;
        }
        const result2: boolean | ThrownUErrorCode = result;
        const x2: boolean | ThrownUErrorCode = result2;
        const y = true as boolean | ThrownUErrorCode;
        if (
          x2 instanceof ThrownUErrorCode
            ? y instanceof ThrownUErrorCode && x2.error === y.error
            : !(y instanceof ThrownUErrorCode) && x2 === y
        ) {
          x = [oneOf<Gc<Ref<Engine>> | null>(ENGINES, 5), BYTES_HANG, null];
          break matched;
        }
        break;
      }
    }
    return null;
  }
  const slot: One<Gc<Ref<Engine>> | null> = x[0];
  const name: Bytes = x[1];
  const wordScript: WordScript | null = x[2];
  const load = (): Engine => {
    if (wordScript === null) {
      const dictionary: DictionaryMatcher = loadDictionary(name);
      if (script === USCRIPT_HANGUL) {
        const x2 = newCjkBreakEngine(dictionary);
        return { kind: EngineKind.Korean, value: x2 };
      }
      const x2 = cjkBreakEngineForChineseJapanese(dictionary);
      return { kind: EngineKind.ChineseJapanese, value: x2 };
    }
    if (script === USCRIPT_THAI || script === USCRIPT_MYANMAR) {
      let result: Pinned<LSTMBreakEngine> | ThrownUErrorCode;
      try {
        result = newLSTMBreakEngine(name);
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      const result2: Pinned<LSTMBreakEngine> | ThrownUErrorCode = result;
      if (!(result2 instanceof ThrownUErrorCode)) {
        const engine = result2 as Pinned<LSTMBreakEngine>;
        return { kind: EngineKind.Lstm, first: wordScript, second: engine };
      }
    }
    return { kind: EngineKind.Words, value: pinned(new WordBreakEngine(wordScript, loadDictionary(name))) };
  };
  let result: Engine | null;
  try {
    const x2: Gc<Ref<Engine>> | null = slot[0];
    result = x2 !== null ? x2.value : onceBoxInitialize_EngineFn(slot, load);
  } catch (e) {
    if (!(e instanceof ThrownUErrorCode)) throw e;
    result = null;
  }
  const result2: Engine | null = result;
  return result2;
}

export function languageBreakEnginesDefault(): LanguageBreakEngines {
  "use inline";
  return new LanguageBreakEngines(null, false);
}

export function languageBreakEnginesGet(languageBreakEngines: Pinned<LanguageBreakEngines>, c: u32, script: i32): Engine | null {
  let engine: Engine | null;
  if (c === 12540 || c === 65392 || c === 65438 || c === 65439) {
    engine = engineFor(USCRIPT_KATAKANA);
  } else {
    if (languageBreakEngines.unhandled === script) return null;
    engine = engineFor(script);
  }
  if (engine !== null && engine.kind === EngineKind.ChineseJapanese) {
    const isHandled = (it: Ref<i32>): boolean => {
      if ((it.value as i32) === USCRIPT_HAN || (it.value as i32) === USCRIPT_HIRAGANA || (it.value as i32) === USCRIPT_KATAKANA)
        return true;
      return false;
    };
    const x: i32 | null = languageBreakEngines.unhandled;
    let x2: boolean;
    if (x !== null) {
      const lent = new Ref<i32>(x);
      const result = isHandled(lent);
      languageBreakEngines.unhandled = lent.value;
      x2 = result;
    } else {
      x2 = false;
    }
    let x3: i32 | null;
    if (x2) {
      const old = languageBreakEngines.unhandled;
      languageBreakEngines.unhandled = null as i32 | null;
      x3 = old;
    } else {
      x3 = null;
    }
  } else if (engine === null) {
    languageBreakEngines.unhandled = script;
  }
  return engine;
}

/** Appends the boundaries inside the run that one engine handles at the start of `range`. Returns the end of the run. */
export function languageBreakEnginesFindBreaks(
  languageBreakEngines: Pinned<LanguageBreakEngines>,
  text: Lasting<u16[]>,
  range: [usize, usize],
  foundBreaks: Pinned<Vec<i32>>,
): usize {
  const start = range[0];
  let afterFirst: usize = range[0];
  const at = afterFirst;
  let c: u32 = at < text.length ? text[at] : 0;
  afterFirst++;
  if ((c & 0xfffffc00) >>> 0 === 55296) {
    const at6 = afterFirst;
    if (at6 < text.length) {
      const c2 = text[at6];
      if ((c2 & 0xfffffc00) >>> 0 === 56320) {
        afterFirst++;
        c = getSupplementary(c, c2);
      }
    }
  }
  const first = c;
  const runEnd = (handles: (a: u32) => boolean): usize => {
    const to = range[1];
    let x: Lasting<u16[]>;
    if (afterFirst <= to && to <= text.length) {
      const value: Lasting<u16[]> = subarray(text, afterFirst, to);
      x = value;
    } else {
      x = [];
    }
    const x2: Lasting<u16[]> = x;
    let iterator: CodePoints = new CodePoints(x2);
    const x3 = afterFirst;
    let sum: usize = 0;
    for (;;) {
      const lent = new Ref<CodePoints>(iterator);
      const result = codePointsNext(lent);
      iterator = lent.value;
      if (result === null) break;
      if (!handles(result)) break;
      sum = sum + (result <= 0xffff ? 1 : 2);
    }
    return x3 + sum;
  };
  const script = uscriptGetScript(first);
  const engine: Engine | null = languageBreakEnginesGet(languageBreakEngines, first, script);
  if (engine === null) return runEnd((c2: u32): boolean => uscriptGetScript(c2) === script);
  const x = engine as Engine;
  let end: usize | null;
  matched: {
    let script2: WordScript;
    arm: {
      switch (x.kind) {
        case EngineKind.Words: {
          const script3 = x.value.script;
          script2 = script3;
          break arm;
        }
        case EngineKind.Lstm: {
          const script3 = x.first;
          script2 = script3;
          break arm;
        }
        case EngineKind.ChineseJapanese: {
          end = runEnd((a: u32): boolean => {
            const x3 = uscriptGetScript(a);
            return (
              x3 === USCRIPT_HAN ||
              x3 === USCRIPT_HIRAGANA ||
              x3 === USCRIPT_KATAKANA ||
              a === 12540 ||
              a === 65392 ||
              a === 65438 ||
              a === 65439
            );
          });
          break matched;
        }
        case EngineKind.Korean: {
          end =
            first >= 44032 && first <= 55203
              ? runEnd((a: u32): boolean => {
                  return a >= 44032 && a <= 55203;
                })
              : null;
          break matched;
        }
      }
      unreachable();
    }
    const script22: WordScript = script2;
    const handles = (c2: u32): boolean => wordScriptHandles(script22, c2);
    end = handles(first) ? runEnd(handles) : null;
  }
  if (end === null) return afterFirst;
  const end2 = end as usize;
  const x2 = engine as Engine;
  matched2: {
    let engine2: CjkBreakEngine;
    arm: {
      switch (x2.kind) {
        case EngineKind.Words: {
          const engine3 = x2.value;
          wordBreakEngineDivideUp(engine3, text, start | 0, end2 | 0, foundBreaks);
          break matched2;
        }
        case EngineKind.ChineseJapanese: {
          const engine3 = x2.value;
          engine2 = engine3;
          break arm;
        }
        case EngineKind.Korean: {
          const engine3 = x2.value;
          engine2 = engine3;
          break arm;
        }
        case EngineKind.Lstm: {
          const engine3 = x2.second;
          lstmBreakEngineDivideUp(engine3, text, [start, end2], foundBreaks, languageBreakEngines.findsClusters);
          break matched2;
        }
      }
      unreachable();
    }
    let x3: Lasting<u16[]>;
    if (start <= end2 && end2 <= text.length) {
      const value: Lasting<u16[]> = subarray(text, start, end2);
      x3 = value;
    } else {
      x3 = [];
    }
    cjkBreakEngineDivideUp(engine2, x3, start | 0, foundBreaks);
  }
  return end2;
}
