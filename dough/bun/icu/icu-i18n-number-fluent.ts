// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import { pinned } from "../rust/vec.ts";
import { defined } from "../rust/pointers.ts";
import { THRESHOLD } from "./constants-2.ts";
import { BuildMode } from "./records.ts";
import { LocalizedNumberFormatter, MacroProps } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { MeasureUnitKind, NumberFluentNotationKind, NumberFormatterImpl } from "./records-7.ts";
import { ParsedPatternInfo, PatternProps } from "./records-8.ts";
import { RoundingImpl, RoundingKind, RoundingMode, SignDisplay } from "./records-9.ts";
import { UFormattedNumberData } from "./records-10.ts";
import { ThrownUErrorCode, UnitWidth } from "./records-11.ts";
import { GROUPER_AUTO } from "./tables-5.ts";
import { newDigits } from "./icu-i18n-number-rounding.ts";
import { newNumberFormatterImpl, numberFormatterImplFormatTo } from "./icu-i18n-number-formatimpl.ts";

export function newMacroProps(locale: LocidStorage): MacroProps {
  "use inline";
  return new MacroProps(
    locale,
    { kind: NumberFluentNotationKind.Simple },
    { kind: MeasureUnitKind.None },
    UnitWidth.Short,
    new RoundingImpl({ kind: RoundingKind.Fraction, value: newDigits(0, 6) }, RoundingMode.HalfEven, false),
    GROUPER_AUTO,
    1,
    SignDisplay.Auto,
    false,
    0,
    null,
    null,
  );
}

export function localizedNumberFormatterAffixes(
  localizedNumberFormatter: Pinned<LocalizedNumberFormatter>,
): Pinned<ParsedPatternInfo> | null {
  "use inline";
  const x: Gc<Ref<PatternProps>> | null = localizedNumberFormatter.macros.fromPattern;
  if (x === null) return null;
  return x.value.affixes;
}

export function localizedNumberFormatterFormatStatic(
  localizedNumberFormatter: Pinned<LocalizedNumberFormatter>,
  results: Pinned<UFormattedNumberData>,
): void {
  "use inline";
  numberFormatterImplFormatTo(
    pinned(newNumberFormatterImpl(localizedNumberFormatter.macros, BuildMode.OneShot)),
    results.quantity,
    results.base.string_,
  );
}

export function localizedNumberFormatterComputeCompiled(
  localizedNumberFormatter: Pinned<LocalizedNumberFormatter>,
): Pinned<NumberFormatterImpl> | null | undefined {
  "use inline";
  const compiled = localizedNumberFormatter.compiled;
  if (compiled !== undefined) return compiled;
  if (compiled === undefined) {
    const old = localizedNumberFormatter.callCount;
    localizedNumberFormatter.callCount = localizedNumberFormatter.callCount + 1;
    if (old < THRESHOLD - 1) return undefined;
  }
  const x: Pinned<NumberFormatterImpl> | null = localizedNumberFormatterCompile(localizedNumberFormatter);
  return x;
}

/** Caches any failure but that of an allocation. Only the call that builds returns the error code. */
export function localizedNumberFormatterCompile(
  localizedNumberFormatter: Pinned<LocalizedNumberFormatter>,
): Pinned<NumberFormatterImpl> | null {
  "use cold";
  let outcome: true | ThrownUErrorCode = true as true | ThrownUErrorCode;
  const value = localizedNumberFormatter.compiled;
  let x: Pinned<NumberFormatterImpl> | null;
  if (value !== undefined) {
    x = value;
  } else {
    let result: Pinned<NumberFormatterImpl> | ThrownUErrorCode;
    try {
      result = pinned(newNumberFormatterImpl(localizedNumberFormatter.macros, BuildMode.Reusable));
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    let built: Pinned<NumberFormatterImpl> | ThrownUErrorCode = result;
    let result2: Pinned<NumberFormatterImpl> | ThrownUErrorCode;
    try {
      const value2 = built;
      let x3: Pinned<NumberFormatterImpl>;
      if (!(value2 instanceof ThrownUErrorCode)) {
        x3 = value2;
      } else {
        const code = value2.error;
        throw new ThrownUErrorCode(code);
      }
      result2 = x3;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result2 = e;
    }
    let result3: Pinned<NumberFormatterImpl> | null;
    try {
      let result4: Pinned<NumberFormatterImpl>;
      try {
        if (result2 instanceof ThrownUErrorCode) throw result2;
        result4 = result2;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        const code = e.error;
        outcome = new ThrownUErrorCode(code);
        throw new ThrownUErrorCode(e.error);
      }
      result3 = result4;
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result3 = null;
    }
    if (localizedNumberFormatter.compiled === undefined) {
      localizedNumberFormatter.compiled = undefined as Pinned<NumberFormatterImpl> | null | undefined;
      localizedNumberFormatter.compiled = result3 as Pinned<NumberFormatterImpl> | null | undefined;
    }
    x = defined(localizedNumberFormatter.compiled);
  }
  const result = outcome;
  if (result instanceof ThrownUErrorCode) throw result;
  return x;
}
