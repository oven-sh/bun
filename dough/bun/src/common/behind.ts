"use on demand";
import { Buf, utf8Of } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { Vec } from "../../rust/vec.ts";
import { PostToJs, type Posted } from "../event-loop/any-event-loop.ts";
import type { Cow } from "../model/alloc/borrow.ts";
import type { DynAny } from "../model/core/any.ts";
import { AsRef } from "../model/core/convert.ts";
import { Display, Write } from "../model/core/fmt.ts";
import { ticketPostToJsPost } from "../model/jsc/vm-handle.ts";
import type { Interner } from "../sema/atom.ts";
import type { Json } from "../sema/json.ts";
import type { FileInInArena } from "../sema/node.ts";
import { DynHost, type FileStamp, type ParseOptions, type ScriptKind } from "../sema/resolve.ts";
import type { CodeHost } from "../sema/resolve/code-host.ts";

export class DynCodeHostAsHost extends DynHost {
  constructor(readonly it: CodeHost) {
    super();
  }

  read(a: Bytes): Cow<Bytes, Pinned<Buf>> | null {
    return this.it.read(a);
  }

  readSource(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.readSource(a);
  }

  isSeenInPart(a: Bytes): boolean {
    return this.it.isSeenInPart(a);
  }

  readPartSeenByEveryFile(a: Bytes): Cow<Bytes, Pinned<Buf>> {
    return this.it.readPartSeenByEveryFile(a);
  }

  isSeenByEveryFile(a: Bytes, b: u32): boolean {
    return this.it.isSeenByEveryFile(a, b);
  }

  origin(a: Bytes): usize {
    return this.it.origin(a);
  }

  takeUnreadable(): Pinned<Vec<Pinned<Buf>>> {
    return this.it.takeUnreadable();
  }

  fileStamp(a: Bytes): FileStamp | null {
    return this.it.fileStamp(a);
  }

  isFile(a: Bytes): boolean {
    return this.it.isFile(a);
  }

  isDir(a: Bytes): boolean {
    return this.it.isDir(a);
  }

  realpath(a: Bytes): Pinned<Buf> {
    return this.it.realpath(a);
  }

  listDir(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.listDir(a);
  }

  entries(a: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] {
    return this.it.entries(a);
  }

  isCaseSensitive(): boolean {
    return this.it.isCaseSensitive();
  }

  scriptKind(a: Bytes): ScriptKind | null {
    return this.it.scriptKind(a);
  }

  extraFileExtensions(): Lasting<[Pinned<Buf>, ScriptKind][]> {
    return this.it.extraFileExtensions();
  }

  scriptsOfPage(a: Bytes): Pinned<Vec<Pinned<Buf>>> {
    return this.it.scriptsOfPage(a);
  }

  parse(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> {
    return this.it.parse(b, c, d, e);
  }

  parseTopLevel(b: Bytes, c: Bytes, d: Pinned<Interner>, e: ParseOptions): Pinned<FileInInArena> | null {
    return this.it.parseTopLevel(b, c, d, e);
  }

  parsePackageJson(b: Bytes): Json | null {
    return this.it.parsePackageJson(b);
  }

  extendedConfig(a: Bytes): DynAny | null {
    return this.it.extendedConfig(a);
  }

  cacheExtendedConfig(a: Bytes, b: () => DynAny): void {
    this.it.cacheExtendedConfig(a, b);
  }

  sharedPaths(a: Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>>): Pinned<Vec<[Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>]>> {
    return this.it.sharedPaths(a);
  }

  parallel(a: usize, b: (a: usize) => void): void {
    this.it.parallel(a, b);
  }

  parallelWhile(a: usize, b: (a: usize) => void, c: () => void): void {
    this.it.parallelWhile(a, b, c);
  }

  runRegionsInline(a: () => void): void {
    this.it.runRegionsInline(a);
  }

  isSingleThreaded(): boolean {
    return this.it.isSingleThreaded();
  }

  endsTheProcess(a: boolean): boolean {
    return this.it.endsTheProcess(a);
  }

  helpersNow(): usize | null {
    return this.it.helpersNow();
  }

  withHelpers(a: usize, b: usize, c: (a: usize) => void): void {
    this.it.withHelpers(a, b, c);
  }

  loaded(): void {
    this.it.loaded();
  }

  threads(): usize {
    return this.it.threads();
  }

  logStepsOfLoad(): ((a: string) => void) | null {
    return this.it.logStepsOfLoad();
  }

  ioPool(): true | null {
    return this.it.ioPool();
  }
}

export class FormatterAsWrite_2 extends Write {
  constructor(readonly it: Formatter) {
    super();
  }

  writeStr(a: string): true | null {
    this.it.add(a);
    return true;
  }

  writeChar(a: u32): true | null {
    this.it.add(utf8Of(a));
    return true;
  }

  writeFmt(a: string): true | null {
    this.it.add(a);
    return true;
  }
}

export class StrAsDisplay extends Display {
  constructor(readonly it: Aim<string>) {
    super();
  }

  fmt(a: Formatter): true | null {
    a.pad(aimed(this.it));
    return true;
  }
}

export class StringAsWrite_2 extends Write {
  constructor(readonly it: Aim<string>) {
    super();
  }

  writeStr(a: string): true | null {
    aim<string>(this.it, aimed<string>(this.it) + a);
    return true;
  }

  writeChar(a: u32): true | null {
    aim<string>(this.it, aimed<string>(this.it) + utf8Of(a));
    return true;
  }

  writeFmt(a: string): true | null {
    aim<string>(this.it, aimed<string>(this.it) + a);
    return true;
  }
}

export class TicketAsPostToJs extends PostToJs {
  post(a: () => void): Posted<() => void> {
    return ticketPostToJsPost(a);
  }
}

export class VecU8AsAsRef extends AsRef {
  constructor(readonly it: Pinned<Buf>) {
    super();
  }

  asRef(): Bytes {
    return this.it.bytes();
  }
}
