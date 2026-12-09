"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, bytesOf, isSame, kept } from "../../rust/bytes.ts";
import { orderOf, unreachable } from "../../rust/core.ts";
import { isSameLetter } from "../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { FEATURE_ALL, TRIM_FEATURE_ALL } from "../ahead.ts";
import { type ExeFormatErrorError, ThrownExeFormatErrorError, errorName } from "../exe-format/error.ts";
import { type Feature, type TrimFeature, featureName, featureText, trimFeatureName } from "./removable-features/index.ts";

export const enum TrimErrorKind {
  Request,
  Unsupported,
  Internal,
}
export type TrimError =
  | { readonly kind: TrimErrorKind.Request; readonly value: TrimRequestError }
  | { readonly kind: TrimErrorKind.Unsupported; readonly value: UnsupportedReason }
  | { readonly kind: TrimErrorKind.Internal; readonly value: TrimInternalError };

export const enum TrimRequestErrorKind {
  UnknownName,
  UnknownNames,
  /** Names given to `--trim-without`, which takes the names of `Feature`. */
  UnknownFeatures,
  AllowedAndRemoved,
  UnknownLocale,
  MissingFromTemplate,
  TemplateWithoutProgramFeature,
}
export type TrimRequestError =
  | { readonly kind: TrimRequestErrorKind.UnknownName; readonly value: Bytes }
  | { readonly kind: TrimRequestErrorKind.UnknownNames; readonly value: Pinned<Vec<Bytes>> }
  | { readonly kind: TrimRequestErrorKind.UnknownFeatures; readonly value: Pinned<Vec<Bytes>> }
  | { readonly kind: TrimRequestErrorKind.AllowedAndRemoved; readonly value: TrimFeature }
  | { readonly kind: TrimRequestErrorKind.UnknownLocale; readonly value: Bytes }
  | { readonly kind: TrimRequestErrorKind.MissingFromTemplate; readonly value: Feature }
  | { readonly kind: TrimRequestErrorKind.TemplateWithoutProgramFeature; readonly value: Feature };

function FromFrom(unsupportedReason: UnsupportedReason): string {
  "use inline";
  switch (unsupportedReason) {
    case UnsupportedReason.NoTrimTable:
      return "NoTrimTable";
    case UnsupportedReason.FeatureListMismatch:
      return "FeatureListMismatch";
    case UnsupportedReason.AlreadyTrimmed:
      return "AlreadyTrimmed";
    default:
      return "UnrecognizedExecutable";
  }
}

export const enum UnsupportedReason {
  NoTrimTable,
  FeatureListMismatch,
  AlreadyTrimmed,
  UnrecognizedExecutable,
}

export const enum TrimInternalErrorKind {
  MalformedTable,
  RangeOutsideImage,
  MalformedIcuData,
  Format,
}
export type TrimInternalError =
  | { readonly kind: TrimInternalErrorKind.MalformedTable }
  | { readonly kind: TrimInternalErrorKind.RangeOutsideImage }
  | { readonly kind: TrimInternalErrorKind.MalformedIcuData }
  | { readonly kind: TrimInternalErrorKind.Format; readonly value: ExeFormatErrorError };

export function trimRequestErrorForUnknownNames(names: Pinned<Vec<Bytes>>): TrimRequestError | null {
  const list = pinned(keepFirstOccurrences(names));
  if (list.length === 0) return null;
  if (list.length === 1) {
    const name = list.room[0];
    return { kind: TrimRequestErrorKind.UnknownName, value: kept(name) };
  }
  const listNames = list.all();
  return { kind: TrimRequestErrorKind.UnknownNames, value: mappedList<Bytes, Bytes>(listNames, item => kept(item)) };
}

export function trimRequestErrorForUnknownFeatures(names: Pinned<Vec<Bytes>>): TrimRequestError | null {
  const names2: Pinned<Vec<Bytes>> = keepFirstOccurrences(names);
  const names3 = mappedList<Bytes, Bytes>(names2.all(), item => kept(item));
  return names3.length !== 0 ? { kind: TrimRequestErrorKind.UnknownFeatures, value: names3 } : null;
}

function keepFirstOccurrences(names: Pinned<Vec<Bytes>>): Vec<Bytes> {
  const distinctNames = pinned(new Vec<Bytes>());
  for (const name of names.all()) if (!distinctNames.all().some(other => isSame(other, name))) distinctNames.push(name);
  return distinctNames.moved();
}

function trimInternalErrorName(self: TrimInternalError): string {
  "use inline";
  switch (self.kind) {
    case TrimInternalErrorKind.MalformedTable:
      return "MalformedTable";
    case TrimInternalErrorKind.RangeOutsideImage:
      return "RangeOutsideImage";
    case TrimInternalErrorKind.MalformedIcuData:
      return "MalformedIcuData";
    case TrimInternalErrorKind.Format: {
      const error = self.value;
      return errorName(error);
    }
  }
}

export function trimErrorWriteMessage(self: TrimError, out: Pinned<Buf>): void {
  switch (self.kind) {
    case TrimErrorKind.Request: {
      const x = self.value;
      switch (x.kind) {
        case TrimRequestErrorKind.UnknownName: {
          const name = x.value;
          out.addText("compile.trim: unknown name ");
          writeQuoted(out, name);
          const all = pinned(new Vec<string>());
          all.reserve(TRIM_FEATURE_ALL.length);
          for (const item of TRIM_FEATURE_ALL) all.push(trimFeatureName(item));
          const closest = findClosestName(name, all.all());
          if (closest !== null) {
            writeSuggestion(out, closest);
            return;
          }
          writeValidNames(out);
          return;
        }
        case TrimRequestErrorKind.UnknownFeatures: {
          const names = x.value;
          const noun = names.length === 1 ? letters("feature ") : letters("features ");
          out.addText("--trim-without: unknown ");
          out.add(noun);
          const all = names.all();
          const count = all.length;
          for (let index = 0; index < all.length; index++) {
            const name = all[index];
            if (index > 0) {
              const separator = index + 1 === count ? letters(" and ") : letters(", ");
              out.add(separator);
            }
            writeQuoted(out, name);
          }
          if (names.length === 1) {
            const name = names.room[0];
            const vec = pinned(new Vec<string>());
            vec.reserve(FEATURE_ALL.length);
            for (const item of FEATURE_ALL) vec.push(featureName(item));
            const closest = findClosestName(name, vec.all());
            if (closest !== null) {
              writeSuggestion(out, closest);
              return;
            }
          }
          return;
        }
        case TrimRequestErrorKind.UnknownNames: {
          const names = x.value;
          out.addText("compile.trim: unknown names ");
          const all = names.all();
          const count = all.length;
          for (let index = 0; index < all.length; index++) {
            const name = all[index];
            if (index > 0) {
              const separator = index + 1 === count ? letters(" and ") : letters(", ");
              out.add(separator);
            }
            writeQuoted(out, name);
          }
          writeValidNames(out);
          return;
        }
        case TrimRequestErrorKind.AllowedAndRemoved: {
          const name = x.value;
          out.addText("compile.trim: ");
          writeQuoted(out, bytesOf(trimFeatureName(name)));
          out.addText(" is listed in both allow and remove");
          return;
        }
        case TrimRequestErrorKind.UnknownLocale: {
          const tag = x.value;
          out.addText("compile.trim: this build of Bun has no data for the locale ");
          writeQuoted(out, tag);
          return;
        }
        case TrimRequestErrorKind.MissingFromTemplate: {
          const feature = x.value;
          out.addText("the Bun executable that this build starts from doesn't have ");
          out.addText(featureText(feature));
          out.addText(", which this executable needs");
          return;
        }
        case TrimRequestErrorKind.TemplateWithoutProgramFeature: {
          const feature = x.value;
          out.addText("a template keeps everything that a program can use, so it can't leave out ");
          out.addText(featureText(feature));
          return;
        }
      }
      unreachable();
    }
    case TrimErrorKind.Unsupported: {
      const reason = self.value;
      out.addText("this build of Bun doesn't support --trim (");
      out.addText(FromFrom(reason));
      out.push(ch(")"));
      return;
    }
    case TrimErrorKind.Internal: {
      const error = self.value;
      out.addText("--trim failed (");
      out.addText(trimInternalErrorName(error));
      out.addText("). This is a bug in Bun, please report it");
      return;
    }
  }
}

export function trimErrorFromTrimRequestError(error: TrimRequestError): TrimError {
  return { kind: TrimErrorKind.Request, value: error };
}

export function trimErrorFromUnsupportedReason(reason: UnsupportedReason): TrimError {
  return { kind: TrimErrorKind.Unsupported, value: reason };
}

export function trimErrorFromTrimInternalError(error: TrimInternalError): TrimError {
  return { kind: TrimErrorKind.Internal, value: error };
}

function trimErrorFromExeFormatErrorError(error: ExeFormatErrorError): TrimError {
  "use inline";
  return { kind: TrimErrorKind.Internal, value: { kind: TrimInternalErrorKind.Format, value: error } };
}

function writeQuoted(out: Pinned<Buf>, name: Bytes): void {
  "use inline";
  out.push(ch('"'));
  out.add(name);
  out.push(ch('"'));
}

function editDistance(a: Bytes, b: Bytes): usize {
  const end = b.length + 1;
  const row = pinned(new Vec<usize>());
  row.reserve(end);
  for (let item = 0; item < end; item++) row.push(item);
  for (let i = 0; i < a.length; i++) {
    const from = a[i];
    let diagonal: usize = row.room[0];
    row.room[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      const to = b[j];
      const substituted = diagonal + bitOf(!isSameLetter(from, to));
      diagonal = row.room[j + 1];
      row.room[j + 1] = Math.min(Math.min(substituted, diagonal + 1), row.room[j] + 1);
    }
  }
  return row.room[b.length];
}

function findClosestName(name: Bytes, validNames: Lasting<string[]>): string | null {
  let best: [usize, string] | null = null;
  let top: usize | null = null;
  for (const validName of validNames) {
    const distance = editDistance(name, bytesOf(validName));
    if (top === null || orderOf(distance, top) < 0) {
      best = [distance, validName];
      top = distance;
    }
  }
  if (best === null) return null;
  const [distance, closest] = best;
  return distance <= Math.max(Math.trunc(name.length / 3), 1) ? closest : null;
}

function writeSuggestion(out: Pinned<Buf>, closest: string): void {
  "use inline";
  out.addText(". Did you mean ");
  writeQuoted(out, bytesOf(closest));
  out.push(ch("?"));
}

function writeValidNames(out: Pinned<Buf>): void {
  out.addText(". Valid names are ");
  for (let index = 0; index < TRIM_FEATURE_ALL.length; index++) {
    const feature = TRIM_FEATURE_ALL[index];
    if (index > 0) out.addShort(0x202cn, 2);
    writeQuoted(out, bytesOf(trimFeatureName(feature)));
  }
}

export class ThrownTrimError {
  constructor(readonly error: TrimError) {}
}

export class ThrownTrimInternalError {
  constructor(readonly error: TrimInternalError) {}
}

export class ThrownTrimRequestError {
  constructor(readonly error: TrimRequestError) {}
}

export function viaExeFormatError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownExeFormatErrorError)) throw e;
    throw new ThrownTrimError(trimErrorFromExeFormatErrorError(e.error));
  }
}

export function viaTrimInternalError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownTrimInternalError)) throw e;
    throw new ThrownTrimError(trimErrorFromTrimInternalError(e.error));
  }
}
