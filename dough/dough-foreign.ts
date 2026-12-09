// As TypeScript there is no foreign code.
const none = (): never => {
  throw new Error("There is no foreign code");
};
export const mayBeForeign = (): boolean => false;
export const foreignPlace = (which: Int<0, 5>): u64 => none();
export const answerWith = (how: Own<(who: u64, registers: u64, stack: u64) => u64>): void => none();
export const callForeign = (address: u64, words: BigUint64Array, how: Int<0, 3>): u64 => none();
export const expectNames = (how: Own<(word: u64) => void>): void => none();
export const callForeignWith = (address: u64, a: u64, b: u64, c: u64, d: u64): u64 => none();
export const callLeaf = (address: u64, a: u64, b: u64, c: u64, d: u64): u64 => none();
export const callWords = (address: u64, a: u64, b: u64, c: u64, d: u64): u64 => none();
export const callReals = (address: u64, a: u64, b: u64): u64 => none();
export const linger = (bell: u32): void => none();
export const foreignView = (address: u64, length: usize): View<Uint8Array> => none();
export const foreignBytes = (address: u64, length: usize): Uint8Array => none();
export const forgetForeign = (bytes: Own<Uint8Array>): void => none();
