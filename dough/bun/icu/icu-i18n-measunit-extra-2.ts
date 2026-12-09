// Made by tools/from-rust/bun.sh.
import { ch, i64, u64 } from "dough";
import { NOTHING, bytesOf, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf } from "../rust/buf.ts";
import { pinned, sortPart } from "../rust/vec.ts";
import { oneOf } from "../rust/pointers.ts";
import type { One } from "../rust/pointers.ts";
import { signumI32 } from "../rust/rare.ts";
import { SYNTAX_ERROR } from "./constants-2.ts";
import { UMEASURE_PREFIX_ONE } from "./constants-3.ts";
import { Complexity } from "./records-2.ts";
import { MeasunitExtraParser, MeasunitExtraTokenKind, MeasureUnitImpl } from "./records-7.ts";
import type { MeasunitExtraToken } from "./records-7.ts";
import { SingleUnitImpl, SingleUnitOrConstantKind } from "./records-9.ts";
import type { SingleUnitOrConstant } from "./records-9.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { BYTES_2D, BYTES_2D_AND_2D, BYTES_2D_PER_2D } from "./literals.ts";
import { BYTES_PER_2D } from "./literals-2.ts";
import { charstrDecimal } from "./icu-common-charstr.ts";
import {
  measunitExtraParserNextToken,
  measunitExtraParserProcessAlias,
  singleUnitImplAppendNeutralIdentifier,
  singleUnitImplCompareTo,
  singleUnitImplDiffersOnlyInPower,
} from "./icu-i18n-measunit-extra.ts";

export function measunitExtraParserNextSingleUnitOrConstant(measunitExtraParser: Pinned<MeasunitExtraParser>): SingleUnitOrConstant {
  const atStart = measunitExtraParser.index === 0;
  let token: MeasunitExtraToken = measunitExtraParserNextToken(measunitExtraParser);
  const x: MeasunitExtraToken = token;
  if (x.kind === MeasunitExtraTokenKind.Alias) {
    const alias = x.value;
    measunitExtraParserProcessAlias(measunitExtraParser, alias);
    token = measunitExtraParserNextToken(measunitExtraParser);
  }
  const x3 = token as MeasunitExtraToken;
  const x4 = token as MeasunitExtraToken;
  const justSawPer = x3.kind === MeasunitExtraTokenKind.Per || x3.kind === MeasunitExtraTokenKind.InitialPer;
  const sawAnd = x4.kind === MeasunitExtraTokenKind.And;
  const x2 = token as MeasunitExtraToken;
  if (
    (atStart && x2.kind === MeasunitExtraTokenKind.InitialPer) ||
    (!atStart && (x2.kind === MeasunitExtraTokenKind.Per || x2.kind === MeasunitExtraTokenKind.Times))
  ) {
    token = measunitExtraParserNextToken(measunitExtraParser);
  } else if (!atStart && x2.kind === MeasunitExtraTokenKind.And && !measunitExtraParser.afterPer) {
    token = measunitExtraParserNextToken(measunitExtraParser);
  } else if (!atStart) {
    throw new ThrownUErrorCode(SYNTAX_ERROR);
  }
  measunitExtraParser.afterPer ||= justSawPer;
  let dimensionality: i32 = measunitExtraParser.afterPer ? -1 : 1;
  let unitPrefix: i32 = UMEASURE_PREFIX_ONE;
  let mayHavePower: boolean = true as boolean;
  let mayHavePrefix: boolean = true as boolean;
  const x5 = token as MeasunitExtraToken;
  if (x5.kind === MeasunitExtraTokenKind.ConstantDenominator && justSawPer) {
    const constant = x5.value;
    return { kind: SingleUnitOrConstantKind.ConstantDenominator, value: constant };
  }
  for (;;) {
    const x6 = token as MeasunitExtraToken;
    matched: {
      switch (x6.kind) {
        case MeasunitExtraTokenKind.Power: {
          const power = x6.value;
          if (mayHavePower) {
            dimensionality = Math.imul(dimensionality, power) | 0;
            mayHavePower = false as boolean;
            break matched;
          }
          break;
        }
        case MeasunitExtraTokenKind.Prefix: {
          const prefix = x6.value;
          if (mayHavePrefix) {
            unitPrefix = prefix;
            mayHavePower = false as boolean;
            mayHavePrefix = false as boolean;
            break matched;
          }
          break;
        }
        case MeasunitExtraTokenKind.SimpleUnit: {
          const simpleUnit = x6.value;
          const unit: SingleUnitImpl = new SingleUnitImpl(simpleUnit, unitPrefix, dimensionality);
          return { kind: SingleUnitOrConstantKind.SingleUnit, unit, sawAnd };
        }
        case MeasunitExtraTokenKind.Alias: {
          const alias = x6.value;
          measunitExtraParserProcessAlias(measunitExtraParser, alias);
          break matched;
        }
      }
      throw new ThrownUErrorCode(SYNTAX_ERROR);
    }
    token = measunitExtraParserNextToken(measunitExtraParser);
  }
}

/** Appends "100" or "1e6". */
export function appendConstant(to: Pinned<Buf>, constant: u64): void {
  const all = String(constant);
  if (all.length >= 1 && all.charCodeAt(0) === ch("1")) {
    const zeros2: Bytes = bytesOf(all.slice(1, all.length));
    if (constant > 1000n && zeros2.every(x => x === ch("0"))) {
      to.addShort(0x6531n, 2);
      const result = pinned(charstrDecimal(i64(zeros2.length)));
      let x: Bytes;
      if (result.length <= 20) {
        const value: Bytes = cut(result.units, 0, result.length);
        x = value;
      } else {
        x = NOTHING;
      }
      to.add(x);
      return;
    }
  }
  to.addText(all);
}

/** Returns false if `unit` was coalesced with an existing unit on the same side of the "per". */
export function measureUnitImplAppendSingleUnit(measureUnitImpl: Pinned<MeasureUnitImpl>, unit: SingleUnitImpl): boolean {
  const all: Lasting<SingleUnitImpl[]> = measureUnitImpl.singleUnits.all();
  let found: One<SingleUnitImpl> | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    if (singleUnitImplDiffersOnlyInPower(all[i], unit) && signumI32(all[i].dimensionality) === signumI32(unit.dimensionality)) {
      found = oneOf<SingleUnitImpl>(all, i);
      break;
    }
  }
  const result: One<SingleUnitImpl> | null = found;
  if (result !== null) {
    result[0] = result[0].withDimensionality((result[0].dimensionality + unit.dimensionality) | 0);
    return false;
  }
  measureUnitImpl.singleUnits.push(unit);
  if (measureUnitImpl.singleUnits.length > 1 && measureUnitImpl.complexity === Complexity.Single)
    measureUnitImpl.complexity = Complexity.Compound as Complexity;
  return true;
}

/** Sorts the units of a compound unit and sets `identifier`. */
export function measureUnitImplSerialize(measureUnitImpl: Pinned<MeasureUnitImpl>): void {
  if (measureUnitImpl.complexity === Complexity.Compound)
    sortPart(measureUnitImpl.singleUnits.room, 0, measureUnitImpl.singleUnits.length, (x, y) => singleUnitImplCompareTo(x, y));
  const result = pinned(new Buf());
  const needsConstant = measureUnitImpl.constantDenominator > 0n;
  let beforePer: boolean = true as boolean;
  let needsPer: boolean = false as boolean;
  let needsConstant2: boolean = needsConstant as boolean;
  const all: Lasting<SingleUnitImpl[]> = measureUnitImpl.singleUnits.all();
  for (const unit of all) {
    if (unit.dimensionality < 0) {
      const old = beforePer;
      beforePer = false as boolean;
      needsPer = old;
    }
    const x2 = measureUnitImpl.complexity as Complexity;
    const x3 = result.length === 0;
    const separator =
      (x2 === Complexity.Mixed && x3) || (!needsPer && x3)
        ? NOTHING
        : x2 === Complexity.Mixed && !x3
          ? BYTES_2D_AND_2D
          : needsPer && x3
            ? BYTES_PER_2D
            : needsPer && !x3
              ? BYTES_2D_PER_2D
              : BYTES_2D;
    result.add(separator);
    let holds: boolean = needsPer;
    if (holds) {
      const old = needsConstant2;
      needsConstant2 = false as boolean;
      holds = old;
    }
    if (holds) {
      appendConstant(result, measureUnitImpl.constantDenominator);
      result.push(ch("-"));
    }
    singleUnitImplAppendNeutralIdentifier(unit, result);
  }
  if (needsConstant2) {
    result.addShort(0x2d7265702dn, 5);
    appendConstant(result, measureUnitImpl.constantDenominator);
  }
  measureUnitImpl.identifier.become(result);
}
