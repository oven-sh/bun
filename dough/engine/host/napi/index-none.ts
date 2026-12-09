"use dough";
// What a build without foreign code has instead of index.ts
import { JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { errorWithCode } from "../system.ts";

export function loadAddon(module: JSObject, exports: JS, path: string): JS {
  throw errorWithCode(realm.errorProto, "ERR_DLOPEN_FAILED", path + ": native addons are not supported");
}

export function heedPreloaded(): void {}
export function offerNames(): void {}
export function putOffNames(): void {}
export function exposeAddons(all: JSObject): void {}
export const isExitOfAddons = (hadWorkers: boolean): boolean => false;
export function exitAsAddonsExpect(code: u8, hadWorkers: boolean): void {}
export function unloadAddons(isHeapEnding: boolean): void {}
export const isInAddon = (): boolean => false;
export const countOfSharedFunctions = (): JS => 0;
export const filesOfC = { areLoaded: false };
export const registeredBy = (library: u64, start: () => void): u64[] => [];
export const executeAll = (modules: u64[], library: u64): JS => undefined;

export class EnvOfFile {
  readonly address: u64 = 0n;

  constructor(path: string, version: u64) {}

  inScope(call: (handleOf: (v: JS) => u64) => u64, convert: ((result: u64) => JS) | null): JS {
    return undefined;
  }

  callback(name: string, code: u64): JS {
    return undefined;
  }

  initialize(f: u64): JS {
    return undefined;
  }
}
