"use on demand";
"use among threads";
import { bytesOf32 } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature } from "../compat.ts";
import { CssTokenKind, type Parser, type Token, serializeDimension } from "../css-parser.ts";
import { thrownParseErrorParserError } from "../error.ts";
import { f32DeepClone, f32Eql, f32Hash } from "../generics.ts";
import type { Printer } from "../printer.ts";
import type { Wyhash } from "../../wyhash/index.ts";

export function equalsResolution(resolution: Resolution, resolution2: Resolution): boolean {
  switch (resolution.kind) {
    case ResolutionKind.Dpi:
      return resolution2.kind === ResolutionKind.Dpi && resolution.value === resolution2.value;
    case ResolutionKind.Dpcm:
      return resolution2.kind === ResolutionKind.Dpcm && resolution.value === resolution2.value;
    case ResolutionKind.Dppx:
      return resolution2.kind === ResolutionKind.Dppx && resolution.value === resolution2.value;
  }
}

export function resolutionEql(self: Resolution, other: Resolution): boolean {
  if (self.kind === ResolutionKind.Dpi && other.kind === ResolutionKind.Dpi) return f32Eql(self.value, other.value);
  if (self.kind === ResolutionKind.Dpcm && other.kind === ResolutionKind.Dpcm) return f32Eql(self.value, other.value);
  if (self.kind === ResolutionKind.Dppx && other.kind === ResolutionKind.Dppx) return f32Eql(self.value, other.value);
  return false;
}

export function resolutionHash(self: Resolution, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case ResolutionKind.Dpi: {
      const f0 = self.value;
      hasher.update(bytesOf32(0));
      f32Hash(f0, hasher);
      return;
    }
    case ResolutionKind.Dpcm: {
      const f0 = self.value;
      hasher.update(bytesOf32(1));
      f32Hash(f0, hasher);
      return;
    }
    case ResolutionKind.Dppx: {
      const f0 = self.value;
      hasher.update(bytesOf32(2));
      f32Hash(f0, hasher);
      return;
    }
  }
}

export function resolutionDeepClone(self: Resolution): Resolution {
  "use inline";
  switch (self.kind) {
    case ResolutionKind.Dpi:
      return { kind: ResolutionKind.Dpi, value: f32DeepClone(self.value) };
    case ResolutionKind.Dpcm:
      return { kind: ResolutionKind.Dpcm, value: f32DeepClone(self.value) };
    case ResolutionKind.Dppx:
      return { kind: ResolutionKind.Dppx, value: f32DeepClone(self.value) };
  }
}

/** A CSS `<resolution>` value. */
export const enum ResolutionKind {
  /** A resolution in dots per inch. */
  Dpi,
  /** A resolution in dots per centimeter. */
  Dpcm,
  /** A resolution in dots per px. */
  Dppx,
}
export type Resolution =
  | { readonly kind: ResolutionKind.Dpi; readonly value: f32 }
  | { readonly kind: ResolutionKind.Dpcm; readonly value: f32 }
  | { readonly kind: ResolutionKind.Dppx; readonly value: f32 };

export function resolutionParse(input: Pinned<Parser>): Resolution {
  // TODO: calc?
  const location = input.currentSourceLocation();
  const tok = input.next();
  if (tok.kind === CssTokenKind.Dimension) {
    const dim = tok.value;
    const value = dim.num.value;
    const unit = dim.unit;
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dpi"))) return { kind: ResolutionKind.Dpi, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dpcm"))) return { kind: ResolutionKind.Dpcm, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dppx")) || eqlCaseInsensitiveAsciiCheckLength(unit, letters("x"))) {
      return { kind: ResolutionKind.Dppx, value };
    }
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: unit }));
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError(tok));
}

export function resolutionTryFromToken(token: Token): Resolution | null {
  if (token.kind === CssTokenKind.Dimension) {
    const dim = token.value;
    const value = dim.num.value;
    const unit = dim.unit;
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dpi"))) return { kind: ResolutionKind.Dpi, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dpcm"))) return { kind: ResolutionKind.Dpcm, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dppx")) || eqlCaseInsensitiveAsciiCheckLength(unit, letters("x"))) {
      return { kind: ResolutionKind.Dppx, value };
    }
    return null;
  }
  return null;
}

export function resolutionToCss(self: Resolution, dest: Pinned<Printer>): true | ThrownPrintErr {
  let value: f32;
  let unit: Bytes;
  switch (self.kind) {
    case ResolutionKind.Dpi:
      value = self.value;
      unit = letters("dpi");
      break;
    case ResolutionKind.Dpcm:
      value = self.value;
      unit = letters("dpcm");
      break;
    case ResolutionKind.Dppx: {
      const dppx = self.value;
      if (dest.targets.isCompatible(Feature.XResolutionUnit)) {
        value = dppx;
        unit = letters("x");
      } else {
        value = dppx;
        unit = letters("dppx");
      }
      break;
    }
  }
  return serializeDimension(value, unit, dest);
}

export function resolutionAddF32(self: Resolution, other: f32): Resolution {
  switch (self.kind) {
    case ResolutionKind.Dpi: {
      const dpi = self.value;
      return { kind: ResolutionKind.Dpi, value: Math.fround(+dpi + +other) };
    }
    case ResolutionKind.Dpcm: {
      const dpcm = self.value;
      return { kind: ResolutionKind.Dpcm, value: Math.fround(+dpcm + +other) };
    }
    case ResolutionKind.Dppx: {
      const dppx = self.value;
      return { kind: ResolutionKind.Dppx, value: Math.fround(+dppx + +other) };
    }
  }
}
