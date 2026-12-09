"use on demand";
import { ArgError, ThrownArgError } from "./streaming.ts";

export const enum ClapErrorError {
  DoesntTakeValue,
  MissingValue,
  InvalidArgument,
}

export function errorName(self: ClapErrorError): string {
  "use inline";
  switch (self) {
    case ClapErrorError.DoesntTakeValue:
      return "DoesntTakeValue";
    case ClapErrorError.MissingValue:
      return "MissingValue";
    default:
      return "InvalidArgument";
  }
}

function errorFrom(e: ArgError): ClapErrorError {
  "use inline";
  switch (e) {
    case ArgError.DoesntTakeValue:
      return ClapErrorError.DoesntTakeValue;
    case ArgError.MissingValue:
      return ClapErrorError.MissingValue;
    default:
      return ClapErrorError.InvalidArgument;
  }
}

export class ThrownClapErrorError {
  constructor(readonly error: ClapErrorError) {}
}

export function viaArgError<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownArgError)) throw e;
    throw new ThrownClapErrorError(errorFrom(e.error));
  }
}
