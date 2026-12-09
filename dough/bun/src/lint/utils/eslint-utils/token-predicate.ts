"use on demand";
"use among threads";
import type { TokensToken } from "../../tokens/index.ts";

/** eslint-utils' `isArrowToken`: whether `token` is the punctuator `=>`. */
export function isArrowToken(token: TokensToken): boolean {
  return token.isPunctuator("=>");
}

/** eslint-utils' `isClosingBraceToken`: whether `token` is the punctuator `}`. */
export function isClosingBraceToken(token: TokensToken): boolean {
  return token.isPunctuator("}");
}

/** eslint-utils' `isClosingParenToken`: whether `token` is the punctuator `)`. */
export function isClosingParenToken(token: TokensToken): boolean {
  return token.isPunctuator(")");
}

/** eslint-utils' `isCommaToken`: whether `token` is the punctuator `,`. */
export function isCommaToken(token: TokensToken): boolean {
  return token.isPunctuator(",");
}

/** eslint-utils' `isOpeningBraceToken`: whether `token` is the punctuator `{`. */
export function isOpeningBraceToken(token: TokensToken): boolean {
  return token.isPunctuator("{");
}

/** eslint-utils' `isOpeningBracketToken`: whether `token` is the punctuator `[`. */
export function isOpeningBracketToken(token: TokensToken): boolean {
  return token.isPunctuator("[");
}

/** eslint-utils' `isOpeningParenToken`: whether `token` is the punctuator `(`. */
export function isOpeningParenToken(token: TokensToken): boolean {
  return token.isPunctuator("(");
}

/** eslint-utils' `isSemicolonToken`: whether `token` is the punctuator `;`. */
export function isSemicolonToken(token: TokensToken): boolean {
  return token.isPunctuator(";");
}

/** eslint-utils' `isNotClosingParenToken`. */
export function isNotClosingParenToken(token: TokensToken): boolean {
  return !isClosingParenToken(token);
}
