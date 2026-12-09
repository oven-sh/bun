// Made by tools/from-rust/bun.sh.
import { ch } from "dough";
import { cut, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { PluralForm } from "./records-8.ts";
import { BYTES_3D_0, BYTES_3D_1, BYTES_FEW } from "./literals.ts";
import { BYTES_MANY, BYTES_ONE, BYTES_OTHER, BYTES_TWO, BYTES_ZERO } from "./literals-2.ts";

export function pluralFormKeyword(pluralForm: PluralForm): Bytes {
  switch (pluralForm) {
    case PluralForm.Zero: {
      return BYTES_ZERO;
    }
    case PluralForm.One: {
      return BYTES_ONE;
    }
    case PluralForm.Two: {
      return BYTES_TWO;
    }
    case PluralForm.Few: {
      return BYTES_FEW;
    }
    case PluralForm.Many: {
      return BYTES_MANY;
    }
    case PluralForm.Other: {
      return BYTES_OTHER;
    }
    case PluralForm.Eq0: {
      return BYTES_3D_0;
    }
    default: {
      return BYTES_3D_1;
    }
  }
}

export function pluralFormFromKeyword(keyword: Bytes): PluralForm | null {
  let x: PluralForm;
  if (isText(keyword, "zero")) {
    x = PluralForm.Zero;
  } else if (isText(keyword, "one")) {
    x = PluralForm.One;
  } else if (isText(keyword, "two")) {
    x = PluralForm.Two;
  } else if (isText(keyword, "few")) {
    x = PluralForm.Few;
  } else if (isText(keyword, "many")) {
    x = PluralForm.Many;
  } else if (isText(keyword, "other")) {
    x = PluralForm.Other;
  } else if (isText(keyword, "=0") || (keyword.length === 1 && keyword[0] === ch("0"))) {
    x = PluralForm.Eq0;
  } else if (isText(keyword, "=1") || (keyword.length === 1 && keyword[0] === ch("1"))) {
    x = PluralForm.Eq1;
  } else {
    return null;
  }
  return x;
}

export function pluralFormFromKeywordUnits_MapIterU8s2Fn(keyword: Lasting<u16[]>): PluralForm | null {
  const chars2: Bytes = zeros(5);
  if (!(keyword.length <= 5)) return null;
  const chars3: Bytes = cut(chars2, 0, keyword.length);
  const count = Math.min(chars3.length, keyword.length);
  for (let i = 0; i < count; i++) {
    const unit = keyword[i];
    if (!(unit <= 255)) return null;
    chars3[i] = unit as u8;
  }
  return pluralFormFromKeyword(chars3);
}
