"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import {
  type SignalCode as GlobalSignalCode,
  signalCodeDescription,
  signalCodeFromNumber,
  signalCodeName as globalSignalCodeName,
} from "../bun-core/global.ts";
import { ANSI_DIM, ANSI_RESET } from "../bun-output-tags/index.ts";

/** A platform signal number; any `u8` is valid (RT signals). Names live in `SignalCode`. */
export type SignalCode = u8;

export const SIGNAL_CODE_SIGINT: SignalCode = 2;
export const SIGNAL_CODE_SIGKILL: SignalCode = 9;

/** `null` when this platform has no name for this number (RT signals, macOS SIGEMT, 0). */
export function signalCodeNamed(self: SignalCode): GlobalSignalCode | null {
  "use inline";
  return signalCodeFromNumber(self);
}

export function signalCodeName(self: SignalCode): string | null {
  const signalCode = signalCodeNamed(self);
  return signalCode !== null ? globalSignalCodeName(signalCode) : null;
}

/** The shell convention for a signal death: https://tldp.org/LDP/abs/html/exitcodes.html */
export function signalCodeToExitCode(self: SignalCode): u8 {
  return (128 + self) & 255;
}

export function signalCodeFmt(self: SignalCode, enableAnsiColors: boolean): Fmt {
  return new Fmt(self, enableAnsiColors);
}

class Fmt implements Value {
  constructor(
    readonly signal: SignalCode,
    readonly enableAnsiColors: boolean,
  ) {}

  fmt(f: Formatter): true | null {
    const signal = this.signal;
    const code = signalCodeNamed(signal);
    if (code === null) {
      f.add(`code ${signal}`);
      return true;
    }
    const name = globalSignalCodeName(code);
    const desc = signalCodeDescription(code);
    if (this.enableAnsiColors) {
      f.add(`${name} ${ANSI_DIM}(${desc})${ANSI_RESET}`);
      return true;
    }
    f.add(`${name} (${desc})`);
    return true;
  }
}
