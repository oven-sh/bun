// The part of the host that Dough programs use, for `tsc`.
declare module "bun:jsc" {
  export function drainMicrotasks(): void;
  export function heapSize(): number;
}
declare module "node:fs" {
  export class Dirent {
    name: string;
    isFIFO(): boolean;
    isCharacterDevice(): boolean;
    isDirectory(): boolean;
    isBlockDevice(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
    isSocket(): boolean;
  }
  export class Stats {
    dev: number;
    mode: number;
    nlink: number;
    uid: number;
    gid: number;
    rdev: number;
    blksize: number;
    ino: number;
    size: number;
    blocks: number;
    atimeMs: number;
    mtimeMs: number;
    ctimeMs: number;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function readFileSync(path: string): Uint8Array;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function existsSync(path: string): boolean;
  export function openSync(path: string, flags: number, mode?: number): number;
  export function closeSync(fd: number): void;
  export function readSync(fd: number, into: Uint8Array, offset: number, length: number, position: number | null): number;
  export function writeSync(fd: number, from: Uint8Array, offset: number, length: number, position: number | null): number;
  export function ftruncateSync(fd: number, length: number): void;
  export function fsyncSync(fd: number): void;
  export function statSync(path: string, options: { throwIfNoEntry: boolean }): Stats | undefined;
  export function lstatSync(path: string, options: { throwIfNoEntry: boolean }): Stats | undefined;
  export function fstatSync(fd: number): Stats;
  export function accessSync(path: string, mode: number): void;
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function mkdirSync(path: string, mode: number): void;
  export function rmdirSync(path: string): void;
  export function unlinkSync(path: string): void;
  export function chmodSync(path: string, mode: number): void;
  export function utimesSync(path: string, read: number, written: number): void;
  export function renameSync(from: string, to: string): void;
  export function linkSync(from: string, to: string): void;
  export function symlinkSync(target: string, path: string): void;
  export function readlinkSync(path: string): string;
  export function realpathSync(path: string): string;
}
declare module "node:tty" {
  export function isatty(fd: number): boolean;
}
declare module "node:util" {
  export function getSystemErrorMap(): Map<number, [string, string]>;
}
declare module "bun:ffi" {
  export function dlopen(path: string, symbols: object): { symbols: any };
  export const read: { i32(at: number, offset: number): number };
  export function cc(options: object): { symbols: Record<string, (...args: unknown[]) => number | bigint> };
  export function ptr(a: ArrayBufferView): number;
}
interface ImportMeta {
  dir: string;
}
declare module "*.js" {
  const text: string;
  export default text;
}
declare module "*.txt" {
  const text: string;
  export default text;
}
/** What `node:fs` throws. */
interface SystemError extends Error {
  code: string;
  errno: number;
  syscall: string;
  path: string | undefined;
  dest: string | undefined;
}
declare const process: {
  arch: string;
  platform: string;
  argv: string[];
  exit(code: number): never;
  cwd(): string;
  chdir(path: string): void;
  on(signal: number, listener: () => void): void;
  off(signal: number, listener: () => void): void;
  env: Record<string, string | undefined>;
  stdout: { write(text: string): boolean; columns: number | undefined; rows: number | undefined };
  stderr: { write(text: string): boolean; columns: number | undefined; rows: number | undefined };
};
declare const console: { log(...args: unknown[]): void; error(...args: unknown[]): void };
declare const performance: { now(): number };
declare function setTimeout(run: () => void, delay?: number): unknown;
declare class TextEncoder {
  encode(text: string): Uint8Array;
  encodeInto(text: string, into: Uint8Array): { read: number; written: number };
}
declare class TextDecoder {
  constructor(label: "utf-8", options: { fatal?: true; ignoreBOM: true });
  decode(bytes: Uint8Array): string;
}
declare const crypto: { getRandomValues(into: Uint8Array): void };
declare module "node:worker_threads" {
  export const BroadcastChannel: any, MessageChannel: any, receiveMessageOnPort: any, isMainThread: boolean, threadId: number, Worker: any, workerData: any;
  export type MessagePort = any;
  export type Worker = any;
}
