// Made by tools/from-rust/bun.sh.
import { subarray } from "dough";
import { Ref } from "../rust/core.ts";
import { NOTHING, cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { pinned, vecOf } from "../rust/vec.ts";
import { END_OF_SUBTAG } from "./constants.ts";
import { SKIP_SCRIPT } from "./constants-2.ts";
import { LikelySubtags, Lsr } from "./records-5.ts";
import { StringTrieU8s, UStringTrieResult } from "./records-10.ts";
import { equalsMaximizedLsr } from "./members.ts";
import { maximizedLsrIntoLsr, maximizedLsrIsEmpty, newMaximizedLsr } from "./icu-common-loclikelysubtags.ts";
import { likelySubtagsMaximize } from "./icu-common-loclikelysubtags-2.ts";
import { stringTrieLinearMatchNext_U8s, stringTrieNextImpl_U8s, trieUnitsValueAt_U8s } from "./icu-common-ustringtrie.ts";

/** Returns the index into `lsrnum`, or `None` if the trie lacks the language. Clears a macroregion that has an entry. */
export function likelySubtagsFindIndex(
  likelySubtags: Pinned<LikelySubtags>,
  language: Bytes,
  script: Bytes,
  region: Ref<Bytes>,
): i32 | null {
  "use inline";
  let iter: StringTrieU8s = likelySubtags.trie;
  let x2: UStringTrieResult;
  if (language.length === 0) {
    const remaining = iter.remaining;
    let x3: UStringTrieResult;
    if (remaining === null) {
      x3 = UStringTrieResult.NoMatch;
    } else if (remaining !== null && remaining === 0) {
      const lent = new Ref<StringTrieU8s>(iter);
      const result = stringTrieNextImpl_U8s(lent, 42);
      iter = lent.value;
      x3 = result;
    } else {
      const lent = new Ref<StringTrieU8s>(iter);
      const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, 42);
      iter = lent.value;
      x3 = result;
    }
    x2 = x3;
  } else {
    done2: {
      if (language.length >= 1) {
        const last = language[language.length - 1];
        const start: Bytes = cut(language, 0, language.length - 1);
        let found: boolean = true;
        for (const item of start) {
          const remaining = iter.remaining;
          let x3: UStringTrieResult;
          if (remaining === null) {
            x3 = UStringTrieResult.NoMatch;
          } else if (remaining !== null && remaining === 0) {
            const lent = new Ref<StringTrieU8s>(iter);
            const result = stringTrieNextImpl_U8s(lent, item);
            iter = lent.value;
            x3 = result;
          } else {
            const lent = new Ref<StringTrieU8s>(iter);
            const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, item);
            iter = lent.value;
            x3 = result;
          }
          if (!((x3 & 1) !== 0)) {
            found = false;
            break;
          }
        }
        if (found) {
          const unit = last | END_OF_SUBTAG;
          const remaining = iter.remaining;
          let x3: UStringTrieResult;
          if (remaining === null) {
            x3 = UStringTrieResult.NoMatch;
          } else if (remaining !== null && remaining === 0) {
            const lent = new Ref<StringTrieU8s>(iter);
            const result = stringTrieNextImpl_U8s(lent, unit);
            iter = lent.value;
            x3 = result;
          } else {
            const lent = new Ref<StringTrieU8s>(iter);
            const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, unit);
            iter = lent.value;
            x3 = result;
          }
          x2 = x3;
          break done2;
        }
      }
      x2 = UStringTrieResult.NoMatch;
    }
  }
  const x3 = x2 as UStringTrieResult;
  let x: i32;
  switch (x3) {
    case UStringTrieResult.NoMatch: {
      x = -1;
      break;
    }
    case UStringTrieResult.NoValue: {
      x = 0;
      break;
    }
    case UStringTrieResult.IntermediateValue: {
      x = SKIP_SCRIPT;
      break;
    }
    default: {
      x = trieUnitsValueAt_U8s(iter.units, iter.pos);
      break;
    }
  }
  let value: i32 = x;
  if (value < 0) return null;
  if (value === 0) {
    const afterLanguage = iter;
    let x5: UStringTrieResult;
    if (script.length === 0) {
      const remaining = iter.remaining;
      let x6: UStringTrieResult;
      if (remaining === null) {
        x6 = UStringTrieResult.NoMatch;
      } else if (remaining !== null && remaining === 0) {
        const lent = new Ref<StringTrieU8s>(iter);
        const result = stringTrieNextImpl_U8s(lent, 42);
        iter = lent.value;
        x6 = result;
      } else {
        const lent = new Ref<StringTrieU8s>(iter);
        const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, 42);
        iter = lent.value;
        x6 = result;
      }
      x5 = x6;
    } else {
      done3: {
        if (script.length >= 1) {
          const last = script[script.length - 1];
          const start: Bytes = cut(script, 0, script.length - 1);
          let found: boolean = true;
          for (const item of start) {
            const remaining = iter.remaining;
            let x6: UStringTrieResult;
            if (remaining === null) {
              x6 = UStringTrieResult.NoMatch;
            } else if (remaining !== null && remaining === 0) {
              const lent = new Ref<StringTrieU8s>(iter);
              const result = stringTrieNextImpl_U8s(lent, item);
              iter = lent.value;
              x6 = result;
            } else {
              const lent = new Ref<StringTrieU8s>(iter);
              const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, item);
              iter = lent.value;
              x6 = result;
            }
            if (!((x6 & 1) !== 0)) {
              found = false;
              break;
            }
          }
          if (found) {
            const unit = last | END_OF_SUBTAG;
            const remaining = iter.remaining;
            let x6: UStringTrieResult;
            if (remaining === null) {
              x6 = UStringTrieResult.NoMatch;
            } else if (remaining !== null && remaining === 0) {
              const lent = new Ref<StringTrieU8s>(iter);
              const result = stringTrieNextImpl_U8s(lent, unit);
              iter = lent.value;
              x6 = result;
            } else {
              const lent = new Ref<StringTrieU8s>(iter);
              const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, unit);
              iter = lent.value;
              x6 = result;
            }
            x5 = x6;
            break done3;
          }
        }
        x5 = UStringTrieResult.NoMatch;
      }
    }
    const x6 = x5 as UStringTrieResult;
    let x4: i32;
    switch (x6) {
      case UStringTrieResult.NoMatch: {
        x4 = -1;
        break;
      }
      case UStringTrieResult.NoValue: {
        x4 = 0;
        break;
      }
      case UStringTrieResult.IntermediateValue: {
        x4 = SKIP_SCRIPT;
        break;
      }
      default: {
        x4 = trieUnitsValueAt_U8s(iter.units, iter.pos);
        break;
      }
    }
    value = x4 as i32;
    if (value < 0) {
      iter = afterLanguage;
      let x8: UStringTrieResult;
      if (0 === 0) {
        const remaining = iter.remaining;
        let x9: UStringTrieResult;
        if (remaining === null) {
          x9 = UStringTrieResult.NoMatch;
        } else if (remaining !== null && remaining === 0) {
          const lent = new Ref<StringTrieU8s>(iter);
          const result = stringTrieNextImpl_U8s(lent, 42);
          iter = lent.value;
          x9 = result;
        } else {
          const lent = new Ref<StringTrieU8s>(iter);
          const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, 42);
          iter = lent.value;
          x9 = result;
        }
        x8 = x9;
      } else {
        done4: {
          if (0 >= 1) {
            const last = "".charCodeAt(-1);
            const start: Bytes = cut(NOTHING, 0, -1);
            let found: boolean = true;
            for (const item of start) {
              const remaining = iter.remaining;
              let x9: UStringTrieResult;
              if (remaining === null) {
                x9 = UStringTrieResult.NoMatch;
              } else if (remaining !== null && remaining === 0) {
                const lent = new Ref<StringTrieU8s>(iter);
                const result = stringTrieNextImpl_U8s(lent, item);
                iter = lent.value;
                x9 = result;
              } else {
                const lent = new Ref<StringTrieU8s>(iter);
                const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, item);
                iter = lent.value;
                x9 = result;
              }
              if (!((x9 & 1) !== 0)) {
                found = false;
                break;
              }
            }
            if (found) {
              const unit = last | END_OF_SUBTAG;
              const remaining = iter.remaining;
              let x9: UStringTrieResult;
              if (remaining === null) {
                x9 = UStringTrieResult.NoMatch;
              } else if (remaining !== null && remaining === 0) {
                const lent = new Ref<StringTrieU8s>(iter);
                const result = stringTrieNextImpl_U8s(lent, unit);
                iter = lent.value;
                x9 = result;
              } else {
                const lent = new Ref<StringTrieU8s>(iter);
                const result = stringTrieLinearMatchNext_U8s(lent, iter.pos, remaining, unit);
                iter = lent.value;
                x9 = result;
              }
              x8 = x9;
              break done4;
            }
          }
          x8 = UStringTrieResult.NoMatch;
        }
      }
      const x9 = x8 as UStringTrieResult;
      let x7: i32;
      switch (x9) {
        case UStringTrieResult.NoMatch: {
          x7 = -1;
          break;
        }
        case UStringTrieResult.NoValue: {
          x7 = 0;
          break;
        }
        case UStringTrieResult.IntermediateValue: {
          x7 = SKIP_SCRIPT;
          break;
        }
        default: {
          x7 = trieUnitsValueAt_U8s(iter.units, iter.pos);
          break;
        }
      }
      value = x7 as i32;
    }
  } else if (value === SKIP_SCRIPT) {
    value = 0;
  }
  if (value <= 0) {
    let iter2: StringTrieU8s = iter;
    const x6 = region.value;
    let x5: UStringTrieResult;
    if (x6.length === 0) {
      const remaining = iter2.remaining;
      let x7: UStringTrieResult;
      if (remaining === null) {
        x7 = UStringTrieResult.NoMatch;
      } else if (remaining !== null && remaining === 0) {
        const lent = new Ref<StringTrieU8s>(iter2);
        const result = stringTrieNextImpl_U8s(lent, 42);
        iter2 = lent.value;
        x7 = result;
      } else {
        const lent = new Ref<StringTrieU8s>(iter2);
        const result = stringTrieLinearMatchNext_U8s(lent, iter2.pos, remaining, 42);
        iter2 = lent.value;
        x7 = result;
      }
      x5 = x7;
    } else {
      done3: {
        if (x6.length >= 1) {
          const last = x6[x6.length - 1];
          const start: Bytes = cut(x6, 0, x6.length - 1);
          let found: boolean = true;
          for (const item of start) {
            const remaining = iter2.remaining;
            let x7: UStringTrieResult;
            if (remaining === null) {
              x7 = UStringTrieResult.NoMatch;
            } else if (remaining !== null && remaining === 0) {
              const lent = new Ref<StringTrieU8s>(iter2);
              const result = stringTrieNextImpl_U8s(lent, item);
              iter2 = lent.value;
              x7 = result;
            } else {
              const lent = new Ref<StringTrieU8s>(iter2);
              const result = stringTrieLinearMatchNext_U8s(lent, iter2.pos, remaining, item);
              iter2 = lent.value;
              x7 = result;
            }
            if (!((x7 & 1) !== 0)) {
              found = false;
              break;
            }
          }
          if (found) {
            const unit = last | END_OF_SUBTAG;
            const remaining = iter2.remaining;
            let x7: UStringTrieResult;
            if (remaining === null) {
              x7 = UStringTrieResult.NoMatch;
            } else if (remaining !== null && remaining === 0) {
              const lent = new Ref<StringTrieU8s>(iter2);
              const result = stringTrieNextImpl_U8s(lent, unit);
              iter2 = lent.value;
              x7 = result;
            } else {
              const lent = new Ref<StringTrieU8s>(iter2);
              const result = stringTrieLinearMatchNext_U8s(lent, iter2.pos, remaining, unit);
              iter2 = lent.value;
              x7 = result;
            }
            x5 = x7;
            break done3;
          }
        }
        x5 = UStringTrieResult.NoMatch;
      }
    }
    const x7 = x5 as UStringTrieResult;
    let x4: i32;
    switch (x7) {
      case UStringTrieResult.NoMatch: {
        x4 = -1;
        break;
      }
      case UStringTrieResult.NoValue: {
        x4 = 0;
        break;
      }
      case UStringTrieResult.IntermediateValue: {
        x4 = SKIP_SCRIPT;
        break;
      }
      default: {
        x4 = trieUnitsValueAt_U8s(iter2.units, iter2.pos);
        break;
      }
    }
    value = x4 as i32;
    if (value < 0) {
      const fallbacks: [[StringTrieU8s, Bytes], [StringTrieU8s, Bytes], [StringTrieU8s, Bytes]] = [
        [iter, NOTHING],
        [likelySubtags.trieUndZzzz, region.value],
        [likelySubtags.trieUndZzzz, NOTHING],
      ];
      const all: Lasting<[StringTrieU8s, Bytes][]> = [fallbacks[0], fallbacks[1], fallbacks[2]];
      const list = pinned(vecOf<[StringTrieU8s, Bytes]>(all));
      let left: Lasting<[StringTrieU8s, Bytes][]> = list.all();
      let found: i32 | null = null;
      for (;;) {
        const left2: Lasting<[StringTrieU8s, Bytes][]> = left;
        if (!(left2.length > 0)) break;
        left = subarray(left2, 1);
        const item = left2[0];
        let iter3: StringTrieU8s = item[0];
        const x10 = item[1];
        let x9: UStringTrieResult;
        if (x10.length === 0) {
          const remaining = iter3.remaining;
          let x11: UStringTrieResult;
          if (remaining === null) {
            x11 = UStringTrieResult.NoMatch;
          } else if (remaining !== null && remaining === 0) {
            const lent = new Ref<StringTrieU8s>(iter3);
            const result = stringTrieNextImpl_U8s(lent, 42);
            iter3 = lent.value;
            x11 = result;
          } else {
            const lent = new Ref<StringTrieU8s>(iter3);
            const result = stringTrieLinearMatchNext_U8s(lent, iter3.pos, remaining, 42);
            iter3 = lent.value;
            x11 = result;
          }
          x9 = x11;
        } else {
          done4: {
            if (x10.length >= 1) {
              const last = x10[x10.length - 1];
              const start: Bytes = cut(x10, 0, x10.length - 1);
              let found2: boolean = true;
              for (const item2 of start) {
                const remaining = iter3.remaining;
                let x11: UStringTrieResult;
                if (remaining === null) {
                  x11 = UStringTrieResult.NoMatch;
                } else if (remaining !== null && remaining === 0) {
                  const lent = new Ref<StringTrieU8s>(iter3);
                  const result = stringTrieNextImpl_U8s(lent, item2);
                  iter3 = lent.value;
                  x11 = result;
                } else {
                  const lent = new Ref<StringTrieU8s>(iter3);
                  const result = stringTrieLinearMatchNext_U8s(lent, iter3.pos, remaining, item2);
                  iter3 = lent.value;
                  x11 = result;
                }
                if (!((x11 & 1) !== 0)) {
                  found2 = false;
                  break;
                }
              }
              if (found2) {
                const unit = last | END_OF_SUBTAG;
                const remaining = iter3.remaining;
                let x11: UStringTrieResult;
                if (remaining === null) {
                  x11 = UStringTrieResult.NoMatch;
                } else if (remaining !== null && remaining === 0) {
                  const lent = new Ref<StringTrieU8s>(iter3);
                  const result = stringTrieNextImpl_U8s(lent, unit);
                  iter3 = lent.value;
                  x11 = result;
                } else {
                  const lent = new Ref<StringTrieU8s>(iter3);
                  const result = stringTrieLinearMatchNext_U8s(lent, iter3.pos, remaining, unit);
                  iter3 = lent.value;
                  x11 = result;
                }
                x9 = x11;
                break done4;
              }
            }
            x9 = UStringTrieResult.NoMatch;
          }
        }
        const x11 = x9 as UStringTrieResult;
        let x8: i32;
        switch (x11) {
          case UStringTrieResult.NoMatch: {
            x8 = -1;
            break;
          }
          case UStringTrieResult.NoValue: {
            x8 = 0;
            break;
          }
          case UStringTrieResult.IntermediateValue: {
            x8 = SKIP_SCRIPT;
            break;
          }
          default: {
            x8 = trieUnitsValueAt_U8s(iter3.units, iter3.pos);
            break;
          }
        }
        if (x8 >= 0) {
          found = x8;
          break;
        }
      }
      const result: i32 | null = found;
      value = result ?? value;
    } else {
      const x9 = region.value;
      if (
        isText(x9, "001") ||
        isText(x9, "002") ||
        isText(x9, "003") ||
        isText(x9, "005") ||
        isText(x9, "009") ||
        isText(x9, "011") ||
        isText(x9, "013") ||
        isText(x9, "014") ||
        isText(x9, "015") ||
        isText(x9, "017") ||
        isText(x9, "018") ||
        isText(x9, "019") ||
        isText(x9, "021") ||
        isText(x9, "029") ||
        isText(x9, "030") ||
        isText(x9, "034") ||
        isText(x9, "035") ||
        isText(x9, "039") ||
        isText(x9, "053") ||
        isText(x9, "054") ||
        isText(x9, "057") ||
        isText(x9, "061") ||
        isText(x9, "142") ||
        isText(x9, "143") ||
        isText(x9, "145") ||
        isText(x9, "150") ||
        isText(x9, "151") ||
        isText(x9, "154") ||
        isText(x9, "155") ||
        isText(x9, "202") ||
        isText(x9, "419") ||
        isText(x9, "EU") ||
        isText(x9, "EZ") ||
        isText(x9, "QO") ||
        isText(x9, "UN")
      )
        region.value = NOTHING;
    }
  }
  return value;
}

/** Returns the first of the language, the language and region, the language and script that has the same maximum. */
export function likelySubtagsMinimizeSubtags(likelySubtags: Pinned<LikelySubtags>, lsr: Pinned<Lsr>): Lsr {
  let x: Bytes;
  if (lsr.language.len <= 11) {
    const value: Bytes = cut(lsr.language.bytes, 0, lsr.language.len);
    x = value;
  } else {
    x = NOTHING;
  }
  let x2: Bytes;
  if (lsr.script.len <= 4) {
    const value: Bytes = cut(lsr.script.bytes, 0, lsr.script.len);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  let x3: Bytes;
  if (lsr.region.len <= 3) {
    const value: Bytes = cut(lsr.region.bytes, 0, lsr.region.len);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  const max = pinned(likelySubtagsMaximize(likelySubtags, x, x2, x3));
  if (maximizedLsrIsEmpty(max)) return lsr.moved();
  let x4: Bytes;
  if (max.short.language.len <= 11) {
    const value: Bytes = cut(max.short.language.bytes, 0, max.short.language.len);
    x4 = value;
  } else {
    x4 = NOTHING;
  }
  const x6: Bytes | null = max.longScript;
  let x5: Bytes;
  if (max.short.script.len <= 4) {
    const value: Bytes = cut(max.short.script.bytes, 0, max.short.script.len);
    x5 = value;
  } else {
    x5 = NOTHING;
  }
  const script: Bytes = x6 ?? x5;
  const x8: Bytes | null = max.longRegion;
  let x7: Bytes;
  if (max.short.region.len <= 3) {
    const value: Bytes = cut(max.short.region.bytes, 0, max.short.region.len);
    x7 = value;
  } else {
    x7 = NOTHING;
  }
  const region: Bytes = x8 ?? x7;
  const all: Lasting<[Bytes, Bytes][]> = [
    [NOTHING, NOTHING],
    [NOTHING, region],
    [script, NOTHING],
  ];
  let found: [Bytes, Bytes] | null = null;
  for (const item of all) {
    const script2 = item[0];
    const region2 = item[1];
    if (equalsMaximizedLsr(pinned(likelySubtagsMaximize(likelySubtags, x4, script2, region2)), max)) {
      found = item;
      break;
    }
  }
  const result: [Bytes, Bytes] | null = found;
  const x9: [Bytes, Bytes] = result !== null ? result : [script, region];
  const script2: Bytes = x9[0];
  const region2: Bytes = x9[1];
  return maximizedLsrIntoLsr(pinned(newMaximizedLsr(x4, script2, region2)));
}
