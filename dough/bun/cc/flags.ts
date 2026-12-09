// Made by tools/from-rust/cc.sh.
import { bitOf, ch, latin1, u64 } from "dough";
import { append, unreachable } from "../rust/core.ts";
import { NOTHING, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, concat } from "./own/buf.ts";
import { indexOfChar, stripPrefix, stripPrefixBytes } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { reversePart } from "../rust/lists.ts";
import { STRICT } from "./constants-3.ts";
import { WRAPS } from "./constants-4.ts";
import { Arch } from "./records.ts";
import { Library } from "./records-4.ts";
import { Options } from "./records-5.ts";
import { ThrownDiagnostic, ThrownString } from "./records-8.ts";
import {
  BYTES_0,
  BYTES_1,
  BYTES_16,
  BYTES_199409L,
  BYTES_199901L,
  BYTES_2,
  BYTES_20,
  BYTES_201112L,
  BYTES_201710L,
  BYTES_202311L,
  BYTES_22,
  BYTES_2D_IDIRAFTER,
  BYTES_2D_IFRAMEWORK,
  BYTES_2D_IQUOTE,
  BYTES_2D_ISYSTEM,
  BYTES_2D_STD_3D,
  BYTES_2E_FRAMEWORK,
  BYTES_65535,
  BYTES_C,
  BYTES_C90,
  BYTES_DEFINE_20,
  BYTES_GNU,
  BYTES_INCLUDE_20_22,
  BYTES_ISO9899_3A,
} from "./literals.ts";
import {
  BYTES_UNDEF_20,
  BYTES_UNDEF_20___CHAR__UNSIGNED__,
  BYTES_UNDEF_20___STDC__VERSION__,
  BYTES_UNSIGNED_20_SHORT,
  BYTES__REENTRANT,
  BYTES___CHAR__UNSIGNED__,
  BYTES___SIZEOF__WCHAR__T__,
  BYTES___STDC__VERSION__,
  BYTES___WCHAR__MAX__,
  BYTES___WCHAR__MIN__,
  BYTES___WCHAR__TYPE__,
  BYTES___WCHAR__UNSIGNED__,
  BYTES___WCHAR__WIDTH__,
} from "./literals-2.ts";
import { IGNORED, TAKE_FLAGS_TABLE, TAKE_FLAGS_TABLE_2 } from "./tables.ts";
import { IGNORED_WITH_NEXT } from "./tables-3.ts";
import { diagnosticFrom, optionsDefault } from "./program.ts";
import { ofTarget, optionsTakeFlagForMachine } from "./features.ts";
import { targetCharactersAreUnsigned } from "./target.ts";

/** Quotation marks keep a word together. */
export function flagsWords(text: Bytes): Gc<Buf[]> {
  const all: Gc<Buf[]> = [];
  let word: Buf | null = null;
  let isQuoted: boolean = false;
  let rest: Bytes = text;
  for (;;) {
    const x = rest;
    if (!(x.length >= 1)) break;
    const first = x[0];
    const behind: Bytes = x.subarray(1);
    rest = behind;
    if (first === ch("\\") && behind.length >= 1 && (behind[0] === ch('"') || behind[0] === ch("\\"))) {
      const escaped = behind[0];
      const behind2: Bytes = behind.subarray(1);
      if (word === null) word = new Buf();
      word!.push(escaped);
      rest = behind2;
    } else if (first === ch('"')) {
      isQuoted = !isQuoted;
      if (word === null) {
        word = new Buf();
      }
    } else if (first <= ch(" ") && !isQuoted) {
      const old = word;
      word = null;
      if (old !== null) {
        all.push(old);
      }
    } else {
      if (word === null) word = new Buf();
      word!.push(first);
    }
  }
  const x: Buf | null = word;
  if (x !== null) all.push(x);
  return all;
}

export function newOptions(target: Arch): Options {
  const base = optionsDefault();
  return new Options(
    target,
    base.includeDirs,
    base.firstSystemIncludeDirs,
    base.systemIncludeDirs,
    base.lastIncludeDirs,
    base.frameworkDirs,
    base.systemFrameworkDirs,
    base.libraryDirs,
    base.systemLibraryDirs,
    base.libraries,
    base.prelude,
    base.charIsUnsigned,
    ofTarget(target),
    base.common,
    base.gnu89Inline,
    base.isC23,
    base.msBitfields,
    base.msExtensions,
    base.noBuiltin,
    base.noMathErrno,
    base.reasonsToBeStrict,
    base.noSystemHeaders,
    base.pack,
    base.prefersArchives,
    base.shortEnums,
    base.shortWchar,
    base.neverOptimizes,
    base.leavesOutNames,
    base.sysroot,
    base.askedFor,
    base.optimizesAfter,
    base.waitsForOptimizer,
    base.leavesOutWhatIsUnused,
    base.offers,
    base.hides,
    base.asksForThreadLocals,
    base.anyTypeAliases,
    base.fieldsApart,
    base.expandsWhatIsSkipped,
  );
}

export function optionsDefine(options: Options, name: Bytes, value: Bytes): void {
  optionsDirective(options, [BYTES_DEFINE_20, name, BYTES_20, value]);
}

export function optionsDirective(options: Options, parts: Bytes[]): void {
  options.prelude.push(ch("#"));
  outer: for (const part of parts) {
    for (const item of part) {
      if (!!(item === 10 || item === 0)) break outer;
      options.prelude.push(item);
    }
  }
  options.prelude.push(10);
}

export function optionsLinkIfFound(options: Options, name: Buf): void {
  options.libraries.push(new Library(name, false));
}

/** Returns the words that are no flags. */
export function optionsTakeFlags(options: Options, text: Bytes): Gc<Buf[]> {
  const files: Gc<Buf[]> = [];
  const forLinker: Gc<Buf[]> = [];
  const rest: Gc<Buf[]> = flagsWords(text);
  reversePart(rest, 0, rest.length);
  while (rest.length > 0) {
    const word = rest.pop()!;
    const next = (): Buf => {
      const missing = (): string => `"${latin1(word.bytes())}" lacks its argument`;
      const x: Buf | null = rest.length > 0 ? rest.pop()! : null;
      if (x === null) throw new ThrownString(missing());
      return x;
    };
    const value = (attached: Bytes): Buf => {
      if (attached.length === 0) return next();
      return Buf.of(attached);
    };
    const behind = (start: Bytes): Bytes | null => stripPrefixBytes(word.bytes(), start);
    const behindAny = (starts: Bytes[]): Bytes | null => {
      let found: Bytes | null = null;
      for (const item of starts) {
        const x: Bytes | null = behind(item);
        if (x !== null) {
          found = x;
          break;
        }
      }
      return found;
    };
    const flag = word.bytes();
    if (!IGNORED.some(other => isSame(other, flag))) {
      const flag2 = word.bytes();
      if (IGNORED_WITH_NEXT.some(other => isSame(other, flag2))) {
        let x: Buf;
        try {
          x = value(NOTHING);
        } catch (e) {
          if (!(e instanceof ThrownString)) throw e;
          throw new ThrownDiagnostic(diagnosticFrom(e.error));
        }
      } else if (isText(word.bytes(), "-ansi")) {
        optionsTakeStandard(options, BYTES_C90);
      } else if (isText(word.bytes(), "-framework")) {
        let x: Buf;
        try {
          x = value(NOTHING);
        } catch (e) {
          if (!(e instanceof ThrownString)) throw e;
          throw new ThrownDiagnostic(diagnosticFrom(e.error));
        }
        optionsLinkIfFound(options, concat(x.bytes(), BYTES_2E_FRAMEWORK));
      } else if (isText(word.bytes(), "-Xlinker")) {
        let x: Buf;
        try {
          x = value(NOTHING);
        } catch (e) {
          if (!(e instanceof ThrownString)) throw e;
          throw new ThrownDiagnostic(diagnosticFrom(e.error));
        }
        forLinker.push(x);
      } else if (isText(word.bytes(), "-mms-bitfields")) {
        options.msBitfields = true;
      } else if (isText(word.bytes(), "-nostdinc")) {
        options.noSystemHeaders = true;
      } else if (isText(word.bytes(), "-pthread")) {
        optionsDefine(options, BYTES__REENTRANT, BYTES_1);
      } else if (isText(word.bytes(), "-static")) {
        options.prefersArchives = true;
      } else {
        if (isText(word.bytes(), "-m32")) throw new ThrownDiagnostic(diagnosticFrom("unsupported: -m32"));
        if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("f")) {
          const name: Bytes = word.room.subarray(2, word.length);
          optionsTakeFeature(options, name);
        } else if (
          word.length >= 4 &&
          word.room[0] === ch("-") &&
          word.room[1] === ch("W") &&
          word.room[2] === ch("p") &&
          word.room[3] === ch(",")
        ) {
          const list: Bytes = word.room.subarray(4, word.length);
          const all = new Buf();
          for (const item of list) {
            all.push(item === ch(",") ? ch(" ") : item);
          }
          append(files, optionsTakeFlags(options, all.bytes()));
        } else if (
          word.length >= 4 &&
          word.room[0] === ch("-") &&
          word.room[1] === ch("W") &&
          word.room[2] === ch("l") &&
          word.room[3] === ch(",")
        ) {
          const list: Bytes = word.room.subarray(4, word.length);
          const all = new Buf();
          for (const item of list) {
            all.push(item === ch(",") ? ch(" ") : item);
          }
          append(forLinker, flagsWords(all.bytes()));
        } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("m")) {
          const flag3: Bytes = word.room.subarray(2, word.length);
          optionsTakeFlagForMachine(options, flag3);
        } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("O")) {
          const level: Bytes = word.room.subarray(2, word.length);
          options.neverOptimizes = isText(level, "0");
        } else if (!(
          (word.length >= 2 && word.room[0] === ch("-") && (word.room[1] === ch("W") || word.room[1] === ch("g"))) ||
          (word.length >= 3 && word.room[0] === ch("-") && word.room[1] === ch("b") && word.room[2] === ch("t"))
        )) {
          if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("I")) {
            const it: Bytes = word.room.subarray(2, word.length);
            let x: Buf;
            try {
              x = value(it);
            } catch (e) {
              if (!(e instanceof ThrownString)) throw e;
              throw new ThrownDiagnostic(diagnosticFrom(e.error));
            }
            options.includeDirs.push(x);
          } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("F")) {
            const it: Bytes = word.room.subarray(2, word.length);
            let x: Buf;
            try {
              x = value(it);
            } catch (e) {
              if (!(e instanceof ThrownString)) throw e;
              throw new ThrownDiagnostic(diagnosticFrom(e.error));
            }
            options.frameworkDirs.push(x);
          } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("L")) {
            const it: Bytes = word.room.subarray(2, word.length);
            let x: Buf;
            try {
              x = value(it);
            } catch (e) {
              if (!(e instanceof ThrownString)) throw e;
              throw new ThrownDiagnostic(diagnosticFrom(e.error));
            }
            options.libraryDirs.push(x);
          } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("l")) {
            const it: Bytes = word.room.subarray(2, word.length);
            let x: Buf;
            try {
              x = value(it);
            } catch (e) {
              if (!(e instanceof ThrownString)) throw e;
              throw new ThrownDiagnostic(diagnosticFrom(e.error));
            }
            optionsLinkIfFound(options, x);
          } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("U")) {
            const it: Bytes = word.room.subarray(2, word.length);
            let x: Buf;
            try {
              x = value(it);
            } catch (e) {
              if (!(e instanceof ThrownString)) throw e;
              throw new ThrownDiagnostic(diagnosticFrom(e.error));
            }
            optionsDirective(options, [BYTES_UNDEF_20, x.bytes()]);
          } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("D")) {
            const it: Bytes = word.room.subarray(2, word.length);
            let x: Buf;
            try {
              x = value(it);
            } catch (e) {
              if (!(e instanceof ThrownString)) throw e;
              throw new ThrownDiagnostic(diagnosticFrom(e.error));
            }
            const at: usize | null = indexOfChar(x.bytes(), ch("="));
            if (at !== null) {
              optionsDefine(options, x.room.subarray(0, at), x.room.subarray(at + 1, x.length));
            } else {
              optionsDefine(options, x.bytes(), BYTES_1);
            }
          } else if (
            (word.length >= 3 &&
              word.room[0] === ch("-") &&
              word.room[1] === ch("M") &&
              (word.room[2] === ch("F") || word.room[2] === ch("T") || word.room[2] === ch("Q"))) ||
            (word.length >= 2 &&
              word.room[0] === ch("-") &&
              (word.room[1] === ch("B") || word.room[1] === ch("o") || word.room[1] === ch("x")))
          ) {
            const it: Bytes =
              word.length >= 3 &&
              word.room[0] === ch("-") &&
              word.room[1] === ch("M") &&
              (word.room[2] === ch("F") || word.room[2] === ch("T") || word.room[2] === ch("Q"))
                ? word.room.subarray(3, word.length)
                : word.length >= 2 &&
                    word.room[0] === ch("-") &&
                    (word.room[1] === ch("B") || word.room[1] === ch("o") || word.room[1] === ch("x"))
                  ? word.room.subarray(2, word.length)
                  : unreachable();
            let x: Buf;
            try {
              x = value(it);
            } catch (e) {
              if (!(e instanceof ThrownString)) throw e;
              throw new ThrownDiagnostic(diagnosticFrom(e.error));
            }
          } else if (word.length >= 2 && word.room[0] === ch("-")) {
            const it: Bytes | null = behind(BYTES_2D_STD_3D);
            if (it !== null) {
              optionsTakeStandard(options, it);
            } else {
              const it2: Bytes | null = behind(BYTES_2D_ISYSTEM);
              if (it2 !== null) {
                let x: Buf;
                try {
                  x = value(it2);
                } catch (e) {
                  if (!(e instanceof ThrownString)) throw e;
                  throw new ThrownDiagnostic(diagnosticFrom(e.error));
                }
                options.firstSystemIncludeDirs.push(x);
              } else {
                const it3: Bytes | null = behind(BYTES_2D_IDIRAFTER);
                if (it3 !== null) {
                  let x: Buf;
                  try {
                    x = value(it3);
                  } catch (e) {
                    if (!(e instanceof ThrownString)) throw e;
                    throw new ThrownDiagnostic(diagnosticFrom(e.error));
                  }
                  options.lastIncludeDirs.push(x);
                } else {
                  const it4: Bytes | null = behind(BYTES_2D_IQUOTE);
                  if (it4 !== null) {
                    let x: Buf;
                    try {
                      x = value(it4);
                    } catch (e) {
                      if (!(e instanceof ThrownString)) throw e;
                      throw new ThrownDiagnostic(diagnosticFrom(e.error));
                    }
                    options.includeDirs.push(x);
                  } else {
                    const it5: Bytes | null = behind(BYTES_2D_IFRAMEWORK);
                    if (it5 !== null) {
                      let x: Buf;
                      try {
                        x = value(it5);
                      } catch (e) {
                        if (!(e instanceof ThrownString)) throw e;
                        throw new ThrownDiagnostic(diagnosticFrom(e.error));
                      }
                      options.frameworkDirs.push(x);
                    } else {
                      const it6: Bytes | null = behindAny(TAKE_FLAGS_TABLE);
                      if (it6 !== null) {
                        let x: Buf;
                        try {
                          x = value(it6);
                        } catch (e) {
                          if (!(e instanceof ThrownString)) throw e;
                          throw new ThrownDiagnostic(diagnosticFrom(e.error));
                        }
                        options.sysroot = x;
                      } else {
                        const it7: Bytes | null = behindAny(TAKE_FLAGS_TABLE_2);
                        if (it7 !== null) {
                          let x: Buf;
                          try {
                            x = value(it7);
                          } catch (e) {
                            if (!(e instanceof ThrownString)) throw e;
                            throw new ThrownDiagnostic(diagnosticFrom(e.error));
                          }
                          optionsDirective(options, [BYTES_INCLUDE_20_22, x.bytes(), BYTES_22]);
                        } else {
                          throw new ThrownDiagnostic(diagnosticFrom(`unknown flag "${latin1(word.bytes())}"`));
                        }
                      }
                    }
                  }
                }
              }
            }
          } else {
            files.push(word);
          }
        }
      }
    }
  }
  optionsTakeFlagsOfLinker(options, forLinker);
  return files;
}

export function optionsTakeFlagsOfLinker(options: Options, words: Buf[]): void {
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const at = i + 1;
    const next = at < words.length ? words[at].clone() : new Buf();
    if (isText(word.bytes(), "-framework")) {
      optionsLinkIfFound(options, concat(next.bytes(), BYTES_2E_FRAMEWORK));
    } else if (isText(word.bytes(), "-l")) {
      optionsLinkIfFound(options, next);
    } else if (isText(word.bytes(), "-L")) {
      options.libraryDirs.push(next);
    } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("l")) {
      const name: Bytes = word.room.subarray(2, word.length);
      optionsLinkIfFound(options, Buf.of(name));
    } else if (word.length >= 2 && word.room[0] === ch("-") && word.room[1] === ch("L")) {
      const directory: Bytes = word.room.subarray(2, word.length);
      options.libraryDirs.push(Buf.of(directory));
    }
  }
}

export function optionsBeStrict(options: Options, reasons: u8, isOn: boolean): void {
  options.reasonsToBeStrict = (options.reasonsToBeStrict & (~reasons & 255)) | (bitOf(isOn) * reasons);
  options.features = options.features
    .and(new Wide(0xffffffffffffffffn, 0xefffffffffffffffn))
    .or(new Wide(u64(bitOf(options.reasonsToBeStrict !== 0)), 0n).mul(STRICT));
}

export function optionsTakeFeature(options: Options, name: Bytes): void {
  const without: Bytes | null = stripPrefix(name, "no-");
  const isOn = without === null;
  const name2: Bytes = without ?? name;
  if (isText(name2, "builtin")) {
    options.noBuiltin = !isOn;
    return;
  }
  if (isText(name2, "common")) {
    options.common = isOn;
    return;
  }
  if (isText(name2, "freestanding")) {
    options.noBuiltin = isOn;
    return;
  }
  if (isText(name2, "gnu89-inline")) {
    options.gnu89Inline = isOn;
    return;
  }
  if (isText(name2, "wrapv") || isText(name2, "strict-overflow")) {
    options.features = options.features.and(new Wide(0xffffffffffffffffn, 0xbfffffffffffffffn));
    options.features = options.features.or(new Wide(u64(bitOf(isOn === isText(name2, "wrapv"))), 0n).mul(WRAPS));
    return;
  }
  if (isText(name2, "rounding-math")) {
    optionsBeStrict(options, 1, isOn);
    return;
  }
  if (isText(name2, "trapping-math")) {
    optionsBeStrict(options, 2, isOn);
    return;
  }
  if (isText(name2, "signaling-nans")) {
    optionsBeStrict(options, 4, isOn);
    return;
  }
  if (isText(name2, "fp-exception-behavior=strict") || isText(name2, "fp-exception-behavior=maytrap")) {
    optionsBeStrict(options, 2, true);
    return;
  }
  if (isText(name2, "fp-exception-behavior=ignore")) {
    optionsBeStrict(options, 2, false);
    return;
  }
  if (isText(name2, "fp-model=strict")) {
    optionsBeStrict(options, 3, true);
    return;
  }
  if (isText(name2, "math-errno")) {
    options.noMathErrno = !isOn;
    return;
  }
  if (isText(name2, "ms-extensions")) {
    options.msExtensions = isOn;
    return;
  }
  if (isText(name2, "pack-struct")) {
    options.pack = bitOf(isOn);
    return;
  }
  if (
    isText(name2, "pack-struct=1") ||
    isText(name2, "pack-struct=2") ||
    isText(name2, "pack-struct=4") ||
    isText(name2, "pack-struct=8")
  ) {
    options.pack = name[name.length - 1] - ch("0");
    return;
  }
  if (isText(name2, "short-enums")) {
    options.shortEnums = isOn;
    return;
  }
  if (isText(name2, "short-wchar") && isOn) {
    options.shortWchar = true;
    optionsDefine(options, BYTES___SIZEOF__WCHAR__T__, BYTES_2);
    optionsDefine(options, BYTES___WCHAR__MAX__, BYTES_65535);
    optionsDefine(options, BYTES___WCHAR__MIN__, BYTES_0);
    optionsDefine(options, BYTES___WCHAR__TYPE__, BYTES_UNSIGNED_20_SHORT);
    optionsDefine(options, BYTES___WCHAR__UNSIGNED__, BYTES_1);
    optionsDefine(options, BYTES___WCHAR__WIDTH__, BYTES_16);
    return;
  }
  if (isText(name2, "signed-char")) {
    optionsMakeCharUnsigned(options, !isOn);
    return;
  }
  if (isText(name2, "visibility=hidden")) {
    options.hides = true;
    return;
  }
  if (isText(name2, "strict-aliasing")) {
    options.anyTypeAliases = !isOn;
    return;
  }
  if (isText(name2, "fields-apart")) {
    options.fieldsApart = isOn;
    return;
  }
  if (isText(name2, "unsigned-char")) {
    optionsMakeCharUnsigned(options, isOn);
    return;
  }
}

export function optionsMakeCharUnsigned(options: Options, isUnsigned: boolean): void {
  options.charIsUnsigned = isUnsigned;
  if (isUnsigned) {
    optionsDefine(options, BYTES___CHAR__UNSIGNED__, BYTES_1);
    return;
  }
  optionsDirective(options, [BYTES_UNDEF_20___CHAR__UNSIGNED__]);
}

export function optionsCharIsUnsigned(options: Options): boolean {
  const asUsual = targetCharactersAreUnsigned(options.target);
  return options.charIsUnsigned ?? asUsual;
}

/** `struct tag;` in a structure is a member. */
export function optionsTagsCanBeMembers(options: Options): boolean {
  return options.msExtensions;
}

export function optionsTakeStandard(options: Options, name: Bytes): void {
  let found: Bytes | null = null;
  for (const item of [BYTES_GNU, BYTES_C, BYTES_ISO9899_3A] as const) {
    const x: Bytes | null = stripPrefixBytes(name, item);
    if (x !== null) {
      found = x;
      break;
    }
  }
  const x2: Bytes = found ?? NOTHING;
  let x: Bytes;
  if (isText(x2, "89") || isText(x2, "90") || isText(x2, "1990")) {
    x = NOTHING;
  } else if (isText(x2, "199409")) {
    x = BYTES_199409L;
  } else if (isText(x2, "99") || isText(x2, "9x") || isText(x2, "1999") || isText(x2, "199x")) {
    x = BYTES_199901L;
  } else if (isText(x2, "11") || isText(x2, "1x") || isText(x2, "2011")) {
    x = BYTES_201112L;
  } else if (isText(x2, "17") || isText(x2, "18") || isText(x2, "2017") || isText(x2, "2018")) {
    x = BYTES_201710L;
  } else if (isText(x2, "23") || isText(x2, "2x") || isText(x2, "2024")) {
    x = BYTES_202311L;
  } else {
    return;
  }
  options.isC23 = isText(x, "202311L");
  options.gnu89Inline ||= x.length === 0 || isText(x, "199409L");
  if (x.length === 0) {
    optionsDirective(options, [BYTES_UNDEF_20___STDC__VERSION__]);
    return;
  }
  optionsDefine(options, BYTES___STDC__VERSION__, x);
}
