"use on demand";
import { type AstRef, refInnerIndex } from "./index.ts";
import type { AstSymbol } from "./symbol.ts";

export function i32IntoIndexInt(self: i32): u32 {
  return self >>> 0;
}

export function u32IntoIndexInt(self: u32): u32 {
  return self;
}

export function usizeIntoIndexInt(self: usize): u32 {
  return self >>> 0;
}

/**
 * In some parts of Bun, we have many different IDs pointing to different things.
 * It's easy for them to get mixed up, so we use this type to make sure we don't.
 */
export type Index = u32;

/**
 * if you are within the parser, use p.isSourceRuntime() instead, as the
 * runtime index (0) is used as the id for single-file transforms.
 */
export function indexIsRuntime(self: Index): boolean {
  return self === INDEX_RUNTIME;
}

export const INDEX_INVALID: Index = 0xffffffff;

export const INDEX_RUNTIME: Index = 0;

export const INDEX_BAKE_SERVER_DATA: Index = 1;

export const INDEX_BAKE_CLIENT_DATA: Index = 2;

export function indexPart(num: u32): Index {
  return u32IntoIndexInt(num);
}

export function indexInit<N extends number>(num: N): Index {
  return num;
}

export function indexIsValid(self: Index): boolean {
  return self !== INDEX_INVALID;
}

export function indexIsInvalid(self: Index): boolean {
  return !indexIsValid(self);
}

export function indexDefault(): Index {
  return INDEX_INVALID;
}

function getSymbol(self: Lasting<Pinned<AstSymbol>[]>, r: AstRef): Pinned<AstSymbol> {
  return self[refInnerIndex(r)];
}

export function refGetSymbol(self: AstRef, symbolTable: Lasting<Pinned<AstSymbol>[]>): Pinned<AstSymbol> {
  return getSymbol(symbolTable, self);
}
