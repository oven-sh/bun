/// <reference lib="es2022" />

/**
 * Shared types of a seed library: identifiers, records, results and the small
 * helpers that narrow them. The classes live in shapes.ts, the logic in service.ts.
 */
import type { Plot } from "./shapes";

declare const brand: unique symbol;

/** A primitive that cannot be mixed up with another one of the same kind. */
export type Brand<T, Name extends string> = T & { readonly [brand]: Name };

export type SeedId = Brand<string, "SeedId">;
export type MemberId = Brand<number, "MemberId">;
export type Month = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12;
export type Family = "legume" | "brassica" | "allium" | "cucurbit" | "aster";
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export interface Entity<Id = string> {
  readonly id: Id;
  readonly createdAt: Date;
}

export interface Tagged {
  tags?: readonly string[];
}

export interface Seed extends Entity<SeedId>, Tagged {
  name: string;
  family: Family;
  /** First and last month in which the seed may be sown. */
  sow: readonly [from: Month, to: Month];
  grams: number;
  stock: number;
  notes?: string | null;
}

export interface Member extends Entity<MemberId> {
  email: `${string}@${string}`;
  plot?: Plot;
  settings: {
    newsletter: boolean;
    reminders: { daysBefore: number; channels: Array<"mail" | "post"> };
  };
}

// The two declarations below merge into one interface.
export interface Logger {
  (message: string, ...details: unknown[]): void;
  level: LogLevel;
}
export interface Logger {
  child(scope: string): Logger;
}

export interface Factory<T, Args extends unknown[] = []> {
  new (...args: Args): T;
  readonly prototype: T;
}

export interface Dictionary<T> {
  [key: string]: T | undefined;
}

export interface EventMap {
  "seed:added": { seed: Seed };
  "seed:lent": { seed: SeedId; member: MemberId; grams: number };
  "seed:returned": { seed: SeedId; member: MemberId };
}

export type Loan =
  | { status: "reserved"; seed: SeedId; until: Date }
  | { status: "lent"; seed: SeedId; member: MemberId; grams: number }
  | { status: "returned"; seed: SeedId; member: MemberId; harvested: bigint }
  | { status: "lost"; seed: SeedId; reason?: string };

export type Ok<T> = { ok: true; value: T };
export type Err<E> = { ok: false; error: E };
export type Result<T, E extends Error = Error> = Ok<T> | Err<E>;

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const SPACING: Readonly<Record<Family, { row: number; plant: number }>> = {
  legume: { row: 45, plant: 15 },
  brassica: { row: 60, plant: 45 },
  allium: { row: 30, plant: 10 },
  cucurbit: { row: 120, plant: 90 },
  aster: { row: 30, plant: 25 },
};

export type Predicate<T> = (value: T, index: number) => boolean;
export type Comparator<T> = (a: T, b: T) => number;
export type AbstractClass<T = object> = abstract new (...args: never[]) => T;
export type Pair<A, B = A> = [first: A, second?: B];
export type NonEmpty<T> = [T, ...T[]];
export type Span = [number, number?];
export type Append<T extends unknown[], U> = [...T, U];

export type Mutable<T> = { -readonly [K in keyof T]: T[K] };
export type Complete<T> = { [K in keyof T]-?: NonNullable<T[K]> };
export type DeepPartial<T> = T extends Function | Date
  ? T
  : T extends ReadonlyArray<infer Item>
    ? ReadonlyArray<DeepPartial<Item>>
    : T extends object
      ? { [K in keyof T]?: DeepPartial<T[K]> }
      : T;
export type KeysOfType<T, V> = { [K in keyof T]-?: T[K] extends V ? K : never }[keyof T];
export type Getters<T> = { [K in keyof T & string as `get${Capitalize<K>}`]: () => T[K] };
export type Unwrap<T> = T extends Promise<infer U> ? Unwrap<U> : T extends Result<infer V> ? V : T;
export type Status<T extends Loan["status"]> = Extract<Loan, { status: T }>;
export type EventName = keyof EventMap;
export type Scope<T extends string> = T extends `${infer Head}:${string}` ? Head : never;
export type Split<S extends string, Sep extends string> = S extends `${infer Head}${Sep}${infer Tail}`
  ? [Head, ...Split<Tail, Sep>]
  : [S];
export type PlotModule = typeof import("./shapes");
export type Area = import("./shapes").Plot["area"];

export type Draft = Omit<Mutable<Seed>, "id" | "createdAt"> & Partial<Pick<Seed, "id">>;
export type Handlers = { [Name in EventName]?: (event: EventMap[Name]) => void | Promise<void> };

export declare namespace Wire {
  /** What a record looks like once it went through JSON. */
  type Encoded<T> = { [K in keyof T]: T[K] extends Date | bigint ? string : T[K] };
  interface Page<T> {
    items: Encoded<T>[];
    next: string | null;
  }
}

declare global {
  interface ReadonlyArray<T> {
    /** Provided by the host application. */
    sample?(): T | undefined;
  }
  var SEED_LIBRARY_BUILD: string | undefined;
}

export const seedId = (text: string) => text.toLowerCase() as SeedId;
export const memberId = (value: number) => value as unknown as MemberId;
export const firstScope: Scope<EventName> = "seed";
export const pathParts: Split<"shelf/drawer/packet", "/"> = ["shelf", "drawer", "packet"];

export function ok<T>(value: T): Ok<T> {
  return { ok: true, value };
}

export function err<E extends Error>(error: E): Err<E> {
  return { ok: false, error };
}

export function isDefined<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

export function isFamily(value: unknown): value is Family {
  return typeof value === "string" && value in SPACING;
}

export function isStatus<S extends Loan["status"]>(status: S) {
  return (loan: Loan): loan is Status<S> => loan.status === status;
}

export function assert(condition: unknown, message = "Assertion failed"): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

export function assertMonth(value: number): asserts value is Month {
  assert(Number.isInteger(value) && value >= 1 && value <= 12, `Not a month: ${value}`);
}

export function unreachable(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`);
}

/**
 * Reads a date from whatever the forms and the old exports hand over.
 * @param input a timestamp, an ISO string, or the year when a month follows
 * @example toDate(2024, 5)
 */
export function toDate(input: number | string): Date;
export function toDate(year: number, month: Month, day?: number): Date;
export function toDate(input: number | string, month?: Month, day = 1): Date {
  if (month !== undefined && typeof input === "number") {
    return new Date(Date.UTC(input, month - 1, day));
  }
  return new Date(input);
}

export function pluck<T, K extends keyof T>(items: readonly T[], key: K): T[K][] {
  return items.map((item) => item[key]);
}

export function getters<T extends object>(source: T): Getters<T> {
  const entries = Object.entries(source).map(([key, value]): [string, () => unknown] => [
    `get${key[0].toUpperCase()}${key.slice(1)}`,
    () => value,
  ]);
  return Object.fromEntries(entries) as Getters<T>;
}

export function groupBy<T, K extends PropertyKey>(items: Iterable<T>, keyOf: (item: T) => K) {
  const groups = {} as Partial<Record<K, NonEmpty<T>>>;
  for (const item of items) {
    const key = keyOf(item);
    const group = groups[key];
    if (group) {
      group.push(item);
    } else {
      groups[key] = [item];
    }
  }
  return groups;
}

export function by<T>(...keys: KeysOfType<T, string | number>[]): Comparator<T> {
  return (a, b) => {
    for (const key of keys) {
      if (a[key] !== b[key]) {
        return a[key] < b[key] ? -1 : 1;
      }
    }
    return 0;
  };
}

export function describeLoan(loan: Loan): string {
  switch (loan.status) {
    case "reserved":
      return `${loan.seed} is held until ${loan.until.toISOString().slice(0, 10)}`;
    case "lent":
      return `${loan.grams} g of ${loan.seed} went to member ${loan.member}`;
    case "returned":
      return `${loan.harvested} seeds came back`;
    case "lost":
      return loan.reason ?? "lost without a reason";
    default:
      return unreachable(loan);
  }
}

export function describeValue(value: Json | Date | (() => Json)): string {
  if (typeof value === "function") return describeValue(value());
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return `[${value.map(describeValue).join(", ")}]`;
  if (value !== null && typeof value === "object") {
    return "name" in value ? String(value.name) : `{${Object.keys(value).length} keys}`;
  }
  return String(value);
}

export function withoutEmpty<T extends object>(source: T): Partial<T> {
  const copy: Partial<T> = { ...source };
  for (const key in copy) {
    if (copy[key] === undefined || copy[key] === "") delete copy[key];
  }
  return copy;
}

export function bindAll<T extends object>(this: T, ...names: KeysOfType<T, Function>[]): T {
  for (const name of names) {
    this[name] = (this[name] as Function).bind(this);
  }
  return this;
}
