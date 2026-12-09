import type { Exact, Value, int32 } from "bun";

export type Pos = Value<{ line: int32; column: int32 }>;
export type Mark = Exact<{ at: Pos }>;
export const origin: Pos = { line: 11, column: 12 };
export const pair: Value<[number, number]> = [1, 2];
export const span: Value<{ start: Pos }> = { start: { line: 3, column: 4 } };
export const mark: Mark = { at: { line: 5, column: 6 } };
