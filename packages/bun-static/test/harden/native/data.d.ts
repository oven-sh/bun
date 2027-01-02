export const SETTLED_ZONES: string[];
export function reseed(a: number, b: number): void;
export function below(limit: number): number;
export function pick<T>(list: readonly T[]): T;
export function times<T>(count: number, make: (n: number) => T): T[];
export function patternText(depth?: number, mayLoop?: boolean): string;
