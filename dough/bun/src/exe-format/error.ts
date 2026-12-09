"use on demand";
import { FromFrom as ImageFromFrom, type ImageError, ThrownImageError } from "./image.ts";
import { FromFrom as MachoFromFrom, type MachoError, ThrownMachoError } from "./macho.ts";
import { FromFrom as PeFromFrom, type PeError, ThrownPeError } from "./pe.ts";

export function errorFromImageError(source: ImageError): ExeFormatErrorError {
  return { kind: ErrorKind.Image, value: source };
}

export function errorFromMachoError(source: MachoError): ExeFormatErrorError {
  return { kind: ErrorKind.Macho, value: source };
}

export function errorFromPeError(source: PeError): ExeFormatErrorError {
  return { kind: ErrorKind.Pe, value: source };
}

export const enum ErrorKind {
  Io,
  Macho,
  Image,
  Pe,
}
export type ExeFormatErrorError =
  | { readonly kind: ErrorKind.Io; readonly value: true }
  | { readonly kind: ErrorKind.Macho; readonly value: MachoError }
  | { readonly kind: ErrorKind.Image; readonly value: ImageError }
  | { readonly kind: ErrorKind.Pe; readonly value: PeError };

export function errorFromTrue(e: true): ExeFormatErrorError {
  return { kind: ErrorKind.Io, value: e };
}

export function errorName(self: ExeFormatErrorError): string {
  switch (self.kind) {
    case ErrorKind.Io:
      return "Io";
    case ErrorKind.Macho:
      return MachoFromFrom(self.value);
    case ErrorKind.Image:
      return ImageFromFrom(self.value);
    case ErrorKind.Pe:
      return PeFromFrom(self.value);
  }
}

export class ThrownExeFormatErrorError {
  constructor(readonly error: ExeFormatErrorError) {}
}

export function viaPeError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownPeError)) throw e;
    throw new ThrownExeFormatErrorError(errorFromPeError(e.error));
  }
}

export function viaMachoError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownMachoError)) throw e;
    throw new ThrownExeFormatErrorError(errorFromMachoError(e.error));
  }
}

export function viaImageError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownImageError)) throw e;
    throw new ThrownExeFormatErrorError(errorFromImageError(e.error));
  }
}
