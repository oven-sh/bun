// Why a parse ends early. What there is to say about it is in the log.
import { stackGuard } from "dough";

export const enum Failure {
  SyntaxError,
  StackOverflow,
  Backtrack,
  MacroFailed,
  UTF8Fail,
  OutOfMemory,
  UnexpectedSyntax,
  ParserError,
  ModuleNotFound,
  WriteFailed,
}

const NAMES =
  "SyntaxError StackOverflow Backtrack MacroFailed UTF8Fail OutOfMemory UnexpectedSyntax ParserError ModuleNotFound WriteFailed".split(" ");
export const nameOfFailure = (failure: Failure): string => NAMES[failure];

export class ThrownFailure {
  constructor(readonly error: Failure) {}
}

export function attemptFailure<T>(run: () => T): T | ThrownFailure {
  try {
    return run();
  } catch (e) {
    if (e instanceof ThrownFailure) return e;
    throw e;
  }
}

export function hasStack(): boolean {
  try {
    stackGuard();
    return true;
  } catch {
    return false;
  }
}
