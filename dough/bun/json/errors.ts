export const enum Error {
  StackOverflow,
  SyntaxError,
  ParserError,
  UTF8Fail,
  /**
   * The input's narrow encoding cannot hold the result (a Latin-1 XML
   * document with a character reference above U+00FF); parse it again
   * as UTF-8.
   */
  NeedsWiderEncoding,
  UnexpectedSyntax,
  JSONStringsMustUseDoubleQuotes,
  Alloc,
}

export class ThrownError {
  constructor(readonly error: Error) {}
}

export function attemptError<T>(run: () => T): T | ThrownError {
  try {
    return run();
  } catch (e) {
    if (e instanceof ThrownError) return e;
    throw e;
  }
}
