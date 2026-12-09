"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Records } from "../../rust/records.ts";
import { Vec } from "../../rust/vec.ts";
import { u64 } from "dough";
import type { Log } from "../ast/index.ts";
import type { Fd } from "../bun-core/util.ts";
import type { InstallErrorError } from "../install/error.ts";
import type { Node, ThrownMacroFailure } from "../js-parser-jsc/macro.ts";
import type { ErrorState } from "../jsc/bindgen.ts";
import type { BSSMapInner } from "../model/alloc.ts";
import type { DynAny_2 } from "../model/core/any.ts";
import type { ParseError } from "../parsers/yaml.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { DirInfo } from "../resolver/dir-info.ts";
import type { Channel } from "../runtime/cli/test/parallel/channel.ts";
import type { ConfigError } from "../sema/config.ts";
import type { JSMySQLConnection } from "../sql-jsc/mysql/jsmy-sqlconnection.ts";
import type { Dir } from "../sys/dir.ts";
import type { SysErrorError } from "../sys/error.ts";
import type { Tmpfile } from "../sys/index.ts";

export class Room1U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 1>) {}
}

export class Room20U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 20>) {}
}

export class Room256Boolean implements Value {
  constructor(readonly all: Inline<Lasting<boolean[]>, 256>) {}
}

export class Room3U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 3>) {}
}

export class Room64U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 64>) {}
}

export class Room6U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 6>) {}
}

export class ThrownAddrParseError {
  constructor(readonly error: u8) {}
}

export class ThrownBindgenError {
  constructor(readonly error: ErrorState) {}
}

export class ThrownBool implements Value {
  constructor(readonly error: boolean) {}
}

export class ThrownBoxDynAny {
  constructor(readonly error: DynAny_2) {}
}

export class ThrownBoxDynError {
  constructor(readonly error: string) {}
}

export class ThrownBoxU8s {
  constructor(readonly error: Bytes) {}
}

export class ThrownDecodeHexError {
  constructor(readonly error: true) {}
}

export class ThrownDecodeUtf16Error {
  constructor(readonly error: u16) {}
}

export class ThrownExtSlotChannelChannel {
  constructor(readonly error: Channel) {}
}

export class ThrownFailed {
  constructor(readonly error: true) {}
}

export class ThrownFatal {
  constructor(readonly error: Pinned<Buf>) {}
}

export class ThrownFromVlqError implements Value {
  constructor(readonly error: true) {}
}

export class ThrownFutexTimeoutError {
  constructor(readonly error: true) {}
}

export class ThrownI32 implements Value {
  constructor(readonly error: i32) {}
}

export class ThrownInvalidCharacter {
  constructor(readonly error: true) {}
}

export class ThrownInvalidDate {
  constructor(readonly error: true) {}
}

export class ThrownInvalidOption implements Value {
  constructor(readonly error: true) {}
}

export class ThrownLocAndVecU8 {
  constructor(readonly error: [i32, Pinned<Buf>]) {}
}

export class ThrownLogAndInstallErrorError {
  constructor(readonly error: [Log, InstallErrorError]) {}
}

export class ThrownNameTooLong {
  constructor(readonly error: true) {}
}

export class ThrownNulError {
  constructor(readonly error: usize) {}
}

export class ThrownOptionNonNullBSSMapInnerDirInfo2048True {
  constructor(readonly error: Pinned<BSSMapInner<Pinned<DirInfo>>> | null) {}
}

export class ThrownOverflowError {
  constructor(readonly error: true) {}
}

export class ThrownPackageNameError {
  constructor(readonly error: true) {}
}

export class ThrownParseDataURLError {
  constructor(readonly error: true) {}
}

export class ThrownParseError {
  constructor(readonly error: true) {}
}

export class ThrownParsersYamlParseErrorAndUsize implements Value {
  constructor(readonly error: [ParseError, usize]) {}
}

export class ThrownPrintErr implements Value {
  constructor(readonly error: true) {}
}

export class ThrownRefPtrJSMySQLConnection {
  constructor(readonly error: Pinned<RefPtr<JSMySQLConnection>>) {}
}

export class ThrownSendErrorResultVecMacroNodeMacroFailure {
  constructor(readonly error: Pinned<Vec<Node>> | ThrownMacroFailure) {}
}

export class ThrownSourceTooLarge {
  constructor(readonly error: true) {}
}

export class ThrownSpawnSysErrorError {
  constructor(readonly error: true) {}
}

export class ThrownStopped {
  constructor(readonly error: true) {}
}

export class ThrownString {
  constructor(readonly error: string) {}
}

export class ThrownStringTooLong {
  constructor(readonly error: true) {}
}

export class ThrownSysErrorErrorAndTmpfileZStrDir {
  constructor(readonly error: [Pinned<SysErrorError>, Tmpfile<Bytes, Pinned<Dir>>]) {}
}

export class ThrownSysErrorErrorAndTmpfileZStrFd {
  constructor(readonly error: [Pinned<SysErrorError>, Tmpfile<Bytes, Fd>]) {}
}

export class ThrownSystemTimeError {
  constructor(readonly error: true) {}
}

export class ThrownU32 implements Value {
  constructor(readonly error: u32) {}
}

export class ThrownU64 implements Value {
  constructor(readonly error: u64) {}
}

export class ThrownUsageError {
  constructor(readonly error: Pinned<Buf>) {}
}

export class ThrownUsizeAndUsize implements Value {
  constructor(readonly error: [usize, usize]) {}
}

export class ThrownVecConfigError {
  constructor(readonly error: Pinned<Records<ConfigError>>) {}
}

export class ThrownVecU8 {
  constructor(readonly error: Pinned<Buf>) {}
}

export class ThrownVecU8AndUsize {
  constructor(readonly error: [Pinned<Buf>, usize]) {}
}
