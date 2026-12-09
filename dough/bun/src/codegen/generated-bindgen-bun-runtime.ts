"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../rust/core.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { subarray, u64 } from "dough";
import {
  Archive,
  BunTest,
  Bun__Bindgen__ActiveFixture__fromJS,
  Bun__Bindgen__Archive__fromJS,
  Bun__Bindgen__AroundHook__fromJS,
  Bun__Bindgen__DoneCallback__fromJS,
  Bun__Bindgen__ExpectAny__fromJS,
  Bun__Bindgen__ExpectAny__fromJSDirect,
  Bun__Bindgen__ExpectAny__isInstance,
  Bun__Bindgen__ExpectAnything__fromJS,
  Bun__Bindgen__ExpectAnything__isInstance,
  Bun__Bindgen__ExpectArrayContaining__fromJS,
  Bun__Bindgen__ExpectArrayContaining__isInstance,
  Bun__Bindgen__ExpectCloseTo__fromJS,
  Bun__Bindgen__ExpectCloseTo__isInstance,
  Bun__Bindgen__ExpectCustomAsymmetricMatcher__fromJS,
  Bun__Bindgen__ExpectDeferred__fromJS,
  Bun__Bindgen__ExpectMatcherUtils__fromJS,
  Bun__Bindgen__ExpectMatcherUtils__isInstance,
  Bun__Bindgen__ExpectObjectContaining__fromJS,
  Bun__Bindgen__ExpectObjectContaining__isInstance,
  Bun__Bindgen__ExpectStatic__fromJS,
  Bun__Bindgen__ExpectStatic__isInstance,
  Bun__Bindgen__ExpectStringContaining__fromJS,
  Bun__Bindgen__ExpectStringContaining__isInstance,
  Bun__Bindgen__ExpectStringMatching__fromJS,
  Bun__Bindgen__ExpectStringMatching__isInstance,
  Bun__Bindgen__ExpectTypeOf__isInstance,
  Bun__Bindgen__Expect__create,
  Bun__Bindgen__Expect__fromJS,
  Bun__Bindgen__Expect__isInstance,
  Bun__Bindgen__FileSystemRouter__isInstance,
  Bun__Bindgen__HTMLBundle__create,
  Bun__Bindgen__HTMLBundle__fromJS,
  Bun__Bindgen__MatchedRoute__isInstance,
  Bun__Bindgen__ScopeFunctions__fromJS,
  Bun__Bindgen__TLSOptions__fromJS,
  Bun__Bindgen__TestContext__fromJS,
  Bun__Bindgen__TestFixtures__fromJS,
  Bun__Bindgen__ViWait__fromJS,
  Bun__Bindgen__ZipEncoder__isInstance,
  Bun__Bindgen__ZipIndex__isInstance,
  Bun__Bindgen__ZipMember__isInstance,
  Bun__Bindgen__ZipReader__isInstance,
  Bun__Bindgen__ZipWriter__isInstance,
  Expect,
  ExpectMatcherContext,
  ExpectMatcherUtils,
  ExpectTypeOf,
  FileSystemRouter,
  HTMLBundle,
  JSFrameworkRouter,
  JSTranspiler,
  ParkedBuild,
  URLPattern,
  addEqualityTesters,
  adoptAsyncContext,
  annotate,
  askedByCompiledTestFile,
  assertions,
  callAsFunction,
  callMatcher,
  checkFramework,
  checkPolled,
  createEncoder,
  createMember,
  createWriter,
  deferHook,
  describeCheckerQueries,
  describeCodeGraph,
  exec,
  expect,
  expectGetState as getStateGetState,
  expectSetState as getStateSetState,
  fail,
  getCurrentTest,
  getDeinitCountForTesting,
  getState as testContextGetState,
  hasAssertions,
  isRestart,
  isRestarting,
  jest,
  jestFileGeneration,
  jestPrettyFormatIndent,
  jestPrettyFormatPrintChild,
  jestPrettyFormatPrinter,
  jsFnsHook,
  nodeTestMarkResult,
  onCleanup,
  onRejectPlugins,
  onRejectPreload,
  onRejectSetup,
  onResolvePlugins,
  onResolvePreload,
  onResolveSetup,
  onSettled,
  openIndex,
  openIndexSync,
  pass,
  poll,
  pollOnce,
  readIndex,
  readTar,
  readTarball,
  rejectWithThis,
  resetConfig,
  resolveComputedSpecifier,
  restartProcess,
  setConfig,
  setConfigPlugins,
  setDefaultTimeout,
  setPages,
  setState as testContextSetState,
  skip,
  soft,
  test,
  testContextAroundOnFulfilled as testRunnerTestContextAroundOnFulfilled,
  testContextAroundOnRejected as testRunnerTestContextAroundOnRejected,
  testContextAroundRun as run,
  testContextAroundSetUp as testRunnerTestContextAroundSetUp,
  testContextAroundTearDown as testRunnerTestContextAroundTearDown,
  testContextFixturesOnFulfilled as testRunnerTestContextFixturesOnFulfilled,
  testContextFixturesOnRejected as testRunnerTestContextFixturesOnRejected,
  testContextFixturesSetUp as testRunnerTestContextFixturesSetUp,
  testContextFixturesTearDown as testRunnerTestContextFixturesTearDown,
  toBe,
  toBeArray,
  toBeArrayOfSize,
  toBeBoolean,
  toBeCloseTo,
  toBeDate,
  toBeDefined,
  toBeEmpty,
  toBeEmptyObject,
  toBeEven,
  toBeFalse,
  toBeFalsy,
  toBeFinite,
  toBeFunction,
  toBeGreaterThan,
  toBeGreaterThanOrEqual,
  toBeInstanceOf,
  toBeInteger,
  toBeLessThan,
  toBeLessThanOrEqual,
  toBeNan,
  toBeNegative,
  toBeNil,
  toBeNull,
  toBeNumber,
  toBeObject,
  toBeOdd,
  toBeOneOf,
  toBePositive,
  toBeString,
  toBeSymbol,
  toBeTrue,
  toBeTruthy,
  toBeTypeOf,
  toBeUndefined,
  toBeValidDate,
  toBeWithin,
  toContain,
  toContainAllKeys,
  toContainAllValues,
  toContainAnyKeys,
  toContainAnyValues,
  toContainEqual,
  toContainKey,
  toContainKeys,
  toContainValue,
  toContainValues,
  toEndWith,
  toEqual,
  toEqualIgnoringWhitespace,
  toHaveBeenCalled,
  toHaveBeenCalledAfter,
  toHaveBeenCalledBefore,
  toHaveBeenCalledExactlyOnceWith,
  toHaveBeenCalledOnce,
  toHaveBeenCalledTimes,
  toHaveBeenCalledWith,
  toHaveBeenLastCalledWith,
  toHaveBeenNthCalledWith,
  toHaveLastResolvedWith,
  toHaveLastReturnedWith,
  toHaveLength,
  toHaveNthResolvedWith,
  toHaveNthReturnedWith,
  toHaveProperty,
  toHaveResolved,
  toHaveResolvedTimes,
  toHaveResolvedWith,
  toHaveReturned,
  toHaveReturnedTimes,
  toHaveReturnedWith,
  toInclude,
  toIncludeRepeated,
  toMatch,
  toMatchFileSnapshot,
  toMatchInlineSnapshot,
  toMatchObject,
  toMatchSnapshot,
  toSatisfy,
  toStartWith,
  toStrictEqual,
  toThrow,
  toThrowErrorMatchingInlineSnapshot,
  toThrowErrorMatchingSnapshot,
  useFixture,
  viWaitOnFulfilled as testRunnerViWaitOnFulfilled,
  viWaitOnRejected as testRunnerViWaitOnRejected,
  waitFor,
  waitUntil,
  writeTar,
} from "../ahead.ts";
import { ExternalShared } from "../bun-core/external-shared.ts";
import { ThrownJsError } from "../bun-core/global.ts";
import { CoreString, type Utf8Bytes } from "../bun-core/string/index.ts";
import { dropBindgenPinnedBytes } from "../common/members.ts";
import { ThrownBindgenError } from "../common/records.ts";
import {
  JS_LOCAL_NULL,
  JS_LOCAL_UNDEFINED,
  JsBytes,
  array,
  bool,
  constructorForClass,
  enumerationValue,
  errorIntoHostFnReturn,
  holdToDeclaredType,
  hostFnConstructReturn,
  hostFnReturn,
  hostFnReturn2,
  hostFnReturn3,
  hostFnReturn_ArchiveJsErrorFn,
  hostFnReturn_ExpectBindgenErrorFn,
  hostFnReturn_JsLocalJSValueBindgenErrorFn,
  hostFnReturn_UnitBindgenErrorFn,
  hostFnReturn_UnitJsErrorFn,
  hostFnReturn_UnitNeverFn,
  intoJsWrapper_Expect,
  jsWrapperCreateWithStructure,
  jsWrapperCreateWithStructure_Archive,
  jsWrapperCreateWithStructure_Expect,
  jsWrapperIntoValue,
  jsWrapperPayloadRef,
  jsWrapperToJs,
  pinnedBytesFromExtern,
  stringArray,
  stringOrJsBytesFromExtern,
  toJsAny_JsWrapperURLPattern2,
  toJsF64,
  toJsI32,
  toJsString,
  toJsU16,
  toJsU32,
  toJsU64,
  toJsUndefined,
  toJsUsize,
  toJsUtf8,
  utf8_String,
  utf8_VecU8,
} from "../jsc/bindgen.ts";
import { type ExternWithValue, adoptString } from "../jsc/bindgen/extern-types.ts";
import { WrapperGuard } from "../jsc/index.ts";
import { JSTYPE_JSPromise } from "../jsc/jstype.ts";
import { jsValueIsObject, jsValueIsStringLiteral } from "../jsc/jsvalue.ts";
import type { Blob } from "../jsc/webcore-types.ts";
import type { WTFStringImplStruct } from "../model/alloc.ts";
import {
  JsScopeWith,
  classRefFromExtern,
  classRefFromExtern2,
  createArray,
  internalFieldAt,
  setInternalFieldAt,
} from "../model/jsc/bindgen.ts";
import { externBytesGet, externVectorIntoVecWith, externVectorIntoVecWith2 } from "../model/jsc/bindgen/extern-types.ts";
import { toJsObject, toJsRecord } from "../model/jsc/bindgen/to-js.ts";
import { JSVALUE_ZERO, JSValue } from "../model/jsc/js-value.ts";
import { callFalseIsThrow } from "../model/jsc/top-exception-scope.ts";
import {
  abort,
  operatorNew,
  outOfMemory,
  rustPanic,
  segfault,
  segfaultHoldingThreadSuspendLock,
  stackOverflow,
  trap,
} from "../model/runtime/api/crash-handler-jsc.ts";
import type { Request } from "../model/runtime/webcore/request.ts";
import { RefPtr, refCountRcAssertValid_HTMLBundle2, refCountRcRef_HTMLBundle2 } from "../ptr/index.ts";
import {
  fastfail,
  getFeatureData,
  getMachOImageZeroOffset,
  panic,
  raiseIgnoringPanicHandler,
  rootError,
  segfaultInDll,
  stackTraceStartsAtSignedReturnAddress,
} from "../runtime/api/crash-handler-jsc.ts";
import { applyPatch, arrays, createPatch, diffObjectChars, hunks, lines, parsePatch, words } from "../runtime/api/diff-object.ts";
import type { MatchedRoute } from "../runtime/api/filesystem-router.ts";
import type { BuildArtifact } from "../runtime/api/jsbundler.ts";
import { ansi, html, react, render, setMaxMarkdownBlockBytesForTesting } from "../runtime/api/markdown-object.ts";
import { readTrimTable, trimExecutable } from "../runtime/api/trim-testing.ts";
import { parse, stringify } from "../runtime/api/xmlobject.ts";
import { orderedRemoveProbe } from "../runtime/linear-fifo-testing.ts";
import type { ZipEncoder, ZipIndex, ZipMember, ZipReader, ZipWriter } from "../runtime/node/node-zip-binding.ts";
import type { ServePlugins } from "../runtime/server/server-body.ts";
import { protocolVersionCode } from "../runtime/socket/sslconfig.ts";
import type { RefData } from "../runtime/test-runner/bun-test.ts";
import type { DoneCallback } from "../runtime/test-runner/done-callback.ts";
import { isInPreload } from "../runtime/test-runner/environment.ts";
import type {
  ExpectAny,
  ExpectAnything,
  ExpectArrayContaining,
  ExpectCloseTo,
  ExpectCustomAsymmetricMatcher,
  ExpectObjectContaining,
  ExpectStatic,
  ExpectStringContaining,
  ExpectStringMatching,
} from "../runtime/test-runner/expect.ts";
import type { ExpectDeferred } from "../runtime/test-runner/expect-deferred.ts";
import type { ScopeFunctions } from "../runtime/test-runner/scope-functions.ts";
import type { TestContext } from "../runtime/test-runner/test-context.ts";
import type { AroundHook } from "../runtime/test-runner/test-context-around.ts";
import type { ActiveFixture, TestFixtures } from "../runtime/test-runner/test-context-fixtures.ts";
import type { ViWait } from "../runtime/test-runner/vi-wait.ts";
import type { ImmediateObject } from "../runtime/timer/immediate-object.ts";
import type { TimeoutObject } from "../runtime/timer/timeout-object.ts";
import type { Response } from "../runtime/webcore/response.ts";

export function jsArchiveFromJs(value: JSValue): WrapperGuard<Archive> | null {
  "use inline";
  return WrapperGuard.new<Archive>(value, Bun__Bindgen__Archive__fromJS(value) as Archive | null);
}

export function Bun__Bindgen__ArchiveClass__construct(global: true | null, structure: unknown, data: JSValue, options: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Archive.withConstructor(data, options), ThrownJsError);
    return hostFnReturn_ArchiveJsErrorFn(result, value => {
      return jsWrapperIntoValue(jsWrapperCreateWithStructure_Archive(structure, value));
    });
  });
}

export function Bun__Bindgen__ArchivePrototype__blob(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<Archive>(this_).blob(), value => value);
  });
}

export function Bun__Bindgen__ArchivePrototype__bytes(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<Archive>(this_).bytes(), value => value);
  });
}

export function Bun__Bindgen__ArchivePrototype__extract(global: true | null, this_: unknown, path: JSValue, options: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<Archive>(this_).extract(path, options);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        if (value.jsType() === JSTYPE_JSPromise) return true;
        return false;
      },
      "Archive.extract",
      "Promise",
    );
  });
}

export function Bun__Bindgen__ArchivePrototype__files(global: true | null, this_: unknown, glob: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<Archive>(this_).files(glob);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ArchiveClass__write(global: true | null, path: JSValue, data: JSValue, options: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const data2 = data;
    const result = caught(() => Archive.write(path, data2, options), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        if (value.jsType() === JSTYPE_JSPromise) return true;
        return false;
      },
      "Archive.write",
      "Promise",
    );
  });
}

export const enum ReadTarSkip {
  /** `"none"` */
  None,
  /** `"all"` */
  All,
  /** `"odd"` */
  Odd,
  /** `"otherThanFiles"` */
  OtherThanFiles,
}

export class ReadTarOptions implements Value {
  constructor(
    readonly npm: boolean,
    readonly windows: boolean,
    readonly macos: boolean,
    readonly stream: boolean,
    readonly pieceSize: usize,
    readonly lateEnd: boolean,
    readonly skip: ReadTarSkip,
  ) {}

  static fromExtern(value: ExternReadTarOptions): ReadTarOptions {
    "use inline";
    return new ReadTarOptions(value.npm, value.windows, value.macos, value.stream, value.pieceSize, value.lateEnd, value.skip);
  }
}

export class ExternReadTarOptions implements Value {
  constructor(
    readonly npm: boolean,
    readonly windows: boolean,
    readonly macos: boolean,
    readonly stream: boolean,
    readonly pieceSize: usize,
    readonly lateEnd: boolean,
    readonly skip: ReadTarSkip,
  ) {}
}

export class WriteTarFile implements Value {
  constructor(
    readonly size: number,
    readonly given: usize,
    readonly perm: u32,
    readonly mtime: number,
  ) {}

  static fromExtern(value: ExternWriteTarFile): WriteTarFile {
    "use inline";
    return new WriteTarFile(value.size, value.given, value.perm, value.mtime);
  }
}

export class ExternWriteTarFile implements Value {
  constructor(
    readonly size: number,
    readonly given: usize,
    readonly perm: u32,
    readonly mtime: number,
  ) {}
}

export class WriteTarOptions implements Value {
  constructor(
    readonly windows: boolean,
    readonly gzipLevel: u8 | null,
    readonly writeSize: usize,
    readonly finish: boolean,
  ) {}

  static fromExtern(value: ExternWriteTarOptions): WriteTarOptions {
    "use inline";
    return new WriteTarOptions(value.windows, value.gzipLevel, value.writeSize, value.finish);
  }
}

export class ExternWriteTarOptions implements Value {
  constructor(
    readonly windows: boolean,
    readonly gzipLevel: u8 | null,
    readonly writeSize: usize,
    readonly finish: boolean,
  ) {}
}

export function Bun__Bindgen__ArchiveInternals__readTar(
  global: true | null,
  data: Bytes | null,
  options: Gc<Ref<ExternReadTarOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const data2 = externBytesGet(data);
    const options2 = ReadTarOptions.fromExtern(options!.value);
    return hostFnReturn2(readTar(data2, options2), value => utf8_String(value));
  });
}

export function Bun__Bindgen__ArchiveInternals__writeTar(
  global: true | null,
  files: Pinned<Vec<ExternWriteTarFile>>,
  names: Bytes | null,
  contents: Bytes | null,
  options: Gc<Ref<ExternWriteTarOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const files2 = pinned(externVectorIntoVecWith(files, value => WriteTarFile.fromExtern(value)));
    const names2 = externBytesGet(names);
    const contents2 = externBytesGet(contents);
    const options2 = WriteTarOptions.fromExtern(options!.value);
    const result = caught(() => writeTar(files2, names2, contents2, options2), ThrownBindgenError);
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export class ApplyOptions implements Value {
  constructor(
    readonly fuzzFactor: boolean,
    readonly compareLine: boolean,
    readonly autoConvertLineEndings: boolean,
  ) {}

  static fromExtern(value: ExternApplyOptions): ApplyOptions {
    return new ApplyOptions(value.fuzzFactor, value.compareLine, value.autoConvertLineEndings);
  }
}

export class ExternApplyOptions implements Value {
  constructor(
    readonly fuzzFactor: boolean,
    readonly compareLine: boolean,
    readonly autoConvertLineEndings: boolean,
  ) {}
}

export class ArrayChange implements Value {
  constructor(
    readonly value: JSValue,
    readonly added: boolean,
    readonly removed: boolean,
    readonly count: usize,
  ) {}

  intoJs(): JSValue {
    const values = this.value;
    const values2 = bool(this.added);
    const values3 = bool(this.removed);
    const values4 = toJsUsize(this.count);
    return toJsObject(121, 10, true, [values, values2, values3, values4]);
  }
}

export class Change implements Value {
  constructor(
    readonly value: CoreString,
    readonly added: boolean,
    readonly removed: boolean,
    readonly count: usize,
  ) {}

  intoJs(): JSValue {
    const values = toJsString(this.value);
    const values2 = bool(this.added);
    const values3 = bool(this.removed);
    const values4 = toJsUsize(this.count);
    return toJsObject(125, 11, true, [values, values2, values3, values4]);
  }
}

export class Hunk implements Value {
  constructor(
    readonly oldStart: usize,
    readonly oldLines: usize,
    readonly newStart: usize,
    readonly newLines: usize,
    readonly lines: Pinned<Vec<CoreString>>,
  ) {}

  intoJs(): JSValue {
    const values = toJsUsize(this.oldStart);
    const values2 = toJsUsize(this.oldLines);
    const values3 = toJsUsize(this.newStart);
    const values4 = toJsUsize(this.newLines);
    const values5 = stringArray(this.lines);
    return toJsObject(129, 12, true, [values, values2, values3, values4, values5]);
  }
}

export class FilePatch implements Value {
  constructor(
    readonly index: CoreString | null,
    readonly oldFileName: CoreString | null,
    readonly oldHeader: CoreString | null,
    readonly newFileName: CoreString | null,
    readonly newHeader: CoreString | null,
    readonly oldMode: CoreString | null,
    readonly newMode: CoreString | null,
    readonly isGit: boolean | null,
    readonly isRename: boolean | null,
    readonly isCopy: boolean | null,
    readonly isCreate: boolean | null,
    readonly isDelete: boolean | null,
    readonly isBinary: boolean | null,
    readonly hunks: Inline<Pinned<Vec<Hunk>>>,
  ) {}

  intoJs(this: Pinned<FilePatch>): JSValue {
    const value = this.index;
    const x = value !== null ? toJsString(value) : JSVALUE_ZERO;
    const oldFileName = this.oldFileName;
    const x2 = oldFileName !== null ? toJsString(oldFileName) : JSVALUE_ZERO;
    const oldHeader = this.oldHeader;
    const x3 = oldHeader !== null ? toJsString(oldHeader) : JSVALUE_ZERO;
    const fileName = this.newFileName;
    const x4 = fileName !== null ? toJsString(fileName) : JSVALUE_ZERO;
    const header = this.newHeader;
    const x5 = header !== null ? toJsString(header) : JSVALUE_ZERO;
    const oldMode = this.oldMode;
    const x6 = oldMode !== null ? toJsString(oldMode) : JSVALUE_ZERO;
    const mode = this.newMode;
    const x7 = mode !== null ? toJsString(mode) : JSVALUE_ZERO;
    const isGit = this.isGit;
    const x8 = isGit !== null ? bool(isGit) : JSVALUE_ZERO;
    const isRename = this.isRename;
    const x9 = isRename !== null ? bool(isRename) : JSVALUE_ZERO;
    const isCopy = this.isCopy;
    const x10 = isCopy !== null ? bool(isCopy) : JSVALUE_ZERO;
    const isCreate = this.isCreate;
    const x11 = isCreate !== null ? bool(isCreate) : JSVALUE_ZERO;
    const isDelete = this.isDelete;
    const x12 = isDelete !== null ? bool(isDelete) : JSVALUE_ZERO;
    const isBinary = this.isBinary;
    const values: Lasting<JSValue[]> = [
      x,
      x2,
      x3,
      x4,
      x5,
      x6,
      x7,
      x8,
      x9,
      x10,
      x11,
      x12,
      isBinary !== null ? bool(isBinary) : JSVALUE_ZERO,
      array(this.hunks, value15 => value15.intoJs()),
    ];
    return toJsObject(134, 13, false, values);
  }
}

export class HunkToApply implements Value {
  constructor(
    readonly oldStart: u32,
    readonly lines: Pinned<Vec<CoreString>>,
  ) {}

  static fromExtern(value: ExternHunkToApply): HunkToApply {
    "use inline";
    return new HunkToApply(
      value.oldStart,
      externVectorIntoVecWith2(value.lines, value => adoptString(value)),
    );
  }
}

export class ExternHunkToApply implements Value {
  constructor(
    readonly oldStart: u32,
    readonly lines: Pinned<Vec<Pinned<WTFStringImplStruct> | null>>,
  ) {}
}

class FileToApply implements Value {
  constructor(
    readonly hunks: Pinned<Vec<HunkToApply>>,
    readonly isBinary: boolean,
  ) {}

  static fromExtern(value: ExternFileToApply): FileToApply {
    return new FileToApply(
      externVectorIntoVecWith(value.hunks, value => HunkToApply.fromExtern(value)),
      value.isBinary,
    );
  }
}

export class ExternFileToApply implements Value {
  constructor(
    readonly hunks: Pinned<Vec<ExternHunkToApply>>,
    readonly isBinary: boolean,
  ) {}
}

export class HunksOptions implements Value {
  constructor(
    public context: number,
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly ignoreWhitespace: boolean,
    readonly stripTrailingCr: boolean,
    readonly newlineIsToken: boolean,
    readonly ignoreNewlineAtEof: boolean,
  ) {}

  static fromExtern(value: Pinned<ExternHunksOptions>): Pinned<HunksOptions> {
    "use inline";
    return new HunksOptions(
      value.context,
      value.maxEditLength,
      value.timeout,
      value.callback,
      value.comparator,
      value.oneChangePerToken,
      value.ignoreCase,
      value.ignoreWhitespace,
      value.stripTrailingCr,
      value.newlineIsToken,
      value.ignoreNewlineAtEof,
    );
  }
}

export class ExternHunksOptions implements Value {
  constructor(
    public context: number,
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly ignoreWhitespace: boolean,
    readonly stripTrailingCr: boolean,
    readonly newlineIsToken: boolean,
    readonly ignoreNewlineAtEof: boolean,
  ) {}

  copy(): ExternHunksOptions {
    return new ExternHunksOptions(
      this.context,
      this.maxEditLength,
      this.timeout,
      this.callback,
      this.comparator,
      this.oneChangePerToken,
      this.ignoreCase,
      this.ignoreWhitespace,
      this.stripTrailingCr,
      this.newlineIsToken,
      this.ignoreNewlineAtEof,
    );
  }
}

export class LinesOptions implements Value {
  constructor(
    public maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly ignoreWhitespace: boolean,
    readonly stripTrailingCr: boolean,
    readonly newlineIsToken: boolean,
    readonly ignoreNewlineAtEof: boolean,
  ) {}

  static fromExtern(value: Pinned<ExternLinesOptions>): Pinned<LinesOptions> {
    "use inline";
    return new LinesOptions(
      value.maxEditLength,
      value.timeout,
      value.callback,
      value.comparator,
      value.oneChangePerToken,
      value.ignoreCase,
      value.ignoreWhitespace,
      value.stripTrailingCr,
      value.newlineIsToken,
      value.ignoreNewlineAtEof,
    );
  }
}

export class ExternLinesOptions implements Value {
  constructor(
    public maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly ignoreWhitespace: boolean,
    readonly stripTrailingCr: boolean,
    readonly newlineIsToken: boolean,
    readonly ignoreNewlineAtEof: boolean,
  ) {}

  copy(): ExternLinesOptions {
    return new ExternLinesOptions(
      this.maxEditLength,
      this.timeout,
      this.callback,
      this.comparator,
      this.oneChangePerToken,
      this.ignoreCase,
      this.ignoreWhitespace,
      this.stripTrailingCr,
      this.newlineIsToken,
      this.ignoreNewlineAtEof,
    );
  }
}

export class Options implements Value {
  constructor(
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
  ) {}

  static fromExtern(value: ExternOptions): Options {
    "use inline";
    return new Options(value.maxEditLength, value.timeout, value.callback, value.comparator, value.oneChangePerToken, value.ignoreCase);
  }
}

export class ExternOptions implements Value {
  constructor(
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
  ) {}
}

export class PatchOptions implements Value {
  constructor(
    public oldFileName: Bytes | null,
    readonly newFileName: Bytes | null,
    readonly oldHeader: CoreString | null,
    readonly newHeader: CoreString | null,
    readonly headerOptions: boolean,
    readonly context: number,
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly ignoreWhitespace: boolean,
    readonly stripTrailingCr: boolean,
    readonly newlineIsToken: boolean,
    readonly ignoreNewlineAtEof: boolean,
  ) {}

  static fromExtern(value: Pinned<ExternPatchOptions>): Pinned<PatchOptions> {
    return new PatchOptions(
      value.oldFileName,
      value.newFileName,
      value.oldHeader === null ? null : adoptString(value.oldHeader),
      value.newHeader === null ? null : adoptString(value.newHeader),
      value.headerOptions,
      value.context,
      value.maxEditLength,
      value.timeout,
      value.callback,
      value.comparator,
      value.oneChangePerToken,
      value.ignoreCase,
      value.ignoreWhitespace,
      value.stripTrailingCr,
      value.newlineIsToken,
      value.ignoreNewlineAtEof,
    );
  }
}

export class ExternPatchOptions implements Value {
  constructor(
    public oldFileName: Bytes | null,
    readonly newFileName: Bytes | null,
    readonly oldHeader: Pinned<WTFStringImplStruct> | null,
    readonly newHeader: Pinned<WTFStringImplStruct> | null,
    readonly headerOptions: boolean,
    readonly context: number,
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly ignoreWhitespace: boolean,
    readonly stripTrailingCr: boolean,
    readonly newlineIsToken: boolean,
    readonly ignoreNewlineAtEof: boolean,
  ) {}

  copy(): ExternPatchOptions {
    return new ExternPatchOptions(
      this.oldFileName,
      this.newFileName,
      this.oldHeader,
      this.newHeader,
      this.headerOptions,
      this.context,
      this.maxEditLength,
      this.timeout,
      this.callback,
      this.comparator,
      this.oneChangePerToken,
      this.ignoreCase,
      this.ignoreWhitespace,
      this.stripTrailingCr,
      this.newlineIsToken,
      this.ignoreNewlineAtEof,
    );
  }
}

export const enum PatchToApplyKind {
  Text,
  Hunks,
  File,
}
export type PatchToApply =
  | { readonly kind: PatchToApplyKind.Text; readonly value: CoreString }
  | { readonly kind: PatchToApplyKind.Hunks; readonly value: Pinned<Vec<HunkToApply>> }
  | { readonly kind: PatchToApplyKind.File; readonly value: FileToApply };

export class ExternPatchToApply implements Value {
  constructor(
    readonly data: ExternPatchToApplyData,
    readonly tag: u8,
  ) {}
}

export class ExternPatchToApplyData implements Value {
  constructor(
    readonly text: Pinned<WTFStringImplStruct> | null,
    readonly hunks: Pinned<Vec<ExternHunkToApply>>,
    readonly file: ExternFileToApply,
  ) {}
}

function patchToApplyFromExtern(value: ExternPatchToApply): PatchToApply {
  switch (value.tag) {
    case 0:
      return { kind: PatchToApplyKind.Text, value: adoptString(value.data.text) };
    case 1:
      return {
        kind: PatchToApplyKind.Hunks,
        value: pinned(externVectorIntoVecWith(value.data.hunks, value => HunkToApply.fromExtern(value))),
      };
    case 2:
      return { kind: PatchToApplyKind.File, value: FileToApply.fromExtern(value.data.file) };
    default:
      unreachable();
  }
}

export class TextOptions implements Value {
  constructor(
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly intlSegmenter: boolean,
  ) {}

  static fromExtern(value: ExternTextOptions): TextOptions {
    "use inline";
    return new TextOptions(
      value.maxEditLength,
      value.timeout,
      value.callback,
      value.comparator,
      value.oneChangePerToken,
      value.ignoreCase,
      value.intlSegmenter,
    );
  }
}

export class ExternTextOptions implements Value {
  constructor(
    readonly maxEditLength: number | null,
    readonly timeout: boolean,
    readonly callback: boolean,
    readonly comparator: boolean,
    readonly oneChangePerToken: boolean,
    readonly ignoreCase: boolean,
    readonly intlSegmenter: boolean,
  ) {}
}

export function Bun__Bindgen__DiffObject__lines(
  global: true | null,
  oldText: Pinned<WTFStringImplStruct> | null,
  newText: Pinned<WTFStringImplStruct> | null,
  options: Pinned<ExternLinesOptions> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const oldText2 = CoreString.adoptWtfImpl(oldText);
    const newText2 = CoreString.adoptWtfImpl(newText);
    const options2 = LinesOptions.fromExtern(options!.copy());
    const result = caught(() => lines(oldText2, newText2, options2), ThrownBindgenError);
    return hostFnReturn<Lasting<Change[]> | null | ThrownBindgenError, Lasting<Change[]> | null>(result, value => {
      if (value !== null) return createArray(value, (value: Change): JSValue => value.intoJs());
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__DiffObject__words(
  global: true | null,
  oldText: Pinned<WTFStringImplStruct> | null,
  newText: Pinned<WTFStringImplStruct> | null,
  options: Gc<Ref<ExternTextOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const oldText2 = CoreString.adoptWtfImpl(oldText);
    const newText2 = CoreString.adoptWtfImpl(newText);
    const options2 = TextOptions.fromExtern(options!.value);
    const result = caught(() => words(oldText2, newText2, options2), ThrownBindgenError);
    return hostFnReturn<Lasting<Change[]> | null | ThrownBindgenError, Lasting<Change[]> | null>(result, value => {
      if (value !== null) return createArray(value, (value: Change): JSValue => value.intoJs());
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__DiffObject__chars(
  global: true | null,
  oldText: Pinned<WTFStringImplStruct> | null,
  newText: Pinned<WTFStringImplStruct> | null,
  options: Gc<Ref<ExternTextOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const oldText2 = CoreString.adoptWtfImpl(oldText);
    const newText2 = CoreString.adoptWtfImpl(newText);
    const options2 = TextOptions.fromExtern(options!.value);
    const result = caught(() => diffObjectChars(oldText2, newText2, options2), ThrownBindgenError);
    return hostFnReturn<Lasting<Change[]> | null | ThrownBindgenError, Lasting<Change[]> | null>(result, value => {
      if (value !== null) return createArray(value, (value: Change): JSValue => value.intoJs());
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__DiffObject__arrays(
  global: true | null,
  oldArray: JSValue,
  newArray: JSValue,
  options: Gc<Ref<ExternOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const newArray2 = newArray;
    const options2 = Options.fromExtern(options!.value);
    const result = caught(() => arrays(oldArray, newArray2, options2), ThrownBindgenError);
    return hostFnReturn<JSValue | null | ThrownBindgenError, JSValue | null>(result, value => {
      if (value !== null) return value;
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__DiffObject__hunks(
  global: true | null,
  oldText: Pinned<WTFStringImplStruct> | null,
  newText: Pinned<WTFStringImplStruct> | null,
  options: Pinned<ExternHunksOptions> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const oldText2 = CoreString.adoptWtfImpl(oldText);
    const newText2 = CoreString.adoptWtfImpl(newText);
    const options2 = HunksOptions.fromExtern(options!.copy());
    const result = caught(() => hunks(oldText2, newText2, options2), ThrownBindgenError);
    return hostFnReturn<Pinned<Vec<Hunk>> | null | ThrownBindgenError, Pinned<Vec<Hunk>> | null>(result, value => {
      if (value !== null) return array<Pinned<Vec<Hunk>>>(value, value => value.intoJs());
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__DiffObject__createPatch(
  global: true | null,
  oldText: Pinned<WTFStringImplStruct> | null,
  newText: Pinned<WTFStringImplStruct> | null,
  options: Pinned<ExternPatchOptions> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const oldText2 = CoreString.adoptWtfImpl(oldText);
    const newText2 = CoreString.adoptWtfImpl(newText);
    const options2 = PatchOptions.fromExtern(options!.copy());
    const result = caught(() => createPatch(oldText2, newText2, options2), ThrownBindgenError);
    return hostFnReturn<CoreString | null | ThrownBindgenError, CoreString | null>(result, value => {
      if (value !== null) return toJsString(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__DiffObject__parsePatch(global: true | null, patch: Pinned<WTFStringImplStruct> | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const patch2 = adoptString(patch);
    const result = caught(() => parsePatch(patch2), ThrownBindgenError);
    return hostFnReturn<Lasting<Pinned<FilePatch>[]> | ThrownBindgenError, Lasting<Pinned<FilePatch>[]>>(result, value => {
      const jsLocal = createArray<Lasting<Pinned<FilePatch>[]>, Pinned<FilePatch>>(value, value => value.intoJs());
      return jsLocal;
    });
  });
}

export function Bun__Bindgen__DiffObject__applyPatch(
  global: true | null,
  source: Pinned<WTFStringImplStruct> | null,
  patch: Gc<Ref<ExternPatchToApply>> | null,
  options: ExternApplyOptions,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const source2 = adoptString(source);
    const patch2 = patchToApplyFromExtern(patch!.value);
    const options2 = ApplyOptions.fromExtern(options);
    const result = caught(() => applyPatch(source2, patch2, options2), ThrownBindgenError);
    return hostFnReturn<CoreString | ThrownBindgenError, CoreString>(result, value => toJsString(value));
  });
}

export function jsBuildArtifactFromJs(value: JSValue): WrapperGuard<BuildArtifact> | null {
  return WrapperGuard.new<BuildArtifact>(value, null);
}

export function Bun__Bindgen__JSBundler__onRejectSetup(global: true | null, value: JSValue, parked: ExternWithValue<unknown>): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const error = value;
    const converted = parked.converted as ParkedBuild | null;
    const parked2 = converted !== null ? RefPtr.fromRaw(converted) : null;
    const parked3 = parked.value;
    const parked4: [Pinned<RefPtr<ParkedBuild>> | null, JSValue] = [parked2, parked3];
    let parked4Lives = true;
    try {
      let result: true | ThrownJsError;
      try {
        parked4Lives = false;
        onRejectSetup(error, parked4);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
    } finally {
      if (parked4Lives) {
        const x = parked4[0];
        if (x !== null) x.drop(ParkedBuild);
      }
    }
  });
}

export function Bun__Bindgen__JSBundler__onResolveSetup(global: true | null, value: JSValue, parked: ExternWithValue<unknown>): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const onstartPromiseArray = value;
    const converted = parked.converted as ParkedBuild | null;
    const parked2 = converted !== null ? RefPtr.fromRaw(converted) : null;
    const parked3 = parked.value;
    const parked4: [Pinned<RefPtr<ParkedBuild>> | null, JSValue] = [parked2, parked3];
    let parked4Lives = true;
    try {
      let result: true | ThrownJsError;
      try {
        parked4Lives = false;
        onResolveSetup(onstartPromiseArray, parked4);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownJsError)) throw e;
        result = e;
      }
      const result2 = result;
      return hostFnReturn_UnitJsErrorFn(result2, value => toJsUndefined(true));
    } finally {
      if (parked4Lives) {
        const x = parked4[0];
        if (x !== null) x.drop(ParkedBuild);
      }
    }
  });
}

export class AnsiTheme implements Value {
  constructor(
    public colors: boolean | null,
    readonly hyperlinks: boolean | null,
    readonly kittyGraphics: boolean | null,
    readonly light: boolean | null,
    readonly columns: number | null,
  ) {}

  static fromExtern(value: Pinned<ExternAnsiTheme>): Pinned<AnsiTheme> {
    "use inline";
    return new AnsiTheme(value.colors, value.hyperlinks, value.kittyGraphics, value.light, value.columns);
  }
}

export class ExternAnsiTheme implements Value {
  constructor(
    public colors: boolean | null,
    readonly hyperlinks: boolean | null,
    readonly kittyGraphics: boolean | null,
    readonly light: boolean | null,
    readonly columns: number | null,
  ) {}

  copy(): ExternAnsiTheme {
    return new ExternAnsiTheme(this.colors, this.hyperlinks, this.kittyGraphics, this.light, this.columns);
  }
}

class AutolinkOptions implements Value {
  constructor(
    readonly url: boolean | null,
    readonly www: boolean | null,
    readonly email: boolean | null,
  ) {}

  static fromExtern(value: ExternAutolinkOptions): AutolinkOptions {
    return new AutolinkOptions(value.url, value.www, value.email);
  }
}

export class ExternAutolinkOptions implements Value {
  constructor(
    readonly url: boolean | null,
    readonly www: boolean | null,
    readonly email: boolean | null,
  ) {}
}

export const enum AutolinksKind {
  All,
  Each,
}
export type Autolinks =
  { readonly kind: AutolinksKind.All; readonly value: boolean } | { readonly kind: AutolinksKind.Each; readonly value: AutolinkOptions };

export class ExternAutolinks implements Value {
  constructor(
    readonly data: ExternAutolinksData,
    readonly tag: u8,
  ) {}
}

export class ExternAutolinksData implements Value {
  constructor(
    readonly all: boolean,
    readonly each: ExternAutolinkOptions,
  ) {}
}

function autolinksFromExtern(value: ExternAutolinks): Autolinks {
  if (value.tag === 0) return { kind: AutolinksKind.All, value: value.data.all };
  if (value.tag === 1) return { kind: AutolinksKind.Each, value: AutolinkOptions.fromExtern(value.data.each) };
  unreachable();
}

export class ComponentOverrides implements Value {
  unused: u8 = 0;

  constructor(
    readonly h1: JSValue | null,
    readonly h2: JSValue | null,
    readonly h3: JSValue | null,
    readonly h4: JSValue | null,
    readonly h5: JSValue | null,
    readonly h6: JSValue | null,
    readonly p: JSValue | null,
    readonly blockquote: JSValue | null,
    readonly ul: JSValue | null,
    readonly ol: JSValue | null,
    readonly li: JSValue | null,
    readonly pre: JSValue | null,
    readonly hr: JSValue | null,
    readonly html: JSValue | null,
    readonly table: JSValue | null,
    readonly thead: JSValue | null,
    readonly tbody: JSValue | null,
    readonly tr: JSValue | null,
    readonly th: JSValue | null,
    readonly td: JSValue | null,
    readonly em: JSValue | null,
    readonly strong: JSValue | null,
    readonly a: JSValue | null,
    readonly img: JSValue | null,
    readonly code: JSValue | null,
    readonly del: JSValue | null,
    readonly math: JSValue | null,
    readonly u: JSValue | null,
    readonly br: JSValue | null,
  ) {}

  static fromExtern(value: Pinned<ExternComponentOverrides>): Pinned<ComponentOverrides> {
    return new ComponentOverrides(
      value.h1.isEmpty() ? null : value.h1,
      value.h2.isEmpty() ? null : value.h2,
      value.h3.isEmpty() ? null : value.h3,
      value.h4.isEmpty() ? null : value.h4,
      value.h5.isEmpty() ? null : value.h5,
      value.h6.isEmpty() ? null : value.h6,
      value.p.isEmpty() ? null : value.p,
      value.blockquote.isEmpty() ? null : value.blockquote,
      value.ul.isEmpty() ? null : value.ul,
      value.ol.isEmpty() ? null : value.ol,
      value.li.isEmpty() ? null : value.li,
      value.pre.isEmpty() ? null : value.pre,
      value.hr.isEmpty() ? null : value.hr,
      value.html.isEmpty() ? null : value.html,
      value.table.isEmpty() ? null : value.table,
      value.thead.isEmpty() ? null : value.thead,
      value.tbody.isEmpty() ? null : value.tbody,
      value.tr.isEmpty() ? null : value.tr,
      value.th.isEmpty() ? null : value.th,
      value.td.isEmpty() ? null : value.td,
      value.em.isEmpty() ? null : value.em,
      value.strong.isEmpty() ? null : value.strong,
      value.a.isEmpty() ? null : value.a,
      value.img.isEmpty() ? null : value.img,
      value.code.isEmpty() ? null : value.code,
      value.del.isEmpty() ? null : value.del,
      value.math.isEmpty() ? null : value.math,
      value.u.isEmpty() ? null : value.u,
      value.br.isEmpty() ? null : value.br,
    );
  }
}

export class ExternComponentOverrides implements Value {
  unused: u8 = 0;

  constructor(
    readonly h1: JSValue,
    readonly h2: JSValue,
    readonly h3: JSValue,
    readonly h4: JSValue,
    readonly h5: JSValue,
    readonly h6: JSValue,
    readonly p: JSValue,
    readonly blockquote: JSValue,
    readonly ul: JSValue,
    readonly ol: JSValue,
    readonly li: JSValue,
    readonly pre: JSValue,
    readonly hr: JSValue,
    readonly html: JSValue,
    readonly table: JSValue,
    readonly thead: JSValue,
    readonly tbody: JSValue,
    readonly tr: JSValue,
    readonly th: JSValue,
    readonly td: JSValue,
    readonly em: JSValue,
    readonly strong: JSValue,
    readonly a: JSValue,
    readonly img: JSValue,
    readonly code: JSValue,
    readonly del: JSValue,
    readonly math: JSValue,
    readonly u: JSValue,
    readonly br: JSValue,
  ) {}
}

class HeadingOptions implements Value {
  constructor(
    readonly ids: boolean | null,
    readonly autolink: boolean | null,
  ) {}

  static fromExtern(value: ExternHeadingOptions): HeadingOptions {
    return new HeadingOptions(value.ids, value.autolink);
  }
}

export class ExternHeadingOptions implements Value {
  constructor(
    readonly ids: boolean | null,
    readonly autolink: boolean | null,
  ) {}
}

export const enum HeadingsKind {
  All,
  Each,
}
export type Headings =
  { readonly kind: HeadingsKind.All; readonly value: boolean } | { readonly kind: HeadingsKind.Each; readonly value: HeadingOptions };

export class ExternHeadings implements Value {
  constructor(
    readonly data: ExternHeadingsData,
    readonly tag: u8,
  ) {}
}

export class ExternHeadingsData implements Value {
  constructor(
    readonly all: boolean,
    readonly each: ExternHeadingOptions,
  ) {}
}

function headingsFromExtern(value: ExternHeadings): Headings {
  if (value.tag === 0) return { kind: HeadingsKind.All, value: value.data.all };
  if (value.tag === 1) return { kind: HeadingsKind.Each, value: HeadingOptions.fromExtern(value.data.each) };
  unreachable();
}

export class MarkdownOptions implements Value {
  constructor(
    readonly autolinks: Autolinks | null,
    readonly headings: Headings | null,
    public tables: boolean | null,
    readonly strikethrough: boolean | null,
    readonly tasklists: boolean | null,
    readonly hardSoftBreaks: boolean | null,
    readonly wikiLinks: boolean | null,
    readonly underline: boolean | null,
    readonly latexMath: boolean | null,
    readonly collapseWhitespace: boolean | null,
    readonly permissiveAtxHeaders: boolean | null,
    readonly noIndentedCodeBlocks: boolean | null,
    readonly noHtmlBlocks: boolean | null,
    readonly noHtmlSpans: boolean | null,
    readonly tagFilter: boolean | null,
  ) {}

  static fromExtern(value: Pinned<ExternMarkdownOptions>): Pinned<MarkdownOptions> {
    const autolinks = value.autolinks;
    const headings = value.headings;
    return new MarkdownOptions(
      autolinks !== null ? autolinksFromExtern(autolinks) : null,
      headings !== null ? headingsFromExtern(headings) : null,
      value.tables,
      value.strikethrough,
      value.tasklists,
      value.hardSoftBreaks,
      value.wikiLinks,
      value.underline,
      value.latexMath,
      value.collapseWhitespace,
      value.permissiveAtxHeaders,
      value.noIndentedCodeBlocks,
      value.noHtmlBlocks,
      value.noHtmlSpans,
      value.tagFilter,
    );
  }
}

export class ExternMarkdownOptions implements Value {
  constructor(
    readonly autolinks: ExternAutolinks | null,
    readonly headings: ExternHeadings | null,
    public tables: boolean | null,
    readonly strikethrough: boolean | null,
    readonly tasklists: boolean | null,
    readonly hardSoftBreaks: boolean | null,
    readonly wikiLinks: boolean | null,
    readonly underline: boolean | null,
    readonly latexMath: boolean | null,
    readonly collapseWhitespace: boolean | null,
    readonly permissiveAtxHeaders: boolean | null,
    readonly noIndentedCodeBlocks: boolean | null,
    readonly noHtmlBlocks: boolean | null,
    readonly noHtmlSpans: boolean | null,
    readonly tagFilter: boolean | null,
  ) {}
}

export class ReactOptions implements Value {
  constructor(
    public reactVersion: number | null,
    readonly autolinks: Autolinks | null,
    readonly headings: Headings | null,
    readonly tables: boolean | null,
    readonly strikethrough: boolean | null,
    readonly tasklists: boolean | null,
    readonly hardSoftBreaks: boolean | null,
    readonly wikiLinks: boolean | null,
    readonly underline: boolean | null,
    readonly latexMath: boolean | null,
    readonly collapseWhitespace: boolean | null,
    readonly permissiveAtxHeaders: boolean | null,
    readonly noIndentedCodeBlocks: boolean | null,
    readonly noHtmlBlocks: boolean | null,
    readonly noHtmlSpans: boolean | null,
    readonly tagFilter: boolean | null,
  ) {}

  static fromExtern(value: Pinned<ExternReactOptions>): Pinned<ReactOptions> {
    const autolinks = value.autolinks;
    const headings = value.headings;
    return new ReactOptions(
      value.reactVersion,
      autolinks !== null ? autolinksFromExtern(autolinks) : null,
      headings !== null ? headingsFromExtern(headings) : null,
      value.tables,
      value.strikethrough,
      value.tasklists,
      value.hardSoftBreaks,
      value.wikiLinks,
      value.underline,
      value.latexMath,
      value.collapseWhitespace,
      value.permissiveAtxHeaders,
      value.noIndentedCodeBlocks,
      value.noHtmlBlocks,
      value.noHtmlSpans,
      value.tagFilter,
    );
  }
}

export class ExternReactOptions implements Value {
  constructor(
    public reactVersion: number | null,
    readonly autolinks: ExternAutolinks | null,
    readonly headings: ExternHeadings | null,
    readonly tables: boolean | null,
    readonly strikethrough: boolean | null,
    readonly tasklists: boolean | null,
    readonly hardSoftBreaks: boolean | null,
    readonly wikiLinks: boolean | null,
    readonly underline: boolean | null,
    readonly latexMath: boolean | null,
    readonly collapseWhitespace: boolean | null,
    readonly permissiveAtxHeaders: boolean | null,
    readonly noIndentedCodeBlocks: boolean | null,
    readonly noHtmlBlocks: boolean | null,
    readonly noHtmlSpans: boolean | null,
    readonly tagFilter: boolean | null,
  ) {}
}

export class RenderCallbacks implements Value {
  unused: u8 = 0;

  constructor(
    readonly heading: JSValue | null,
    readonly paragraph: JSValue | null,
    readonly blockquote: JSValue | null,
    readonly code: JSValue | null,
    readonly list: JSValue | null,
    readonly listItem: JSValue | null,
    readonly hr: JSValue | null,
    readonly table: JSValue | null,
    readonly thead: JSValue | null,
    readonly tbody: JSValue | null,
    readonly tr: JSValue | null,
    readonly th: JSValue | null,
    readonly td: JSValue | null,
    readonly html: JSValue | null,
    readonly strong: JSValue | null,
    readonly emphasis: JSValue | null,
    readonly link: JSValue | null,
    readonly image: JSValue | null,
    readonly codespan: JSValue | null,
    readonly strikethrough: JSValue | null,
    readonly text: JSValue | null,
  ) {}

  static fromExtern(value: Pinned<ExternRenderCallbacks>): Pinned<RenderCallbacks> {
    return new RenderCallbacks(
      value.heading.isEmpty() ? null : value.heading,
      value.paragraph.isEmpty() ? null : value.paragraph,
      value.blockquote.isEmpty() ? null : value.blockquote,
      value.code.isEmpty() ? null : value.code,
      value.list.isEmpty() ? null : value.list,
      value.listItem.isEmpty() ? null : value.listItem,
      value.hr.isEmpty() ? null : value.hr,
      value.table.isEmpty() ? null : value.table,
      value.thead.isEmpty() ? null : value.thead,
      value.tbody.isEmpty() ? null : value.tbody,
      value.tr.isEmpty() ? null : value.tr,
      value.th.isEmpty() ? null : value.th,
      value.td.isEmpty() ? null : value.td,
      value.html.isEmpty() ? null : value.html,
      value.strong.isEmpty() ? null : value.strong,
      value.emphasis.isEmpty() ? null : value.emphasis,
      value.link.isEmpty() ? null : value.link,
      value.image.isEmpty() ? null : value.image,
      value.codespan.isEmpty() ? null : value.codespan,
      value.strikethrough.isEmpty() ? null : value.strikethrough,
      value.text.isEmpty() ? null : value.text,
    );
  }
}

export class ExternRenderCallbacks implements Value {
  unused: u8 = 0;

  constructor(
    readonly heading: JSValue,
    readonly paragraph: JSValue,
    readonly blockquote: JSValue,
    readonly code: JSValue,
    readonly list: JSValue,
    readonly listItem: JSValue,
    readonly hr: JSValue,
    readonly table: JSValue,
    readonly thead: JSValue,
    readonly tbody: JSValue,
    readonly tr: JSValue,
    readonly th: JSValue,
    readonly td: JSValue,
    readonly html: JSValue,
    readonly strong: JSValue,
    readonly emphasis: JSValue,
    readonly link: JSValue,
    readonly image: JSValue,
    readonly codespan: JSValue,
    readonly strikethrough: JSValue,
    readonly text: JSValue,
  ) {}
}

export function Bun__Bindgen__MarkdownObject__html(
  global: true | null,
  input: Gc<Ref<ExternWithValue<Bytes | null>>> | null,
  options: Gc<Ref<Pinned<ExternMarkdownOptions> | null>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const input2 = JsBytes.fromExtern(input!.value);
    const externMarkdownOptions = options!.value;
    const options2 = externMarkdownOptions !== null ? MarkdownOptions.fromExtern(externMarkdownOptions) : null;
    const result = caught(() => html(input2, options2), ThrownJsError);
    return hostFnReturn3<Bytes | ThrownJsError, Bytes>(result, value => toJsUtf8(value));
  });
}

export function Bun__Bindgen__MarkdownObject__ansi(
  global: true | null,
  input: Gc<Ref<ExternWithValue<Bytes | null>>> | null,
  theme: Pinned<ExternAnsiTheme> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const input2 = JsBytes.fromExtern(input!.value);
    const theme2 = AnsiTheme.fromExtern(theme!.copy());
    const result = caught(() => ansi(input2, theme2), ThrownJsError);
    return hostFnReturn3<Bytes | ThrownJsError, Bytes>(result, value => toJsUtf8(value));
  });
}

export function Bun__Bindgen__MarkdownObject__render(
  global: true | null,
  input: JSValue,
  callbacks: Gc<Ref<Pinned<ExternRenderCallbacks> | null>> | null,
  options: Gc<Ref<Pinned<ExternMarkdownOptions> | null>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const externRenderCallbacks = callbacks!.value;
    const callbacks2 = externRenderCallbacks !== null ? RenderCallbacks.fromExtern(externRenderCallbacks) : null;
    const externMarkdownOptions = options!.value;
    const options2 = externMarkdownOptions !== null ? MarkdownOptions.fromExtern(externMarkdownOptions) : null;
    const result = caught((): Pinned<Buf> => render(input, callbacks2, options2), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | ThrownJsError, Pinned<Buf>>(result, (value: Pinned<Buf>): JSValue => utf8_VecU8(value));
  });
}

export function Bun__Bindgen__MarkdownObject__react(
  global: true | null,
  input: JSValue,
  components: Gc<Ref<Pinned<ExternComponentOverrides> | null>> | null,
  options: Gc<Ref<Pinned<ExternReactOptions> | null>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const externComponentOverrides = components!.value;
    const components2 = externComponentOverrides !== null ? ComponentOverrides.fromExtern(externComponentOverrides) : null;
    const externReactOptions = options!.value;
    const options2 = externReactOptions !== null ? ReactOptions.fromExtern(externReactOptions) : null;
    const result = caught(() => react(input, components2, options2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__MarkdownObjectInternals__setMaxMarkdownBlockBytesForTesting(global: true | null, limit: number): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<usize>(setMaxMarkdownBlockBytesForTesting(limit), value => toJsUsize(value));
  });
}

export function Bun__Bindgen__TranspilerClass__construct(
  global: true | null,
  options: Gc<Ref<Pinned<ExternTranspilerOptions> | null>> | null,
): Pinned<RefPtr<JSTranspiler>> | null {
  return JsScopeWith<Pinned<RefPtr<JSTranspiler>> | null>(global, () => {
    const externTranspilerOptions = options!.value;
    const options2 = externTranspilerOptions !== null ? TranspilerOptions.fromExtern(externTranspilerOptions) : null;
    return hostFnConstructReturn(caught((): Pinned<RefPtr<JSTranspiler>> => JSTranspiler.getConstructor(options2), ThrownJsError));
  });
}

export function Bun__Bindgen__TranspilerPrototype__scan(
  global: true | null,
  this_: unknown,
  code: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
  loader: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern2<JSTranspiler, typeof JSTranspiler>(this_, JSTranspiler);
    const code2 = stringOrJsBytesFromExtern(code);
    const result = caught(() => wrapped.value.scan(code2, loader), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TranspilerPrototype__scanImports(
  global: true | null,
  this_: unknown,
  code: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
  loader: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern2<JSTranspiler, typeof JSTranspiler>(this_, JSTranspiler);
    const code2 = stringOrJsBytesFromExtern(code);
    const result = caught(() => wrapped.value.scanImports(code2, loader), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TranspilerPrototype__transform(
  global: true | null,
  this_: unknown,
  code: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
  loader: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern2<JSTranspiler, typeof JSTranspiler>(this_, JSTranspiler);
    const code2 = stringOrJsBytesFromExtern(code);
    const result = caught(() => wrapped.value.transform(this_, code2, loader), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TranspilerPrototype__transformSync(
  global: true | null,
  this_: unknown,
  code: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
  loaderOrContext: JSValue,
  context: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern2<JSTranspiler, typeof JSTranspiler>(this_, JSTranspiler);
    const code2 = stringOrJsBytesFromExtern(code);
    const loaderOrContext2 = loaderOrContext;
    const result = caught(() => wrapped.value.transformSync(code2, loaderOrContext2, context), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsStringLiteral(value), "Transpiler.transformSync", "string");
  });
}

class TranspilerExports implements Value {
  constructor(
    readonly eliminate: JSValue | null,
    readonly replace: JSValue | null,
  ) {}

  static fromExtern(value: ExternTranspilerExports): TranspilerExports {
    return new TranspilerExports(value.eliminate.isEmpty() ? null : value.eliminate, value.replace.isEmpty() ? null : value.replace);
  }
}

export class ExternTranspilerExports implements Value {
  constructor(
    readonly eliminate: JSValue,
    readonly replace: JSValue,
  ) {}
}

export const enum TranspilerExternalKind {
  Name,
  Names,
}
export type TranspilerExternal =
  | { readonly kind: TranspilerExternalKind.Name; readonly value: CoreString }
  | { readonly kind: TranspilerExternalKind.Names; readonly value: Pinned<Vec<CoreString>> };

export class ExternTranspilerExternal implements Value {
  constructor(
    readonly data: ExternTranspilerExternalData,
    readonly tag: u8,
  ) {}
}

export class ExternTranspilerExternalData implements Value {
  constructor(
    readonly name: Pinned<WTFStringImplStruct> | null,
    readonly names: Pinned<Vec<Pinned<WTFStringImplStruct> | null>>,
  ) {}
}

function transpilerExternalFromExtern(value: ExternTranspilerExternal): TranspilerExternal {
  if (value.tag === 0) return { kind: TranspilerExternalKind.Name, value: adoptString(value.data.name) };
  if (value.tag === 1) {
    return {
      kind: TranspilerExternalKind.Names,
      value: pinned(externVectorIntoVecWith2(value.data.names, value => adoptString(value))),
    };
  }
  unreachable();
}

class TranspilerMinifyOptions implements Value {
  constructor(
    readonly whitespace: boolean | null,
    readonly syntax: boolean | null,
    readonly identifiers: boolean | null,
  ) {}

  static fromExtern(value: ExternTranspilerMinifyOptions): TranspilerMinifyOptions {
    return new TranspilerMinifyOptions(value.whitespace, value.syntax, value.identifiers);
  }
}

export class ExternTranspilerMinifyOptions implements Value {
  constructor(
    readonly whitespace: boolean | null,
    readonly syntax: boolean | null,
    readonly identifiers: boolean | null,
  ) {}
}

export const enum TranspilerMinifyKind {
  All,
  Options,
}
export type TranspilerMinify =
  | { readonly kind: TranspilerMinifyKind.All; readonly value: boolean }
  | { readonly kind: TranspilerMinifyKind.Options; readonly value: TranspilerMinifyOptions };

export class ExternTranspilerMinify implements Value {
  constructor(
    readonly data: ExternTranspilerMinifyData,
    readonly tag: u8,
  ) {}
}

export class ExternTranspilerMinifyData implements Value {
  constructor(
    readonly all: boolean,
    readonly options: ExternTranspilerMinifyOptions,
  ) {}
}

function transpilerMinifyFromExtern(value: ExternTranspilerMinify): TranspilerMinify {
  if (value.tag === 0) return { kind: TranspilerMinifyKind.All, value: value.data.all };
  if (value.tag === 1) return { kind: TranspilerMinifyKind.Options, value: TranspilerMinifyOptions.fromExtern(value.data.options) };
  unreachable();
}

export const enum TranspilerSourcemapKind {
  Enabled,
  Mode,
}
export type TranspilerSourcemap =
  | { readonly kind: TranspilerSourcemapKind.Enabled; readonly value: boolean }
  | { readonly kind: TranspilerSourcemapKind.Mode; readonly value: Bytes };

export class ExternTranspilerSourcemap implements Value {
  constructor(
    readonly data: ExternTranspilerSourcemapData,
    readonly tag: u8,
  ) {}
}

export class ExternTranspilerSourcemapData implements Value {
  constructor(
    readonly enabled: boolean,
    readonly mode: Bytes | null,
  ) {}
}

function transpilerSourcemapFromExtern(value: ExternTranspilerSourcemap): TranspilerSourcemap {
  if (value.tag === 0) return { kind: TranspilerSourcemapKind.Enabled, value: value.data.enabled };
  if (value.tag === 1) return { kind: TranspilerSourcemapKind.Mode, value: externBytesGet(value.data.mode) };
  unreachable();
}

export class TranspilerOptions implements Value {
  constructor(
    readonly define: JSValue | null,
    readonly external: TranspilerExternal | null,
    readonly loader: JSValue,
    public target: Bytes | null,
    readonly tsconfig: JSValue,
    readonly macro: JSValue | null,
    readonly autoImportJsx: boolean | null,
    readonly allowBunRuntime: boolean | null,
    readonly inlining: boolean | null,
    readonly minifyWhitespace: boolean | null,
    readonly deadCodeElimination: boolean | null,
    readonly replMode: boolean | null,
    readonly minify: TranspilerMinify | null,
    readonly sourcemap: TranspilerSourcemap | null,
    readonly packages: Bytes | null,
    readonly treeShaking: boolean | null,
    readonly trimUnusedImports: boolean | null,
    readonly exports: TranspilerExports | null,
    readonly logLevel: Bytes | null,
  ) {}

  static fromExtern(value: Pinned<ExternTranspilerOptions>): Pinned<TranspilerOptions> {
    const define = value.define.isEmpty() ? null : value.define;
    const external = value.external;
    const transpilerExternal = external !== null ? transpilerExternalFromExtern(external) : null;
    const macro = value.macro.isEmpty() ? null : value.macro;
    const minify = value.minify;
    const sourcemap = value.sourcemap;
    const exports = value.exports;
    return new TranspilerOptions(
      define,
      transpilerExternal,
      value.loader,
      value.target,
      value.tsconfig,
      macro,
      value.autoImportJsx,
      value.allowBunRuntime,
      value.inlining,
      value.minifyWhitespace,
      value.deadCodeElimination,
      value.replMode,
      minify !== null ? transpilerMinifyFromExtern(minify) : null,
      sourcemap !== null ? transpilerSourcemapFromExtern(sourcemap) : null,
      value.packages,
      value.treeShaking,
      value.trimUnusedImports,
      exports !== null ? TranspilerExports.fromExtern(exports) : null,
      value.logLevel,
    );
  }
}

export class ExternTranspilerOptions implements Value {
  constructor(
    readonly define: JSValue,
    readonly external: ExternTranspilerExternal | null,
    readonly loader: JSValue,
    public target: Bytes | null,
    readonly tsconfig: JSValue,
    readonly macro: JSValue,
    readonly autoImportJsx: boolean | null,
    readonly allowBunRuntime: boolean | null,
    readonly inlining: boolean | null,
    readonly minifyWhitespace: boolean | null,
    readonly deadCodeElimination: boolean | null,
    readonly replMode: boolean | null,
    readonly minify: ExternTranspilerMinify | null,
    readonly sourcemap: ExternTranspilerSourcemap | null,
    readonly packages: Bytes | null,
    readonly treeShaking: boolean | null,
    readonly trimUnusedImports: boolean | null,
    readonly exports: ExternTranspilerExports | null,
    readonly logLevel: Bytes | null,
  ) {}
}

export function Bun__Bindgen__XMLObject__parse(
  global: true | null,
  input: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
  options: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const input2 = stringOrJsBytesFromExtern(input);
    const result = caught(() => parse(input2, options), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__XMLObject__stringify(global: true | null, value: JSValue, replacer: JSValue, space: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const replacer2 = replacer;
    const result = caught(() => stringify(value2, replacer2, space), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export class FeatureData implements Value {
  constructor(
    readonly features: Pinned<Vec<CoreString>>,
    readonly version: CoreString,
    readonly isCanary: boolean,
    readonly revision: CoreString,
    readonly generatedAt: u64,
  ) {}

  intoJs(): JSValue {
    const values = stringArray(this.features);
    const values2 = toJsString(this.version);
    const values3 = bool(this.isCanary);
    const values4 = toJsString(this.revision);
    const values5 = toJsU64(this.generatedAt);
    return toJsObject(373, 18, true, [values, values2, values3, values4, values5]);
  }
}

export function Bun__Bindgen__CrashHandlerJsc__getMachOImageZeroOffset(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<number | null>(getMachOImageZeroOffset(), value => {
      if (value !== null) return toJsF64(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__CrashHandlerJsc__getFeatureData(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(getFeatureData(), value => value.intoJs());
  });
}

export function Bun__Bindgen__CrashHandlerJsc__segfault(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    segfault();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__segfaultHoldingThreadSuspendLock(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    segfaultHoldingThreadSuspendLock();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__segfaultInDll(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    segfaultInDll();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__panic(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    panic();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__rustPanic(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    rustPanic();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__stackOverflow(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    stackOverflow();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__rootError(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    rootError();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__outOfMemory(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    outOfMemory();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__operatorNew(global: true | null, nothrow: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean | null>(operatorNew(nothrow), value => {
      if (value !== null) return bool(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__CrashHandlerJsc__abort(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    abort();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__fastfail(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    fastfail();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__trap(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    trap();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__raiseIgnoringPanicHandler(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    raiseIgnoringPanicHandler();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__CrashHandlerJsc__stackTraceStartsAtSignedReturnAddress(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean | null>(stackTraceStartsAtSignedReturnAddress(), value => {
      if (value !== null) return bool(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function routesSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

export function Bun__Bindgen__FileSystemRouterClass__construct(
  global: true | null,
  structure: unknown,
  options: Pinned<ExternFileSystemRouterOptions> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const options2 = FileSystemRouterOptions.fromExtern(options!.copy());
    const result = caught(() => FileSystemRouter.getConstructor(options2), ThrownBindgenError);
    return hostFnReturn<FileSystemRouter | ThrownBindgenError, FileSystemRouter>(result, value =>
      jsWrapperIntoValue(jsWrapperCreateWithStructure(structure, value, FileSystemRouter)),
    );
  });
}

export function Bun__Bindgen__FileSystemRouterPrototype__match(global: true | null, this_: unknown, input: ExternRoutable): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const input2 = routableFromExtern(input);
    let result: unknown | null | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<FileSystemRouter>(this_).match(input2);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown | null): JSValue => {
      if (value !== null) return jsWrapperIntoValue(value);
      return JS_LOCAL_NULL;
    });
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__MatchedRoute__isInstance(value) || value.isNull(),
      "FileSystemRouter.match",
      "MatchedRoute | null",
    );
  });
}

export function Bun__Bindgen__FileSystemRouterPrototype__reload(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: unknown | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<FileSystemRouter>(this_).reload(this_);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__FileSystemRouter__isInstance(value),
      "FileSystemRouter.reload",
      "FileSystemRouter",
    );
  });
}

export function Bun__Bindgen__FileSystemRouterPrototypeGetter__assetPrefix(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<Bytes | null>(jsWrapperPayloadRef<FileSystemRouter>(this_).getAssetPrefix(), value => {
      if (value !== null) return toJsUtf8(value);
      return JS_LOCAL_NULL;
    });
  });
}

export function Bun__Bindgen__FileSystemRouterPrototypeGetter__origin(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<Bytes | null>(jsWrapperPayloadRef<FileSystemRouter>(this_).getOrigin(), value => {
      if (value !== null) return toJsUtf8(value);
      return JS_LOCAL_NULL;
    });
  });
}

export function Bun__Bindgen__FileSystemRouterPrototypeGetter__routes(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const router = jsWrapperPayloadRef<FileSystemRouter>(this_).router;
    const all = router.getNames();
    const entryPoints = router.getEntryPoints();
    const count = Math.min(all.length, entryPoints.length);
    let x: JSValue;
    let result: JSValue | ThrownBindgenError;
    try {
      const vec = pinned(new Vec<[Bytes, Bytes]>());
      vec.reserve(count);
      for (let i = 0; i < count; i++) vec.push([all[i], entryPoints[i]]);
      result = toJsRecord(vec.all(), (value: Bytes): JSValue => toJsUtf8(value));
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownBindgenError)) {
      x = result;
    } else {
      const error = result.error;
      x = errorIntoHostFnReturn(error);
    }
    return x;
  });
}

export function Bun__Bindgen__FileSystemRouterPrototypeGetter__style(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<RouterStyle>(jsWrapperPayloadRef<FileSystemRouter>(this_).getStyle(), value => routerStyleToJs(value));
  });
}

export class FileSystemRouterOptions implements Value {
  constructor(
    public style: Bytes | null,
    readonly dir: Bytes,
    readonly fileExtensions: Pinned<Vec<Utf8Bytes>> | null,
    readonly assetPrefix: Bytes | null,
    readonly origin: Bytes | null,
  ) {}

  static fromExtern(value: Pinned<ExternFileSystemRouterOptions>): Pinned<FileSystemRouterOptions> {
    const fileExtensions = value.fileExtensions;
    return new FileSystemRouterOptions(
      value.style,
      externBytesGet(value.dir),
      fileExtensions !== null ? externVectorIntoVecWith2(fileExtensions, value => adoptString(value).intoUtf8()) : null,
      value.assetPrefix,
      value.origin,
    );
  }
}

export class ExternFileSystemRouterOptions implements Value {
  constructor(
    public style: Bytes | null,
    readonly dir: Bytes | null,
    readonly fileExtensions: Pinned<Vec<Pinned<WTFStringImplStruct> | null>> | null,
    readonly assetPrefix: Bytes | null,
    readonly origin: Bytes | null,
  ) {}

  copy(): ExternFileSystemRouterOptions {
    return new ExternFileSystemRouterOptions(this.style, this.dir, this.fileExtensions, this.assetPrefix, this.origin);
  }
}

export function Bun__Bindgen__FrameworkFileSystemRouterClass__construct(
  global: true | null,
  structure: unknown,
  options: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => JSFrameworkRouter.getConstructor(options), ThrownJsError);
    return hostFnReturn3<JSFrameworkRouter | ThrownJsError, JSFrameworkRouter>(result, value =>
      jsWrapperIntoValue(jsWrapperCreateWithStructure(structure, value, JSFrameworkRouter)),
    );
  });
}

export function Bun__Bindgen__FrameworkFileSystemRouterPrototype__match(global: true | null, this_: unknown, path: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const path2 = externBytesGet(path);
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<JSFrameworkRouter>(this_).match(path2);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isNull(),
      "FrameworkFileSystemRouter.match",
      "object | null",
    );
  });
}

export function Bun__Bindgen__FrameworkFileSystemRouterPrototype__toJSON(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<JSFrameworkRouter>(this_).toJson();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "FrameworkFileSystemRouter.toJSON", "object");
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__filePath(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<Bytes>(jsWrapperPayloadRef<MatchedRoute>(this_).filePath, value => toJsUtf8(value));
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__kind(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<MatchedRoute>(this_).getKind();
    return hostFnReturn2<RouteKind>(result, value => routeKindToJs(value));
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__name(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<Bytes>(jsWrapperPayloadRef<MatchedRoute>(this_).name, value => toJsUtf8(value));
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__params(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<MatchedRoute>(this_).getParams();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn_JsLocalJSValueBindgenErrorFn(result, value => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "MatchedRoute.params", "object");
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__pathname(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<Bytes>(jsWrapperPayloadRef<MatchedRoute>(this_).getPathname(), value => toJsUtf8(value));
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__query(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<MatchedRoute>(this_).getQuery();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn_JsLocalJSValueBindgenErrorFn(result, value => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "MatchedRoute.query", "object");
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__scriptSrc(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<Pinned<Buf>>(pinned(jsWrapperPayloadRef<MatchedRoute>(this_).getScriptSrc()), value => utf8_VecU8(value));
  });
}

export function Bun__Bindgen__MatchedRoutePrototypeGetter__src(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<Pinned<Buf>>(pinned(jsWrapperPayloadRef<MatchedRoute>(this_).getSrc()), value => utf8_VecU8(value));
  });
}

export const enum RoutableKind {
  Path,
  Request,
  Response,
}
export type Routable =
  | { readonly kind: RoutableKind.Path; readonly value: CoreString }
  | { readonly kind: RoutableKind.Request; readonly value: Pinned<RefPtr<Request>> }
  | { readonly kind: RoutableKind.Response; readonly value: Pinned<RefPtr<Response>> };

export class ExternRoutable implements Value {
  constructor(
    readonly data: ExternRoutableData,
    readonly tag: u8,
  ) {}
}

export class ExternRoutableData implements Value {
  constructor(
    readonly path: Pinned<WTFStringImplStruct> | null,
    readonly request: unknown,
  ) {}
}

function routableFromExtern(value: ExternRoutable): Routable {
  switch (value.tag) {
    case 0:
      return { kind: RoutableKind.Path, value: adoptString(value.data.path) };
    case 1:
      return { kind: RoutableKind.Request, value: classRefFromExtern<Request>(value.data.request) };
    case 2:
      return { kind: RoutableKind.Response, value: classRefFromExtern<Response>(value.data.request) };
    default:
      unreachable();
  }
}

export const enum RouteKind {
  /** `"exact"` */
  Exact,
  /** `"catch-all"` */
  CatchAll,
  /** `"optional-catch-all"` */
  OptionalCatchAll,
  /** `"dynamic"` */
  Dynamic,
}

function routeKindToJs(self: RouteKind): JSValue {
  return enumerationValue(6 + self);
}

export const enum RouterStyle {
  /** `"nextjs"` */
  Nextjs,
}

function routerStyleToJs(self: RouterStyle): JSValue {
  return enumerationValue(10 + self);
}

export function Bun__Bindgen__TrimTesting__readTrimTable(global: true | null, path: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const path2 = externBytesGet(path);
    const result = caught((): Pinned<Buf> => readTrimTable(path2), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | ThrownJsError, Pinned<Buf>>(result, (value: Pinned<Buf>): JSValue => utf8_VecU8(value));
  });
}

export function Bun__Bindgen__TrimTesting__trimExecutable(
  global: true | null,
  path: Bytes | null,
  out: Bytes | null,
  featureNames: Bytes | null,
  usedFeatureNames: Bytes | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const path2 = externBytesGet(path);
    const out2 = externBytesGet(out);
    const featureNames2 = externBytesGet(featureNames);
    const usedFeatureNames2 = externBytesGet(usedFeatureNames);
    const result = caught((): Pinned<Buf> => trimExecutable(path2, out2, featureNames2, usedFeatureNames2), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | ThrownJsError, Pinned<Buf>>(result, (value: Pinned<Buf>): JSValue => utf8_VecU8(value));
  });
}

export function Bun__Bindgen__DevServer__getDeinitCountForTesting(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<usize>(getDeinitCountForTesting(), value => toJsUsize(value));
  });
}

export function Bun__Bindgen__BakePlugins__checkFramework(global: true | null, framework: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => checkFramework(framework), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__BakePlugins__isRestart(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(isRestart(), value => bool(value));
  });
}

export function Bun__Bindgen__BakePlugins__isRestarting(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(isRestarting(), value => bool(value));
  });
}

export function Bun__Bindgen__BakePlugins__restartProcess(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    restartProcess();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__BakePlugins__setConfigPlugins(
  global: true | null,
  plugins: JSValue,
  names: Pinned<Vec<Pinned<WTFStringImplStruct> | null>>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const names2 = pinned(externVectorIntoVecWith2(names, value => adoptString(value).intoUtf8()));
    setConfigPlugins(plugins, names2);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__BakePlugins__setPages(global: true | null, framework: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    setPages(framework);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export const enum RoutePatternKind {
  /** `"page"` */
  Page,
  /** `"layout"` */
  Layout,
  /** `"extra"` */
  Extra,
}

function routePatternKindToJs(self: RoutePatternKind): JSValue {
  return enumerationValue(11 + self);
}

export class RoutePattern implements Value {
  constructor(
    readonly kind: RoutePatternKind,
    readonly pattern: Pinned<Buf>,
  ) {}

  intoJs(): JSValue {
    const values = routePatternKindToJs(this.kind);
    const values2 = utf8_VecU8(this.pattern);
    return toJsObject(396, 20, true, [values, values2]);
  }
}

export function Bun__Bindgen__FrameworkRouter__parseRoutePattern(global: true | null, style: JSValue, filepath: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const filepath2 = externBytesGet(filepath);
    const result = caught(() => JSFrameworkRouter.parseRoutePattern(style, filepath2), ThrownJsError);
    return hostFnReturn3<RoutePattern | null | ThrownJsError, RoutePattern | null>(result, value => {
      if (value !== null) return value.intoJs();
      return JS_LOCAL_NULL;
    });
  });
}

export function Bun__Bindgen__CheckerQueriesTesting__describeCheckerQueries(
  global: true | null,
  entryPoint: Bytes | null,
  threads: i32 | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const entryPoint2 = externBytesGet(entryPoint);
    const result = caught(() => describeCheckerQueries(entryPoint2, threads), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | null | ThrownJsError, Pinned<Buf> | null>(result, value => {
      if (value !== null) return utf8_VecU8(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export const enum TarballEntryKind {
  /** `"block_device"` */
  BlockDevice,
  /** `"character_device"` */
  CharacterDevice,
  /** `"directory"` */
  Directory,
  /** `"named_pipe"` */
  NamedPipe,
  /** `"sym_link"` */
  SymLink,
  /** `"file"` */
  File,
  /** `"unix_domain_socket"` */
  UnixDomainSocket,
  /** `"whiteout"` */
  Whiteout,
  /** `"door"` */
  Door,
  /** `"event_port"` */
  EventPort,
  /** `"unknown"` */
  Unknown,
}

function tarballEntryKindToJs(self: TarballEntryKind): JSValue {
  return enumerationValue(14 + self);
}

export class TarballEntry implements Value {
  constructor(
    readonly pathname: CoreString,
    readonly kind: TarballEntryKind,
    public perm: number,
    public contents: CoreString | null,
  ) {}

  intoJs(this: Pinned<TarballEntry>): JSValue {
    const string2 = toJsString(this.pathname);
    const js = tarballEntryKindToJs(this.kind);
    const f642 = toJsF64(this.perm);
    const value = this.contents;
    const values = value !== null ? toJsString(value) : JSVALUE_ZERO;
    return toJsObject(398, 21, false, [string2, js, f642, values]);
  }
}

export class Tarball implements Value {
  constructor(
    readonly entries: Pinned<Vec<Pinned<TarballEntry>>>,
    readonly size: usize,
    readonly shasum: CoreString,
    readonly integrity: Pinned<Buf>,
  ) {}

  intoJs(): JSValue {
    const values = array(this.entries, value => value.intoJs());
    const values2 = toJsUsize(this.size);
    const values3 = toJsString(this.shasum);
    const values4 = utf8_VecU8(this.integrity);
    return toJsObject(402, 22, true, [values, values2, values3, values4]);
  }
}

export function Bun__Bindgen__PackCommand__readTarball(global: true | null, tarballPath: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const tarballPath2 = externBytesGet(tarballPath);
    const result = caught(() => readTarball(tarballPath2), ThrownBindgenError);
    return hostFnReturn<Tarball | ThrownBindgenError, Tarball>(result, value => value.intoJs());
  });
}

export function Bun__Bindgen__CodeResolverTesting__describeCodeGraph(
  global: true | null,
  entryPoints: Bytes | null,
  conditions: Bytes | null,
  threads: i32,
  defines: Bytes | null,
  features: Bytes | null,
  workingDirectory: Bytes | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const entryPoints2 = externBytesGet(entryPoints);
    const conditions2 = externBytesGet(conditions);
    const defines2 = externBytesGet(defines);
    const features2 = externBytesGet(features);
    const workingDirectory2 = externBytesGet(workingDirectory);
    const result = caught(
      () => describeCodeGraph(entryPoints2, conditions2, threads, defines2, features2, workingDirectory2),
      ThrownJsError,
    );
    return hostFnReturn3<Pinned<Buf> | null | ThrownJsError, Pinned<Buf> | null>(result, value => {
      if (value !== null) return utf8_VecU8(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__CodeResolverTesting__resolveComputedSpecifier(
  global: true | null,
  importer: Bytes | null,
  prefix: Bytes | null,
  suffix: Bytes | null,
  kind: Bytes | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const importer2 = externBytesGet(importer);
    const prefix2 = externBytesGet(prefix);
    const suffix2 = externBytesGet(suffix);
    const kind2 = externBytesGet(kind);
    const result = caught(() => resolveComputedSpecifier(importer2, prefix2, suffix2, kind2), ThrownJsError);
    return hostFnReturn3<Pinned<Buf> | null | ThrownJsError, Pinned<Buf> | null>(result, value => {
      if (value !== null) return utf8_VecU8(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function Bun__Bindgen__JscHooks__onRejectPreload(global: true | null, value: JSValue, pending: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const error = value;
    const result = failureOf(() => onRejectPreload(error, pending), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__JscHooks__onResolvePreload(global: true | null, value: JSValue, pending: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = failureOf(() => onResolvePreload(value2, pending), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__LinearFifoTesting__orderedRemoveProbe(global: true | null, scenario: i32): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = orderedRemoveProbe(scenario);
    const result2 = caught((): JSValue => createArray(result, (value: i32): JSValue => toJsI32(value)), ThrownBindgenError);
    const x = !(result2 instanceof ThrownBindgenError) ? result2 : errorIntoHostFnReturn(result2.error);
    return x;
  });
}

export function Bun__Bindgen__ZipEncoderPrototype__push(global: true | null, this_: unknown, chunk: Bytes | null, from: usize): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const chunk2 = externBytesGet(chunk);
    let result: usize | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipEncoder>(this_).push(chunk2, from);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<usize | ThrownBindgenError, usize>(result, value => toJsUsize(value));
  });
}

export function Bun__Bindgen__ZipEncoderPrototype__flush(global: true | null, this_: unknown, isLast: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<ZipEncoder>(this_).flush(isLast), value => value);
  });
}

export function Bun__Bindgen__ZipEncoderPrototype__finish(global: true | null, this_: unknown, compressedSize: u64): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ZipEncoder>(this_).finish(compressedSize);
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipMember__isInstance(value), "ZipEncoder.finish", "ZipMember");
  });
}

export function Bun__Bindgen__ZipEncoderPrototype__close(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ZipEncoder>(this_).close();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ZipEncoderPrototypeGetter__isFull(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(jsWrapperPayloadRef<ZipEncoder>(this_).getIsFull(), value => bool(value));
  });
}

export function Bun__Bindgen__ZipIndexPrototype__names(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: Pinned<Vec<CoreString>> | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipIndex>(this_).names();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<Pinned<Vec<CoreString>> | ThrownBindgenError, Pinned<Vec<CoreString>>>(result, value => stringArray(value));
  });
}

export function Bun__Bindgen__ZipIndexPrototype__comment(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipIndex>(this_).comment();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsStringLiteral(value), "ZipIndex.comment", "string");
  });
}

export function Bun__Bindgen__ZipIndexPrototype__rawComment(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipIndex>(this_).rawComment();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipIndexPrototype__check(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: true | ThrownBindgenError;
    try {
      jsWrapperPayloadRef<ZipIndex>(this_).check();
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn_UnitBindgenErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ZipIndexPrototype__member(global: true | null, this_: unknown, index: usize): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(jsWrapperPayloadRef<ZipIndex>(this_).member(index), value => {
      if (value !== null) return jsWrapperIntoValue(value);
      return JS_LOCAL_UNDEFINED;
    });
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ZipMember__isInstance(value) || value.isUndefined(),
      "ZipIndex.member",
      "ZipMember | undefined",
    );
  });
}

export function Bun__Bindgen__ZipIndexPrototypeGetter__appendOffset(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u64 | null>(jsWrapperPayloadRef<ZipIndex>(this_).getAppendOffset(), value => {
      if (value !== null) return toJsU64(value);
      return JS_LOCAL_UNDEFINED;
    });
  });
}

export function compressedSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

export function Bun__Bindgen__ZipMemberPrototype__nameBuffer(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).nameBuffer();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipMemberPrototype__comment(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).comment();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsStringLiteral(value), "ZipMember.comment", "string");
  });
}

export function Bun__Bindgen__ZipMemberPrototype__modified(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: number | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).modified();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<number | ThrownBindgenError, number>(result, value => toJsF64(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototype__contentOfFile(global: true | null, this_: unknown, fd: i32, verify: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<ZipMember>(this_).contentOfFile(fd, verify), value => value);
  });
}

export function Bun__Bindgen__ZipMemberPrototype__contentOfBytes(
  global: true | null,
  this_: unknown,
  bytes: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
  verify: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const caught2 = caught(() => pinnedBytesFromExtern(bytes), ThrownBindgenError);
    if (caught2 instanceof ThrownBindgenError) {
      const error = caught2.error;
      return errorIntoHostFnReturn(error);
    }
    let bytes22Lives = true;
    try {
      const ref = jsWrapperPayloadRef<ZipMember>(this_);
      bytes22Lives = false;
      return hostFnReturn2(ref.contentOfBytes(caught2, verify), value => value);
    } finally {
      if (bytes22Lives) dropBindgenPinnedBytes(caught2);
    }
  });
}

export function Bun__Bindgen__ZipMemberPrototype__contentOfFileSync(
  global: true | null,
  this_: unknown,
  fd: i32,
  verify: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).contentOfFileSync(fd, verify);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipMemberPrototype__contentOfBytesSync(
  global: true | null,
  this_: unknown,
  bytes: Bytes | null,
  verify: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const bytes2 = externBytesGet(bytes);
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).contentOfBytesSync(bytes2, verify);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipMemberPrototype__reader(global: true | null, this_: unknown, isInFile: boolean, verify: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: unknown | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).reader(isInFile, verify);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipReader__isInstance(value), "ZipMember.reader", "ZipReader");
  });
}

export function Bun__Bindgen__ZipMemberPrototype__compress(
  global: true | null,
  this_: unknown,
  data: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
  method: u16,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const caught2 = caught(() => pinnedBytesFromExtern(data), ThrownBindgenError);
    if (caught2 instanceof ThrownBindgenError) {
      const error = caught2.error;
      return errorIntoHostFnReturn(error);
    }
    let data22Lives = true;
    try {
      const ref = jsWrapperPayloadRef<ZipMember>(this_);
      data22Lives = false;
      return hostFnReturn2(ref.compress(caught2, method), value => value);
    } finally {
      if (data22Lives) dropBindgenPinnedBytes(caught2);
    }
  });
}

export function Bun__Bindgen__ZipMemberPrototype__compressSync(
  global: true | null,
  this_: unknown,
  data: Bytes | null,
  method: u16,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const data2 = externBytesGet(data);
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).compressSync(data2, method);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipMember__isInstance(value), "ZipMember.compressSync", "ZipMember");
  });
}

export function Bun__Bindgen__ZipMemberPrototype__streamed(global: true | null, this_: unknown, method: u16, expectedSize: u64): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ZipMember>(this_).streamed(method, expectedSize);
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipMember__isInstance(value), "ZipMember.streamed", "ZipMember");
  });
}

export function Bun__Bindgen__ZipMemberPrototype__localHeader(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).localHeader();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipMemberPrototype__descriptor(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).descriptor();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipMemberPrototype__copy(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: unknown | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipMember>(this_).copy();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipMember__isInstance(value), "ZipMember.copy", "ZipMember");
  });
}

export function Bun__Bindgen__ZipMemberPrototype__placedAt(
  global: true | null,
  this_: unknown,
  localOffset: u64,
  dataOffset: u64,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ZipMember>(this_).placedAt(localOffset, dataOffset);
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipMember__isInstance(value), "ZipMember.placedAt", "ZipMember");
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__method(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u16>(jsWrapperPayloadRef<ZipMember>(this_).contents.method, value => toJsU16(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__flags(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u16>(jsWrapperPayloadRef<ZipMember>(this_).flags, value => toJsU16(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__crc32(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u32>(jsWrapperPayloadRef<ZipMember>(this_).contents.crc32, value => toJsU32(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__size(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<number>(jsWrapperPayloadRef<ZipMember>(this_).getSize(), value => toJsF64(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__compressedSize(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<number>(Number(jsWrapperPayloadRef<ZipMember>(this_).contents.compressedSize), value => toJsF64(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__dataOffset(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<number>(Number(jsWrapperPayloadRef<ZipMember>(this_).contents.offset), value => toJsF64(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__mode(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u32>(jsWrapperPayloadRef<ZipMember>(this_).getMode(), value => toJsU32(value));
  });
}

export function Bun__Bindgen__ZipMemberPrototypeGetter__isSymlink(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(jsWrapperPayloadRef<ZipMember>(this_).getIsSymlink(), value => bool(value));
  });
}

export function Bun__Bindgen__ZipReaderPrototype__readFile(global: true | null, this_: unknown, fd: i32): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<ZipReader>(this_).readFile(fd), value => value);
  });
}

export function Bun__Bindgen__ZipReaderPrototype__readBytes(
  global: true | null,
  this_: unknown,
  bytes: ExternWithValue<Pinned<WTFStringImplStruct> | null>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const caught2 = caught(() => pinnedBytesFromExtern(bytes), ThrownBindgenError);
    if (caught2 instanceof ThrownBindgenError) {
      const error = caught2.error;
      return errorIntoHostFnReturn(error);
    }
    let bytes22Lives = true;
    try {
      const ref = jsWrapperPayloadRef<ZipReader>(this_);
      bytes22Lives = false;
      return hostFnReturn2(ref.readBytes(caught2), value => value);
    } finally {
      if (bytes22Lives) dropBindgenPinnedBytes(caught2);
    }
  });
}

export function Bun__Bindgen__ZipReaderPrototype__close(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ZipReader>(this_).close();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ZipReaderPrototypeGetter__isDone(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(jsWrapperPayloadRef<ZipReader>(this_).getIsDone(), value => bool(value));
  });
}

export function Bun__Bindgen__ZipWriterPrototype__add(global: true | null, this_: unknown, member: unknown, localOffset: u64): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const member2 = jsWrapperPayloadRef<ZipMember>(member);
    let result: true | ThrownBindgenError;
    try {
      jsWrapperPayloadRef<ZipWriter>(this_).add(member2, localOffset);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn_UnitBindgenErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ZipWriterPrototype__keep(global: true | null, this_: unknown, member: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const member2 = jsWrapperPayloadRef<ZipMember>(member);
    let result: true | ThrownBindgenError;
    try {
      jsWrapperPayloadRef<ZipWriter>(this_).keep(member2);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn_UnitBindgenErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ZipWriterPrototype__addCopy(
  global: true | null,
  this_: unknown,
  member: unknown,
  bytes: Bytes | null,
  localOffset: u64,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const member2 = jsWrapperPayloadRef<ZipMember>(member);
    const bytes2 = externBytesGet(bytes);
    let result: usize | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipWriter>(this_).addCopy(member2, bytes2, localOffset);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<usize | ThrownBindgenError, usize>(result, value => toJsUsize(value));
  });
}

export function Bun__Bindgen__ZipWriterPrototype__take(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipWriter>(this_).take(this_);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipWriterPrototype__pass(global: true | null, this_: unknown, bytes: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const bytes2 = externBytesGet(bytes);
    let result: true | ThrownBindgenError;
    try {
      jsWrapperPayloadRef<ZipWriter>(this_).pass(this_, bytes2);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn_UnitBindgenErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ZipWriterPrototype__finish(global: true | null, this_: unknown, offset: u64, comment: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const comment2 = externBytesGet(comment);
    let result: JSValue | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ZipWriter>(this_).finish(offset, comment2);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    return hostFnReturn<JSValue | ThrownBindgenError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ZipWriterPrototype__close(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ZipWriter>(this_).close();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__NodeZipBinding__createEncoder(global: true | null, member: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const member2 = jsWrapperPayloadRef<ZipMember>(member);
    const returned = hostFnReturn2(createEncoder(member2), value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipEncoder__isInstance(value), "NodeZipBinding.createEncoder", "ZipEncoder");
  });
}

export function Bun__Bindgen__NodeZipBinding__createMember(
  global: true | null,
  name: Bytes | null,
  comment: Bytes | null,
  isSymlink: boolean,
  mode: u32,
  modified: number,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const name2 = externBytesGet(name);
    const comment2 = externBytesGet(comment);
    const result = caught(() => createMember(name2, comment2, isSymlink, mode, modified), ThrownBindgenError);
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipMember__isInstance(value), "NodeZipBinding.createMember", "ZipMember");
  });
}

export function Bun__Bindgen__NodeZipBinding__createWriter(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(createWriter(), value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipWriter__isInstance(value), "NodeZipBinding.createWriter", "ZipWriter");
  });
}

export function Bun__Bindgen__NodeZipBinding__openIndex(global: true | null, fd: i32): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(openIndex(fd), value => value);
  });
}

export function Bun__Bindgen__NodeZipBinding__openIndexSync(global: true | null, fd: i32): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => openIndexSync(fd), ThrownBindgenError);
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipIndex__isInstance(value), "NodeZipBinding.openIndexSync", "ZipIndex");
  });
}

export function Bun__Bindgen__NodeZipBinding__readIndex(global: true | null, bytes: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const bytes2 = externBytesGet(bytes);
    const result = caught(() => readIndex(bytes2), ThrownBindgenError);
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ZipIndex__isInstance(value), "NodeZipBinding.readIndex", "ZipIndex");
  });
}

function jsHTMLBundleFromJs(value: JSValue): WrapperGuard<HTMLBundle> | null {
  "use inline";
  return WrapperGuard.new<HTMLBundle>(value, Bun__Bindgen__HTMLBundle__fromJS(value) as HTMLBundle | null);
}

/** A new JS object, which owns `this`. */
export function toJs(this_: Pinned<RefPtr<HTMLBundle>>): JSValue {
  return Bun__Bindgen__HTMLBundle__create(this_);
}

/** As `fromJs`, a new ref on the struct. */
export function refFromJs(value: JSValue): Pinned<RefPtr<HTMLBundle>> | null {
  const wrapperGuard = jsHTMLBundleFromJs(value);
  return wrapperGuard !== null
    ? RefPtr.initRef_2<HTMLBundle>(wrapperGuard.asPtr(), refCountRcAssertValid_HTMLBundle2, refCountRcRef_HTMLBundle2)
    : null;
}

export function Bun__Bindgen__HTMLBundlePrototypeGetter__index(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const wrapped = classRefFromExtern2<HTMLBundle, typeof HTMLBundle>(this_, HTMLBundle);
    return hostFnReturn2<Bytes>(wrapped.value.path, value => toJsUtf8(value));
  });
}

export class ServeSwitches implements Value {
  constructor(
    readonly reusePort: boolean | null,
    readonly ipv6Only: boolean,
    readonly http3: boolean,
    readonly http2: boolean,
    readonly http1: boolean,
  ) {}
}

export function Bun__Bindgen__ServerBody__onRejectPlugins(global: true | null, value: JSValue, context: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const errorJs = value;
    const context2 = context as ServePlugins | null;
    onRejectPlugins(errorJs, context2);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ServerBody__onResolvePlugins(global: true | null, value: JSValue, context: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const pluginsResult = value;
    const context2 = context as ServePlugins | null;
    onResolvePlugins(pluginsResult, context2);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export const enum ALPNProtocolsKind {
  None,
  String,
  Buffer,
}
export type ALPNProtocols =
  | { readonly kind: ALPNProtocolsKind.None }
  | { readonly kind: ALPNProtocolsKind.String; readonly value: CoreString }
  | { readonly kind: ALPNProtocolsKind.Buffer; readonly value: ExternalShared<JSObject> };

export class ExternALPNProtocols implements Value {
  constructor(
    readonly data: ExternALPNProtocolsData,
    readonly tag: u8,
  ) {}
}

export class ExternALPNProtocolsData implements Value {
  constructor(
    readonly string_: Pinned<WTFStringImplStruct> | null,
    readonly buffer: unknown,
  ) {}
}

function alpnProtocolsFromExtern(value: ExternALPNProtocols): ALPNProtocols {
  switch (value.tag) {
    case 0:
      return { kind: ALPNProtocolsKind.None };
    case 1:
      return { kind: ALPNProtocolsKind.String, value: adoptString(value.data.string_) };
    case 2:
      return { kind: ALPNProtocolsKind.Buffer, value: ExternalShared.adopt<JSObject>(value.data.buffer as JSObject | null) };
    default:
      unreachable();
  }
}

export const enum TLSOptionsSingleFileKind {
  String,
  Buffer,
  File,
}
export type TLSOptionsSingleFile =
  | { readonly kind: TLSOptionsSingleFileKind.String; readonly value: CoreString }
  | { readonly kind: TLSOptionsSingleFileKind.Buffer; readonly value: ExternalShared<JSObject> }
  | { readonly kind: TLSOptionsSingleFileKind.File; readonly value: ExternalShared<Blob> };

export class ExternTLSOptionsSingleFile implements Value {
  constructor(
    readonly data: ExternTLSOptionsSingleFileData,
    readonly tag: u8,
  ) {}
}

export class ExternTLSOptionsSingleFileData implements Value {
  constructor(
    readonly string_: Pinned<WTFStringImplStruct> | null,
    readonly buffer: unknown,
  ) {}
}

function tlsOptionsSingleFileFromExtern(value: ExternTLSOptionsSingleFile): TLSOptionsSingleFile {
  switch (value.tag) {
    case 0:
      return { kind: TLSOptionsSingleFileKind.String, value: adoptString(value.data.string_) };
    case 1:
      return { kind: TLSOptionsSingleFileKind.Buffer, value: ExternalShared.adopt<JSObject>(value.data.buffer as JSObject | null) };
    case 2:
      return { kind: TLSOptionsSingleFileKind.File, value: ExternalShared.adopt<Blob>(value.data.buffer as Blob | null) };
    default:
      unreachable();
  }
}

export const enum TLSOptionsFileKind {
  None,
  String,
  Buffer,
  File,
  Array,
}
export type TLSOptionsFile =
  | { readonly kind: TLSOptionsFileKind.None }
  | { readonly kind: TLSOptionsFileKind.String; readonly value: CoreString }
  | { readonly kind: TLSOptionsFileKind.Buffer; readonly value: ExternalShared<JSObject> }
  | { readonly kind: TLSOptionsFileKind.File; readonly value: ExternalShared<Blob> }
  | { readonly kind: TLSOptionsFileKind.Array; readonly value: Pinned<Vec<TLSOptionsSingleFile>> };

export class ExternTLSOptionsFile implements Value {
  constructor(
    readonly data: ExternTLSOptionsFileData,
    readonly tag: u8,
  ) {}
}

export class ExternTLSOptionsFileData implements Value {
  constructor(
    readonly string_: Pinned<WTFStringImplStruct> | null,
    readonly buffer: unknown,
    readonly array: Pinned<Vec<ExternTLSOptionsSingleFile>>,
  ) {}
}

function tlsOptionsFileFromExtern(value: ExternTLSOptionsFile): TLSOptionsFile {
  switch (value.tag) {
    case 0:
      return { kind: TLSOptionsFileKind.None };
    case 1:
      return { kind: TLSOptionsFileKind.String, value: adoptString(value.data.string_) };
    case 2:
      return { kind: TLSOptionsFileKind.Buffer, value: ExternalShared.adopt<JSObject>(value.data.buffer as JSObject | null) };
    case 3:
      return { kind: TLSOptionsFileKind.File, value: ExternalShared.adopt<Blob>(value.data.buffer as Blob | null) };
    case 4:
      return {
        kind: TLSOptionsFileKind.Array,
        value: pinned(externVectorIntoVecWith(value.data.array, value => tlsOptionsSingleFileFromExtern(value))),
      };
    default:
      unreachable();
  }
}

export const enum TLSVersionKind {
  None,
  Name,
  Code,
}
export type TLSVersion =
  | { readonly kind: TLSVersionKind.None }
  | { readonly kind: TLSVersionKind.Name; readonly value: CoreString }
  | { readonly kind: TLSVersionKind.Code; readonly value: i32 };

export class ExternTLSVersion implements Value {
  constructor(
    readonly data: ExternTLSVersionData,
    readonly tag: u8,
  ) {}
}

export class ExternTLSVersionData implements Value {
  constructor(
    readonly name: Pinned<WTFStringImplStruct> | null,
    readonly code: i32,
  ) {}
}

function tlsVersionFromExtern(value: ExternTLSVersion): TLSVersion {
  switch (value.tag) {
    case 0:
      return { kind: TLSVersionKind.None };
    case 1:
      return { kind: TLSVersionKind.Name, value: adoptString(value.data.name) };
    case 2:
      return { kind: TLSVersionKind.Code, value: value.data.code };
    default:
      unreachable();
  }
}

export class TLSOptions implements Value {
  constructor(
    readonly passphrase: CoreString | null,
    readonly dhParamsFile: CoreString | null,
    readonly serverName: CoreString | null,
    public lowMemoryMode: boolean,
    readonly rejectUnauthorized: boolean | null,
    readonly requestCert: boolean,
    readonly ca: TLSOptionsFile,
    readonly cert: TLSOptionsFile,
    readonly key: TLSOptionsFile,
    readonly secureOptions: u32,
    readonly sslMinVersion: TLSVersion,
    readonly sslMaxVersion: TLSVersion,
    readonly keyFile: CoreString | null,
    readonly certFile: CoreString | null,
    readonly caFile: CoreString | null,
    readonly alpnProtocols: ALPNProtocols,
    readonly ciphers: CoreString | null,
    readonly clientRenegotiationLimit: u32,
    readonly clientRenegotiationWindow: u32,
    readonly crl: TLSOptionsFile,
    readonly allowPartialTrustChain: boolean,
    readonly sessionTimeout: i32,
    readonly sigalgs: CoreString | null,
    readonly ecdhCurve: CoreString | null,
  ) {}

  static fromExtern(value: Pinned<ExternTLSOptions>): Pinned<TLSOptions> {
    return new TLSOptions(
      value.passphrase === null ? null : adoptString(value.passphrase),
      value.dhParamsFile === null ? null : adoptString(value.dhParamsFile),
      value.serverName === null ? null : adoptString(value.serverName),
      value.lowMemoryMode,
      value.rejectUnauthorized,
      value.requestCert,
      tlsOptionsFileFromExtern(value.ca),
      tlsOptionsFileFromExtern(value.cert),
      tlsOptionsFileFromExtern(value.key),
      value.secureOptions,
      tlsVersionFromExtern(value.sslMinVersion),
      tlsVersionFromExtern(value.sslMaxVersion),
      value.keyFile === null ? null : adoptString(value.keyFile),
      value.certFile === null ? null : adoptString(value.certFile),
      value.caFile === null ? null : adoptString(value.caFile),
      alpnProtocolsFromExtern(value.alpnProtocols),
      value.ciphers === null ? null : adoptString(value.ciphers),
      value.clientRenegotiationLimit,
      value.clientRenegotiationWindow,
      tlsOptionsFileFromExtern(value.crl),
      value.allowPartialTrustChain,
      value.sessionTimeout,
      value.sigalgs === null ? null : adoptString(value.sigalgs),
      value.ecdhCurve === null ? null : adoptString(value.ecdhCurve),
    );
  }

  static fromJs(value: JSValue): Pinned<TLSOptions> {
    let result: Pinned<ExternTLSOptions> | null = null as Pinned<ExternTLSOptions> | null;
    callFalseIsThrow(() => {
      if (result === null)
        result = new ExternTLSOptions(
          /* passphrase */ null,
          /* dhParamsFile */ null,
          /* serverName */ null,
          /* lowMemoryMode */ false,
          /* rejectUnauthorized */ null,
          /* requestCert */ false,
          /* ca */ new ExternTLSOptionsFile(new ExternTLSOptionsFileData(null, null, new Vec<ExternTLSOptionsSingleFile>()), 0),
          /* cert */ new ExternTLSOptionsFile(new ExternTLSOptionsFileData(null, null, new Vec<ExternTLSOptionsSingleFile>()), 0),
          /* key */ new ExternTLSOptionsFile(new ExternTLSOptionsFileData(null, null, new Vec<ExternTLSOptionsSingleFile>()), 0),
          /* secureOptions */ 0,
          /* sslMinVersion */ new ExternTLSVersion(new ExternTLSVersionData(null, 0), 0),
          /* sslMaxVersion */ new ExternTLSVersion(new ExternTLSVersionData(null, 0), 0),
          /* keyFile */ null,
          /* certFile */ null,
          /* caFile */ null,
          new ExternALPNProtocols(new ExternALPNProtocolsData(null, null), 0),
          /* ciphers */ null,
          /* clientRenegotiationLimit */ 0,
          /* clientRenegotiationWindow */ 0,
          /* crl */ new ExternTLSOptionsFile(new ExternTLSOptionsFileData(null, null, new Vec<ExternTLSOptionsSingleFile>()), 0),
          /* allowPartialTrustChain */ false,
          /* sessionTimeout */ 0,
          /* sigalgs */ null,
          /* ecdhCurve */ null,
        );
      return Bun__Bindgen__TLSOptions__fromJS(value, result);
    });
    return TLSOptions.fromExtern(result!);
  }
}

export class ExternTLSOptions implements Value {
  constructor(
    public passphrase: Pinned<WTFStringImplStruct> | null,
    public dhParamsFile: Pinned<WTFStringImplStruct> | null,
    public serverName: Pinned<WTFStringImplStruct> | null,
    public lowMemoryMode: boolean,
    public rejectUnauthorized: boolean | null,
    public requestCert: boolean,
    public ca: ExternTLSOptionsFile,
    public cert: ExternTLSOptionsFile,
    public key: ExternTLSOptionsFile,
    public secureOptions: u32,
    public sslMinVersion: ExternTLSVersion,
    public sslMaxVersion: ExternTLSVersion,
    public keyFile: Pinned<WTFStringImplStruct> | null,
    public certFile: Pinned<WTFStringImplStruct> | null,
    public caFile: Pinned<WTFStringImplStruct> | null,
    public alpnProtocols: ExternALPNProtocols,
    public ciphers: Pinned<WTFStringImplStruct> | null,
    public clientRenegotiationLimit: u32,
    public clientRenegotiationWindow: u32,
    public crl: ExternTLSOptionsFile,
    public allowPartialTrustChain: boolean,
    public sessionTimeout: i32,
    public sigalgs: Pinned<WTFStringImplStruct> | null,
    public ecdhCurve: Pinned<WTFStringImplStruct> | null,
  ) {}

  become(this: Pinned<ExternTLSOptions>, other: ExternTLSOptions): void {
    this.passphrase = other.passphrase;
    this.dhParamsFile = other.dhParamsFile;
    this.serverName = other.serverName;
    this.lowMemoryMode = other.lowMemoryMode;
    this.rejectUnauthorized = other.rejectUnauthorized;
    this.requestCert = other.requestCert;
    this.ca = other.ca;
    this.cert = other.cert;
    this.key = other.key;
    this.secureOptions = other.secureOptions;
    this.sslMinVersion = other.sslMinVersion;
    this.sslMaxVersion = other.sslMaxVersion;
    this.keyFile = other.keyFile;
    this.certFile = other.certFile;
    this.caFile = other.caFile;
    this.alpnProtocols = other.alpnProtocols;
    this.ciphers = other.ciphers;
    this.clientRenegotiationLimit = other.clientRenegotiationLimit;
    this.clientRenegotiationWindow = other.clientRenegotiationWindow;
    this.crl = other.crl;
    this.allowPartialTrustChain = other.allowPartialTrustChain;
    this.sessionTimeout = other.sessionTimeout;
    this.sigalgs = other.sigalgs;
    this.ecdhCurve = other.ecdhCurve;
  }
}

export function Bun__Bindgen__SSLConfig__protocolVersionCode(global: true | null, name: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const name2 = externBytesGet(name);
    return hostFnReturn2<i32>(protocolVersionCode(name2), value => toJsI32(value));
  });
}

export function Bun__Bindgen__BunTest__bunTestCatch(global: true | null, value: JSValue, context: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const context2 = context as RefData | null;
    const result = failureOf(() => BunTest.bunTestCatch(value2, context2), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__BunTest__bunTestDoneCallback(global: true | null, thisValue: JSValue, error: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => BunTest.bunTestDoneCallback(thisValue, error), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__BunTest__bunTestThen(global: true | null, value: JSValue, context: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const context2 = context as RefData | null;
    const result = failureOf(() => BunTest.bunTestThen(value2, context2), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__BunTest__hook(
  global: true | null,
  thisValue: JSValue,
  hook: u8,
  first: ExternDescriptionOrCallback,
  second: Gc<Ref<ExternCallbackOrOptions>> | null,
  third: Gc<Ref<ExternCallbackOrOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const firstFromExtern = descriptionOrCallbackFromExtern(first);
    const second2 = callbackOrOptionsFromExtern(second!.value);
    const third2 = callbackOrOptionsFromExtern(third!.value);
    const result = failureOf(() => jsFnsHook(thisValue, hook, firstFromExtern, second2, third2), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

class RetryOptions implements Value {
  constructor(readonly count: number | null) {}

  static fromExtern(value: number | null): RetryOptions {
    return new RetryOptions(value);
  }
}

export const enum RetryKind {
  Count,
  Options,
}
export type Retry =
  { readonly kind: RetryKind.Count; readonly value: number } | { readonly kind: RetryKind.Options; readonly value: RetryOptions };

export class ExternRetry implements Value {
  constructor(
    readonly data: ExternRetryData,
    readonly tag: u8,
  ) {}
}

export class ExternRetryData implements Value {
  constructor(
    readonly count: number,
    readonly options: number | null,
  ) {}
}

function retryFromExtern(value: ExternRetry): Retry {
  if (value.tag === 0) return { kind: RetryKind.Count, value: value.data.count };
  if (value.tag === 1) return { kind: RetryKind.Options, value: RetryOptions.fromExtern(value.data.options) };
  unreachable();
}

class BunTestOptions implements Value {
  constructor(
    public timeout: number | null,
    readonly retry: Retry | null,
    readonly repeats: number | null,
    readonly only: boolean | null,
    readonly skip: boolean | null,
    readonly todo: boolean | null,
    readonly fails: boolean | null,
    readonly shuffle: boolean | null,
    readonly concurrent: boolean | null,
    readonly sequential: boolean | null,
  ) {}

  static fromExtern(value: Pinned<ExternBunTestOptions>): Pinned<BunTestOptions> {
    const retry = value.retry;
    return new BunTestOptions(
      value.timeout,
      retry !== null ? retryFromExtern(retry) : null,
      value.repeats,
      value.only,
      value.skip,
      value.todo,
      value.fails,
      value.shuffle,
      value.concurrent,
      value.sequential,
    );
  }
}

export class ExternBunTestOptions implements Value {
  constructor(
    public timeout: number | null,
    readonly retry: ExternRetry | null,
    readonly repeats: number | null,
    readonly only: boolean | null,
    readonly skip: boolean | null,
    readonly todo: boolean | null,
    readonly fails: boolean | null,
    readonly shuffle: boolean | null,
    readonly concurrent: boolean | null,
    readonly sequential: boolean | null,
  ) {}
}

export const enum CallbackOrOptionsKind {
  None,
  Callback,
  Timeout,
  Options,
  Other,
}
export type CallbackOrOptions =
  | { readonly kind: CallbackOrOptionsKind.None }
  | { readonly kind: CallbackOrOptionsKind.Callback; readonly value: JSValue }
  | { readonly kind: CallbackOrOptionsKind.Timeout; readonly value: number }
  | { readonly kind: CallbackOrOptionsKind.Options; readonly value: Pinned<BunTestOptions> }
  | { readonly kind: CallbackOrOptionsKind.Other; readonly value: JSValue };

export class ExternCallbackOrOptions implements Value {
  constructor(
    readonly data: ExternCallbackOrOptionsData,
    readonly tag: u8,
  ) {}
}

export class ExternCallbackOrOptionsData implements Value {
  constructor(
    readonly callback: JSValue,
    readonly timeout: number,
    readonly options: Pinned<ExternBunTestOptions>,
  ) {}
}

function callbackOrOptionsFromExtern(value: ExternCallbackOrOptions): CallbackOrOptions {
  switch (value.tag) {
    case 0:
      return { kind: CallbackOrOptionsKind.None };
    case 1:
      return { kind: CallbackOrOptionsKind.Callback, value: value.data.callback };
    case 2:
      return { kind: CallbackOrOptionsKind.Timeout, value: value.data.timeout };
    case 3:
      return { kind: CallbackOrOptionsKind.Options, value: BunTestOptions.fromExtern(value.data.options) };
    case 4:
      return { kind: CallbackOrOptionsKind.Other, value: value.data.callback };
    default:
      unreachable();
  }
}

export const enum DescriptionOrCallbackKind {
  None,
  Function,
  Text,
  Number,
  Other,
}
export type DescriptionOrCallback =
  | { readonly kind: DescriptionOrCallbackKind.None }
  | { readonly kind: DescriptionOrCallbackKind.Function; readonly value: JSValue }
  | { readonly kind: DescriptionOrCallbackKind.Text; readonly value: Utf8Bytes }
  | { readonly kind: DescriptionOrCallbackKind.Number; readonly value: number }
  | { readonly kind: DescriptionOrCallbackKind.Other; readonly value: JSValue };

export class ExternDescriptionOrCallback implements Value {
  constructor(
    readonly data: ExternDescriptionOrCallbackData,
    readonly tag: u8,
  ) {}
}

export class ExternDescriptionOrCallbackData implements Value {
  constructor(
    readonly function_: JSValue,
    readonly text: Pinned<WTFStringImplStruct> | null,
    readonly number: number,
  ) {}
}

function descriptionOrCallbackFromExtern(value: ExternDescriptionOrCallback): DescriptionOrCallback {
  switch (value.tag) {
    case 0:
      return { kind: DescriptionOrCallbackKind.None };
    case 1:
      return { kind: DescriptionOrCallbackKind.Function, value: value.data.function_ };
    case 2:
      return { kind: DescriptionOrCallbackKind.Text, value: adoptString(value.data.text).intoUtf8() };
    case 3:
      return { kind: DescriptionOrCallbackKind.Number, value: value.data.number };
    case 4:
      return { kind: DescriptionOrCallbackKind.Other, value: value.data.function_ };
    default:
      unreachable();
  }
}

export function Bun__Bindgen__ScopeFunctions__callAsFunction(
  global: true | null,
  thisValue: JSValue,
  first: Gc<Ref<ExternWithValue<ExternDescriptionOrCallback>>> | null,
  second: Gc<Ref<ExternCallbackOrOptions>> | null,
  third: Gc<Ref<ExternCallbackOrOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const firstFromExtern = descriptionOrCallbackFromExtern(first!.value.converted);
    const first2 = first!.value.value;
    const second2 = callbackOrOptionsFromExtern(second!.value);
    const third2 = callbackOrOptionsFromExtern(third!.value);
    const result = failureOf(() => callAsFunction(thisValue, [firstFromExtern, first2], second2, third2), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__Environment__isInPreload(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(isInPreload(), value => bool(value));
  });
}

export function expectCreateCell(global: true | null, structure: unknown): unknown {
  return Bun__Bindgen__Expect__create(global, structure);
}

export function expectToJs(self: Expect): JSValue {
  "use inline";
  return jsWrapperToJs(intoJsWrapper_Expect(self));
}

export function expectFromJs(value: JSValue): WrapperGuard<Expect> | null {
  "use inline";
  return jsExpectFromJs(value);
}

export function jsExpectGetConstructor(): JSValue {
  return constructorForClass(86);
}

function jsExpectFromJs(value: JSValue): WrapperGuard<Expect> | null {
  "use inline";
  return WrapperGuard.new<Expect>(value, Bun__Bindgen__Expect__fromJS(value) as Expect | null);
}

/** `null` if the field is empty. */
export function capturedValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function capturedValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function resultValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function resultValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

export function Bun__Bindgen__ExpectClass__construct(global: true | null, structure: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.getConstructor(), ThrownBindgenError);
    return hostFnReturn_ExpectBindgenErrorFn(result, value => {
      return jsWrapperIntoValue(jsWrapperCreateWithStructure_Expect(structure, value));
    });
  });
}

export function Bun__Bindgen__ExpectPrototype__fail(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          fail(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.fail",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__lastCalledWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenLastCalledWith(this2.expect, this2, allArguments),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.lastCalledWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__lastReturnedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveLastReturnedWith(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.lastReturnedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__nthCalledWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenNthCalledWith(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 <= allArguments.length ? subarray(allArguments, 1) : [],
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.nthCalledWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__nthReturnedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveNthReturnedWith(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.nthReturnedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__pass(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          pass(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.pass",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBe(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBe(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBe",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeArray(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeArray(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeArray",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeArrayOfSize(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeArrayOfSize(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeArrayOfSize",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeBoolean(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeBoolean(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeBoolean",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeCalled(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalled(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeCalled",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeCalledTimes(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalledTimes(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeCalledTimes",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeCalledWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalledWith(this2.expect, this2, allArguments),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeCalledWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeCloseTo(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeCloseTo(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeCloseTo",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeDate(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeDate(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeDate",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeDefined(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeDefined(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeDefined",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeEmpty(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeEmpty(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeEmpty",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeEmptyObject(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeEmptyObject(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeEmptyObject",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeEven(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeEven(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeEven",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeFalse(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeFalse(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeFalse",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeFalsy(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeFalsy(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeFalsy",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeFinite(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeFinite(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeFinite",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeFunction(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeFunction(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeFunction",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeGreaterThan(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeGreaterThan(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeGreaterThan",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeGreaterThanOrEqual(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeGreaterThanOrEqual(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeGreaterThanOrEqual",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeInstanceOf(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeInstanceOf(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeInstanceOf",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeInteger(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeInteger(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeInteger",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeLessThan(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeLessThan(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeLessThan",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeLessThanOrEqual(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeLessThanOrEqual(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeLessThanOrEqual",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeNaN(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeNan(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeNaN",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeNegative(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeNegative(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeNegative",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeNil(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeNil(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeNil",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeNull(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeNull(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeNull",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeNumber(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeNumber(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeNumber",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeObject(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeObject(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeObject",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeOdd(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeOdd(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeOdd",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeOneOf(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeOneOf(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeOneOf",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBePositive(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBePositive(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBePositive",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeString(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeString(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeString",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeSymbol(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeSymbol(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeSymbol",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeTrue(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeTrue(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeTrue",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeTruthy(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeTruthy(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeTruthy",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeTypeOf(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeTypeOf(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeTypeOf",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeUndefined(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeUndefined(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeUndefined",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeValidDate(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toBeValidDate(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeValidDate",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toBeWithin(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toBeWithin(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toBeWithin",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContain(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContain(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContain",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainAllKeys(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainAllKeys(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainAllKeys",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainAllValues(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainAllValues(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainAllValues",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainAnyKeys(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainAnyKeys(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainAnyKeys",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainAnyValues(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainAnyValues(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainAnyValues",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainEqual(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainEqual(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainEqual",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainKey(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainKey(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainKey",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainKeys(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainKeys(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainKeys",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainValue(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainValue(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainValue",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toContainValues(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const receiver = JSValue.fromCell(this_);
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toContainValues(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.eq2(receiver) || value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toContainValues",
      "this | undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toEndWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toEndWith(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toEndWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toEqual(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toEqual(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toEqual",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toEqualIgnoringWhitespace(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toEqualIgnoringWhitespace(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toEqualIgnoringWhitespace",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenCalled(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalled(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenCalled",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenCalledAfter(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalledAfter(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenCalledAfter",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenCalledBefore(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalledBefore(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenCalledBefore",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenCalledExactlyOnceWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalledExactlyOnceWith(this2.expect, this2, allArguments),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenCalledExactlyOnceWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenCalledOnce(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, given) =>
          toHaveBeenCalledOnce(this2.expect, this2),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenCalledOnce",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenCalledTimes(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalledTimes(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenCalledTimes",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenCalledWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenCalledWith(this2.expect, this2, allArguments),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenCalledWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenLastCalledWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenLastCalledWith(this2.expect, this2, allArguments),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenLastCalledWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveBeenNthCalledWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveBeenNthCalledWith(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 <= allArguments.length ? subarray(allArguments, 1) : [],
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveBeenNthCalledWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveLastResolvedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveLastResolvedWith(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveLastResolvedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveLastReturnedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveLastReturnedWith(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveLastReturnedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveLength(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveLength(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveLength",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveNthResolvedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveNthResolvedWith(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveNthResolvedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveNthReturnedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveNthReturnedWith(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveNthReturnedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveProperty(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveProperty(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 <= allArguments.length ? subarray(allArguments, 1) : [],
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveProperty",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveResolved(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveResolved(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveResolved",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveResolvedTimes(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveResolvedTimes(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveResolvedTimes",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveResolvedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveResolvedWith(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveResolvedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveReturned(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveReturned(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveReturned",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveReturnedTimes(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveReturnedTimes(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveReturnedTimes",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toHaveReturnedWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveReturnedWith(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toHaveReturnedWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toInclude(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toInclude(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toInclude",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toIncludeRepeated(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toIncludeRepeated(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toIncludeRepeated",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toMatch(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toMatch(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toMatch",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toMatchFileSnapshot(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toMatchFileSnapshot(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toMatchFileSnapshot",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toMatchInlineSnapshot(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toMatchInlineSnapshot(this2.expect, this2, allArguments),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toMatchInlineSnapshot",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toMatchObject(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toMatchObject(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toMatchObject",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toMatchSnapshot(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toMatchSnapshot(
            this2.expect,
            this2,
            allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED,
            1 < allArguments.length ? allArguments[1] : JS_LOCAL_UNDEFINED,
          ),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toMatchSnapshot",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toReturn(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toHaveReturned(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toReturn",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toSatisfy(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toSatisfy(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toSatisfy",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toStartWith(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toStartWith(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toStartWith",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toStrictEqual(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toStrictEqual(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toStrictEqual",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toThrow(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toThrow(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toThrow",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toThrowError(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toThrow(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toThrowError",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toThrowErrorMatchingInlineSnapshot(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toThrowErrorMatchingInlineSnapshot(this2.expect, this2, allArguments),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toThrowErrorMatchingInlineSnapshot",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectPrototype__toThrowErrorMatchingSnapshot(
  global: true | null,
  this_: unknown,
  calledFunction: JSValue,
  allArguments: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const calledFunction2 = calledFunction;
    const allArguments2 = allArguments;
    const result = caught(
      () =>
        callMatcher(jsWrapperPayloadRef<Expect>(this2), this2, calledFunction2, allArguments2, (this2, allArguments) =>
          toThrowErrorMatchingSnapshot(this2.expect, this2, allArguments.length > 0 ? allArguments[0] : JS_LOCAL_UNDEFINED),
        ),
      ThrownJsError,
    );
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => {
        return value.isUndefined() || value.jsType() === JSTYPE_JSPromise;
      },
      "Expect.toThrowErrorMatchingSnapshot",
      "undefined | Promise",
    );
  });
}

export function Bun__Bindgen__ExpectClass__addEqualityTesters(global: true | null, testers: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => addEqualityTesters(testers), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectClass__addSnapshotSerializer(global: true | null, serializer: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => Expect.addSnapshotSerializer(serializer), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectClass__any(global: true | null, constructor_: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.any(constructor_), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectAny__isInstance(value), "Expect.any", "ExpectAny");
  });
}

export function Bun__Bindgen__ExpectClass__anything(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(Expect.anything(), value => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectAnything__isInstance(value), "Expect.anything", "ExpectAnything");
  });
}

export function Bun__Bindgen__ExpectClass__arrayContaining(global: true | null, array: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.arrayContaining(array), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectArrayContaining__isInstance(value),
      "Expect.arrayContaining",
      "ExpectArrayContaining",
    );
  });
}

export function Bun__Bindgen__ExpectClass__assertions(global: true | null, expected: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => Expect.assertions(expected), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectClass__closeTo(global: true | null, number: JSValue, precision: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.closeTo(number, precision), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectCloseTo__isInstance(value), "Expect.closeTo", "ExpectCloseTo");
  });
}

export function Bun__Bindgen__ExpectClass__extend(global: true | null, matchers: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => Expect.extend(matchers), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectClass__getState(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => getStateGetState(), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "Expect.getState", "object");
  });
}

export function Bun__Bindgen__ExpectClass__hasAssertions(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => Expect.hasAssertions(), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectClass__objectContaining(global: true | null, object: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.objectContaining(object), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectObjectContaining__isInstance(value),
      "Expect.objectContaining",
      "ExpectObjectContaining",
    );
  });
}

export function Bun__Bindgen__ExpectClass__poll(global: true | null, fn: JSValue, options: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.poll(fn, options), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__Expect__isInstance(value), "Expect.poll", "Expect");
  });
}

export function Bun__Bindgen__ExpectClass__setState(global: true | null, state: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => getStateSetState(state), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectClass__soft(global: true | null, value: JSValue, message: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = caught(() => Expect.soft(value2, message), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__Expect__isInstance(value), "Expect.soft", "Expect");
  });
}

export function Bun__Bindgen__ExpectClass__stringContaining(global: true | null, string_: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.stringContaining(string_), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectStringContaining__isInstance(value),
      "Expect.stringContaining",
      "ExpectStringContaining",
    );
  });
}

export function Bun__Bindgen__ExpectClass__stringMatching(global: true | null, test: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.stringMatching(test), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectStringMatching__isInstance(value),
      "Expect.stringMatching",
      "ExpectStringMatching",
    );
  });
}

export function Bun__Bindgen__ExpectClass__toSatisfy(global: true | null, args: Lasting<JSValue[]>): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.staticToSatisfy(args), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "Expect.toSatisfy", "object");
  });
}

export function Bun__Bindgen__ExpectClass__unreachable(global: true | null, message: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => Expect.unreachable(message), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectClass__call(global: true | null, value: JSValue, message: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = caught(() => Expect.withCall(value2, message), ThrownJsError);
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__Expect__isInstance(value), "Expect.call", "Expect");
  });
}

export function Bun__Bindgen__ExpectPrototypeGetter__not(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<Expect>(this_).getNot(this_);
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__Expect__isInstance(value), "Expect.not", "Expect");
  });
}

export function Bun__Bindgen__ExpectPrototypeGetter__rejects(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: unknown | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<Expect>(this_).getRejects(this_);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__Expect__isInstance(value), "Expect.rejects", "Expect");
  });
}

export function Bun__Bindgen__ExpectPrototypeGetter__resolves(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: unknown | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<Expect>(this_).getResolves(this_);
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__Expect__isInstance(value), "Expect.resolves", "Expect");
  });
}

export function Bun__Bindgen__ExpectClassGetter__not(global: true | null, given: JSValue, given2: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(Expect.getStaticNot(), value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectStatic__isInstance(value), "Expect.not", "ExpectStatic");
  });
}

export function Bun__Bindgen__ExpectClassGetter__rejectsTo(global: true | null, given: JSValue, given2: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(Expect.getStaticRejectsTo(), value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectStatic__isInstance(value), "Expect.rejectsTo", "ExpectStatic");
  });
}

export function Bun__Bindgen__ExpectClassGetter__resolvesTo(global: true | null, given: JSValue, given2: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(Expect.getStaticResolvesTo(), value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectStatic__isInstance(value), "Expect.resolvesTo", "ExpectStatic");
  });
}

export function jsExpectAnyFromJs(value: JSValue): WrapperGuard<ExpectAny> | null {
  "use inline";
  return WrapperGuard.new<ExpectAny>(value, Bun__Bindgen__ExpectAny__fromJS(value) as ExpectAny | null);
}

/** As `fromJs`, but `null` for an instance of a subclass or one with own properties. */
export function fromJsDirect(value: JSValue): WrapperGuard<ExpectAny> | null {
  "use inline";
  if (!value.isCell()) return null;
  return WrapperGuard.new<ExpectAny>(value, Bun__Bindgen__ExpectAny__fromJSDirect(value) as ExpectAny | null);
}

/** `null` if the field is empty. */
export function constructorValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function constructorValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

export function jsExpectAnythingFromJs(value: JSValue): WrapperGuard<ExpectAnything> | null {
  "use inline";
  return WrapperGuard.new<ExpectAnything>(value, Bun__Bindgen__ExpectAnything__fromJS(value) as ExpectAnything | null);
}

export function jsExpectArrayContainingFromJs(value: JSValue): WrapperGuard<ExpectArrayContaining> | null {
  "use inline";
  return WrapperGuard.new<ExpectArrayContaining>(value, Bun__Bindgen__ExpectArrayContaining__fromJS(value) as ExpectArrayContaining | null);
}

/** `null` if the field is empty. */
export function arrayValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function arrayValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

export function jsExpectCloseToFromJs(value: JSValue): WrapperGuard<ExpectCloseTo> | null {
  "use inline";
  return WrapperGuard.new<ExpectCloseTo>(value, Bun__Bindgen__ExpectCloseTo__fromJS(value) as ExpectCloseTo | null);
}

/** `null` if the field is empty. */
export function numberValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function numberValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function digitsValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function digitsValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

export function jsExpectCustomAsymmetricMatcherFromJs(value: JSValue): WrapperGuard<ExpectCustomAsymmetricMatcher> | null {
  "use inline";
  return WrapperGuard.new<ExpectCustomAsymmetricMatcher>(
    value,
    Bun__Bindgen__ExpectCustomAsymmetricMatcher__fromJS(value) as ExpectCustomAsymmetricMatcher | null,
  );
}

/** `null` if the field is empty. */
export function matcherFnGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function matcherFnSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function capturedArgsGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function capturedArgsSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

export function Bun__Bindgen__ExpectCustomAsymmetricMatcherPrototype__asymmetricMatch(
  global: true | null,
  this_: unknown,
  received: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: boolean | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectCustomAsymmetricMatcher>(this_).asymmetricMatch(this_, received);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<boolean | ThrownJsError, boolean>(result, value => bool(value));
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__assertionCalls(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u32>(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getAssertionCalls(), value => toJsU32(value));
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__currentTestName(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectMatcherContext>(this_).getCurrentTestName();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__customTesters(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectMatcherContext>(this_).getCustomTesters();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__equals(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getEquals(), value => value);
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__expand(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getExpand(), value => bool(value));
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__expectedAssertionsNumber(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u32 | null>(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getExpectedAssertionsNumber(), value => {
      if (value !== null) return toJsU32(value);
      return JS_LOCAL_NULL;
    });
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__isExpectingAssertions(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getIsExpectingAssertions(), value => bool(value));
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__isNot(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getIsNot(), value => bool(value));
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__promise(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getPromise(), value => toJsString(value));
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__suppressedErrors(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectMatcherContext>(this_).getSuppressedErrors();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__testPath(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectMatcherContext>(this_).getTestPath();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ExpectMatcherContextPrototypeGetter__utils(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(jsWrapperPayloadRef<ExpectMatcherContext>(this_).getUtils(), value => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectMatcherUtils__isInstance(value),
      "ExpectMatcherContext.utils",
      "ExpectMatcherUtils",
    );
  });
}

export function jsExpectMatcherUtilsFromJs(value: JSValue): WrapperGuard<ExpectMatcherUtils> | null {
  "use inline";
  return WrapperGuard.new<ExpectMatcherUtils>(value, Bun__Bindgen__ExpectMatcherUtils__fromJS(value) as ExpectMatcherUtils | null);
}

/** `null` if the field is empty. */
export function equalityTestersGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

/** `null` if the field is empty. */
export function equalsGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function equalsSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function stateGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function stateSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function snapshotSerializersGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function snapshotSerializersSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

/** `null` if the field is empty. */
export function toSatisfyGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 56);
}

export function toSatisfySetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 56, value);
}

export function jsExpectObjectContainingFromJs(value: JSValue): WrapperGuard<ExpectObjectContaining> | null {
  "use inline";
  return WrapperGuard.new<ExpectObjectContaining>(
    value,
    Bun__Bindgen__ExpectObjectContaining__fromJS(value) as ExpectObjectContaining | null,
  );
}

/** `null` if the field is empty. */
export function objectValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function objectValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

export function jsExpectStaticFromJs(value: JSValue): WrapperGuard<ExpectStatic> | null {
  "use inline";
  return WrapperGuard.new<ExpectStatic>(value, Bun__Bindgen__ExpectStatic__fromJS(value) as ExpectStatic | null);
}

export function Bun__Bindgen__ExpectStaticPrototype__any(global: true | null, this_: unknown, constructor_: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).any(constructor_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectAny__isInstance(value), "ExpectStatic.any", "ExpectAny");
  });
}

export function Bun__Bindgen__ExpectStaticPrototype__anything(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(jsWrapperPayloadRef<ExpectStatic>(this_).anything(), value => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectAnything__isInstance(value),
      "ExpectStatic.anything",
      "ExpectAnything",
    );
  });
}

export function Bun__Bindgen__ExpectStaticPrototype__arrayContaining(global: true | null, this_: unknown, array: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).arrayContaining(array);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectArrayContaining__isInstance(value),
      "ExpectStatic.arrayContaining",
      "ExpectArrayContaining",
    );
  });
}

export function Bun__Bindgen__ExpectStaticPrototype__closeTo(
  global: true | null,
  this_: unknown,
  number: JSValue,
  precision: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).closeTo(number, precision);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectCloseTo__isInstance(value), "ExpectStatic.closeTo", "ExpectCloseTo");
  });
}

export function Bun__Bindgen__ExpectStaticPrototype__objectContaining(global: true | null, this_: unknown, object: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).objectContaining(object);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectObjectContaining__isInstance(value),
      "ExpectStatic.objectContaining",
      "ExpectObjectContaining",
    );
  });
}

export function Bun__Bindgen__ExpectStaticPrototype__stringContaining(global: true | null, this_: unknown, string_: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).stringContaining(string_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectStringContaining__isInstance(value),
      "ExpectStatic.stringContaining",
      "ExpectStringContaining",
    );
  });
}

export function Bun__Bindgen__ExpectStaticPrototype__stringMatching(global: true | null, this_: unknown, test: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).stringMatching(test);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectStringMatching__isInstance(value),
      "ExpectStatic.stringMatching",
      "ExpectStringMatching",
    );
  });
}

export function Bun__Bindgen__ExpectStaticPrototype__toSatisfy(global: true | null, this_: unknown, args: Lasting<JSValue[]>): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).toSatisfy(args);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ExpectStatic.toSatisfy", "object");
  });
}

export function Bun__Bindgen__ExpectStaticPrototypeGetter__not(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectStatic>(this_).getNot();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectStatic__isInstance(value), "ExpectStatic.not", "ExpectStatic");
  });
}

export function Bun__Bindgen__ExpectStaticPrototypeGetter__rejectsTo(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: unknown | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).getRejectsTo();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectStatic__isInstance(value), "ExpectStatic.rejectsTo", "ExpectStatic");
  });
}

export function Bun__Bindgen__ExpectStaticPrototypeGetter__resolvesTo(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: unknown | ThrownBindgenError;
    try {
      result = jsWrapperPayloadRef<ExpectStatic>(this_).getResolvesTo();
    } catch (e) {
      if (!(e instanceof ThrownBindgenError)) throw e;
      result = e;
    }
    const returned = hostFnReturn(result, (value: unknown): JSValue => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectStatic__isInstance(value), "ExpectStatic.resolvesTo", "ExpectStatic");
  });
}

export function jsExpectStringContainingFromJs(value: JSValue): WrapperGuard<ExpectStringContaining> | null {
  "use inline";
  return WrapperGuard.new<ExpectStringContaining>(
    value,
    Bun__Bindgen__ExpectStringContaining__fromJS(value) as ExpectStringContaining | null,
  );
}

/** `null` if the field is empty. */
export function stringValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function stringValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

export function jsExpectStringMatchingFromJs(value: JSValue): WrapperGuard<ExpectStringMatching> | null {
  "use inline";
  return WrapperGuard.new<ExpectStringMatching>(value, Bun__Bindgen__ExpectStringMatching__fromJS(value) as ExpectStringMatching | null);
}

/** `null` if the field is empty. */
export function testValueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function testValueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

export function patternSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

export function jsExpectTypeOfGetConstructor(): JSValue {
  return constructorForClass(98);
}

export function Bun__Bindgen__ExpectTypeOfClass__construct(global: true | null, structure: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => ExpectTypeOf.getConstructor(), ThrownBindgenError);
    return hostFnReturn<ExpectTypeOf | ThrownBindgenError, ExpectTypeOf>(result, value =>
      jsWrapperIntoValue(jsWrapperCreateWithStructure(structure, value, ExpectTypeOf)),
    );
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__exclude(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.exclude", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__extract(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.extract", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__map(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.map", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__omit(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.omit", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__parameter(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.parameter", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__pick(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.pick", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeAny(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeArray(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeBigInt(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeBoolean(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeCallableWith(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectTypeOf__isInstance(value),
      "ExpectTypeOf.toBeCallableWith",
      "ExpectTypeOf",
    );
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeConstructibleWith(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeFunction(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeNever(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeNull(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeNullable(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeNumber(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeObject(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeString(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeSymbol(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeUndefined(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeUnknown(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toBeVoid(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toEqualTypeOf(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toExtend(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toHaveProperty(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).typeStep();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectTypeOf__isInstance(value),
      "ExpectTypeOf.toHaveProperty",
      "ExpectTypeOf",
    );
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toMatchObjectType(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototype__toMatchTypeOf(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    jsWrapperPayloadRef<ExpectTypeOf>(this_);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectTypeOfClass__call(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const returned = hostFnReturn2(ExpectTypeOf.getCall(), value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.call", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__asserts(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.asserts", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__branded(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.branded", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__constructorParameters(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectTypeOf__isInstance(value),
      "ExpectTypeOf.constructorParameters",
      "ExpectTypeOf",
    );
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__guards(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.guards", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__instance(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.instance", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__items(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.items", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__not(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.not", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__parameters(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.parameters", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__resolves(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.resolves", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__returns(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(returned, value => Bun__Bindgen__ExpectTypeOf__isInstance(value), "ExpectTypeOf.returns", "ExpectTypeOf");
  });
}

export function Bun__Bindgen__ExpectTypeOfPrototypeGetter__thisParameter(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = jsWrapperPayloadRef<ExpectTypeOf>(this_).getTypeProperty();
    const returned = hostFnReturn2(result, value => jsWrapperIntoValue(value));
    return holdToDeclaredType(
      returned,
      value => Bun__Bindgen__ExpectTypeOf__isInstance(value),
      "ExpectTypeOf.thisParameter",
      "ExpectTypeOf",
    );
  });
}

export function Bun__Bindgen__Expect__applyCustomMatcher(
  global: true | null,
  thisValue: JSValue,
  callee: JSValue,
  args: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const callee2 = callee;
    const result = caught(() => Expect.applyCustomMatcher(thisValue, callee2, args), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__diff(global: true | null, expected: JSValue, received: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => ExpectMatcherUtils.diff(expected, received), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__expectedColor(global: true | null, texts: Lasting<JSValue[]>): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => ExpectMatcherUtils.expectedColor(texts), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__matcherContextEquals(
  global: true | null,
  a: JSValue,
  b: JSValue,
  customTesters: JSValue,
  strictCheck: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const b2 = b;
    const customTesters2 = customTesters;
    const result = caught(() => ExpectMatcherContext.equals(a, b2, customTesters2, strictCheck), ThrownJsError);
    return hostFnReturn3<boolean | ThrownJsError, boolean>(result, value => bool(value));
  });
}

export function Bun__Bindgen__Expect__matcherHint(global: true | null, values: Lasting<JSValue[]>): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => ExpectMatcherUtils.matcherHint(values), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__printExpected(global: true | null, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = caught(() => ExpectMatcherUtils.printExpected(value2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__printReceived(global: true | null, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = caught(() => ExpectMatcherUtils.printReceived(value2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__printWithType(global: true | null, name: JSValue, value: JSValue, print: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = caught(() => ExpectMatcherUtils.printWithType(name, value2, print), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__receivedColor(global: true | null, texts: Lasting<JSValue[]>): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => ExpectMatcherUtils.receivedColor(texts), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__stringify(global: true | null, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = caught(() => ExpectMatcherUtils.stringify(value2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Expect__toSatisfyAsCustomMatcher(global: true | null, received: JSValue, predicate: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => Expect.toSatisfyAsCustomMatcher(received, predicate), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function jsExpectDeferredFromJs(value: JSValue): WrapperGuard<ExpectDeferred> | null {
  "use inline";
  return WrapperGuard.new<ExpectDeferred>(value, Bun__Bindgen__ExpectDeferred__fromJS(value) as ExpectDeferred | null);
}

/** `null` if the field is empty. */
export function expectGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function expectSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function callGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function callSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function jsExpectDeferredPromiseGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function jsExpectDeferredPromiseSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function callSiteGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function callSiteSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

/** `null` if the field is empty. */
export function awaitedGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 56);
}

export function awaitedSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 56, value);
}

/** `null` if the field is empty. */
export function journalGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 64);
}

export function journalSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 64, value);
}

export function Bun__Bindgen__ExpectDeferred__checkPolled(global: true | null, expect: JSValue, call: JSValue, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const call2 = call;
    const value2 = value;
    const result = caught(() => checkPolled(expect, call2, value2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ExpectDeferred__onSettled(global: true | null, value: JSValue, deferred: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = failureOf(() => onSettled(value2, deferred), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ExpectDeferred__pollOnce(global: true | null, callback: JSValue, check_: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => pollOnce(callback, check_), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function jsDoneCallbackFromJs(value: JSValue): WrapperGuard<DoneCallback> | null {
  "use inline";
  return WrapperGuard.new<DoneCallback>(value, Bun__Bindgen__DoneCallback__fromJS(value) as DoneCallback | null);
}

export function jsScopeFunctionsFromJs(value: JSValue): WrapperGuard<ScopeFunctions> | null {
  "use inline";
  return WrapperGuard.new<ScopeFunctions>(value, Bun__Bindgen__ScopeFunctions__fromJS(value) as ScopeFunctions | null);
}

export function eachSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

export function jsScopeFunctionsFixturesSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function boundGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function boundSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

export function Bun__Bindgen__ScopeFunctionsPrototype__concurrentIf(global: true | null, this_: unknown, condition: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).concurrentIf(condition);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.concurrentIf", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__each(
  global: true | null,
  this_: unknown,
  table: JSValue,
  values: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).withEach(table, values);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.each", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__extend(
  global: true | null,
  this_: unknown,
  name: JSValue,
  options: JSValue,
  value: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const options2 = options;
    const value2 = value;
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).extend(name, options2, value2);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.extend", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__failingIf(global: true | null, this_: unknown, condition: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).failingIf(condition);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.failingIf", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__for(
  global: true | null,
  this_: unknown,
  table: JSValue,
  values: Lasting<JSValue[]>,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).for(table, values);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.for", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__if(global: true | null, this_: unknown, condition: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).if(condition);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.if", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__override(
  global: true | null,
  this_: unknown,
  name: JSValue,
  options: JSValue,
  value: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const name2 = name;
    const options2 = options;
    const value2 = value;
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).override(this_, name2, options2, value2);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.override",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__runIf(global: true | null, this_: unknown, condition: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).runIf(condition);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.runIf", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__scoped(
  global: true | null,
  this_: unknown,
  name: JSValue,
  options: JSValue,
  value: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const name2 = name;
    const options2 = options;
    const value2 = value;
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).override(this_, name2, options2, value2);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.scoped",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__serialIf(global: true | null, this_: unknown, condition: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).serialIf(condition);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.serialIf", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__skipIf(global: true | null, this_: unknown, condition: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).skipIf(condition);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.skipIf", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototype__todoIf(global: true | null, this_: unknown, condition: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).todoIf(condition);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.todoIf", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__afterAll(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getAfterAll();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.afterAll",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__afterEach(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getAfterEach();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.afterEach",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__aroundAll(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getAroundAll();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.aroundAll",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__aroundEach(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getAroundEach();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.aroundEach",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__beforeAll(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getBeforeAll();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.beforeAll",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__beforeEach(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getBeforeEach();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.beforeEach",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__concurrent(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getConcurrent();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.concurrent", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__describe(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getDescribe();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.describe",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__failing(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getFailing();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.failing", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__fails(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getFails();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.fails", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__only(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getOnly();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.only", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__sequential(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getSequential();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.sequential", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__serial(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getSerial();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.serial", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__shuffle(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getShuffle();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.shuffle",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__skip(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getSkip();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.skip", "object");
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__suite(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getDescribe();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(
      returned,
      value => jsValueIsObject(value) || value.isUndefined(),
      "ScopeFunctions.suite",
      "object | undefined",
    );
  });
}

export function Bun__Bindgen__ScopeFunctionsPrototypeGetter__todo(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<ScopeFunctions>(this_).getTodo();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    const returned = hostFnReturn3(result, (value: JSValue): JSValue => value);
    return holdToDeclaredType(returned, value => jsValueIsObject(value), "ScopeFunctions.todo", "object");
  });
}

export function Bun__Bindgen__Jest__askedByCompiledTestFile(global: true | null, ownGlobals: boolean): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u32>(askedByCompiledTestFile(ownGlobals), value => toJsU32(value));
  });
}

export function Bun__Bindgen__Jest__fileGeneration(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<u32>(jestFileGeneration(), value => toJsU32(value));
  });
}

export function Bun__Bindgen__Jest__jest(global: true | null, path: Bytes | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => jest(path), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__Jest__nodeTestMarkResult(global: true | null, todo: boolean, done: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    nodeTestMarkResult(todo, done);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__Jest__returnUndefined(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true)));
}

export function Bun__Bindgen__Jest__setDefaultTimeout(global: true | null, milliseconds: number): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    setDefaultTimeout(milliseconds);
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__PrettyFormat__indent(global: true | null, indentation: JSValue, text: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => jestPrettyFormatIndent(indentation, text), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__PrettyFormat__printChild(
  global: true | null,
  config: JSValue,
  indentation: JSValue,
  refs: JSValue,
  value: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const indentation2 = indentation;
    const refs2 = refs;
    const value2 = value;
    const result = caught(() => jestPrettyFormatPrintChild(config, indentation2, refs2, value2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__PrettyFormat__printer(
  global: true | null,
  value: JSValue,
  config: JSValue,
  indentation: JSValue,
  depth: JSValue,
  refs: JSValue,
  hasCalledToJson: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const config2 = config;
    const indentation2 = indentation;
    const depth2 = depth;
    const refs2 = refs;
    const result = caught(() => jestPrettyFormatPrinter(value2, config2, indentation2, depth2, refs2, hasCalledToJson), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function jsActiveFixtureFromJs(value: JSValue): WrapperGuard<ActiveFixture> | null {
  "use inline";
  return WrapperGuard.new<ActiveFixture>(value, Bun__Bindgen__ActiveFixture__fromJS(value) as ActiveFixture | null);
}

/** `null` if the field is empty. */
export function jsActiveFixtureFixturesGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function jsActiveFixtureFixturesSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function jsActiveFixtureContextGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function jsActiveFixtureContextSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function valueGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function valueSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function jsActiveFixtureReadyGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function jsActiveFixtureReadySetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

/** `null` if the field is empty. */
export function jsActiveFixtureReleaseGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 56);
}

export function jsActiveFixtureReleaseSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 56, value);
}

/** `null` if the field is empty. */
export function returnedGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 64);
}

export function returnedSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 64, value);
}

/** `null` if the field is empty. */
export function cleanupGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 72);
}

export function cleanupSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 72, value);
}

export function jsAroundHookFromJs(value: JSValue): WrapperGuard<AroundHook> | null {
  "use inline";
  return WrapperGuard.new<AroundHook>(value, Bun__Bindgen__AroundHook__fromJS(value) as AroundHook | null);
}

/** `null` if the field is empty. */
export function jsAroundHookContextGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function jsAroundHookContextSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function outerAsyncContextGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function outerAsyncContextSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function jsAroundHookReadyGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function jsAroundHookReadySetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function jsAroundHookReleaseGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function jsAroundHookReleaseSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

/** `null` if the field is empty. */
export function doneGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 56);
}

export function doneSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 56, value);
}

export function jsTestContextFromJs(value: JSValue): WrapperGuard<TestContext> | null {
  "use inline";
  return WrapperGuard.new<TestContext>(value, Bun__Bindgen__TestContext__fromJS(value) as TestContext | null);
}

/** `null` if the field is empty. */
export function resultGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function resultSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function errorsGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function errorsSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function annotationsGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function annotationsSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function jsTestContextFixturesGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function jsTestContextFixturesSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

/** `null` if the field is empty. */
export function asyncContextGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 56);
}

export function asyncContextSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 56, value);
}

/** `null` if the field is empty. */
export function signalGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 80);
}

export function signalSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 80, value);
}

export function Bun__Bindgen__TestContextPrototype__callInstance(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).callInstance();
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContextPrototypeGetter__task(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).getTask(this_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContextPrototypeGetter__expect(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).getExpect(this_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContextPrototypeGetter__signal(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).getSignal(this_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContextPrototypeGetter__skip(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).getSkip(this_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContextPrototypeGetter__onTestFinished(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).getOnTestFinished(this_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContextPrototypeGetter__onTestFailed(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).getOnTestFailed(this_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContextPrototypeGetter__annotate(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    let result: JSValue | ThrownJsError;
    try {
      result = jsWrapperPayloadRef<TestContext>(this_).getAnnotate(this_);
    } catch (e) {
      if (!(e instanceof ThrownJsError)) throw e;
      result = e;
    }
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function jsTestFixturesFromJs(value: JSValue): WrapperGuard<TestFixtures> | null {
  "use inline";
  return WrapperGuard.new<TestFixtures>(value, Bun__Bindgen__TestFixtures__fromJS(value) as TestFixtures | null);
}

/** `null` if the field is empty. */
export function valuesGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function valuesSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function scopedGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function scopedSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

export function Bun__Bindgen__TestContext__adoptAsyncContext(global: true | null, callback: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(adoptAsyncContext(callback), value => value);
  });
}

export function Bun__Bindgen__TestContext__annotate(
  global: true | null,
  thisValue: JSValue,
  message: JSValue,
  kind: JSValue,
  attachment: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const message2 = message;
    const kind2 = kind;
    const result = caught(() => annotate(thisValue, message2, kind2, attachment), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__aroundOnFulfilled(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => testRunnerTestContextAroundOnFulfilled(thisValue), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__aroundOnRejected(global: true | null, thisValue: JSValue, reason: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => testRunnerTestContextAroundOnRejected(thisValue, reason), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__aroundRun(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => run(thisValue), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__aroundSetUp(
  global: true | null,
  aroundHook: JSValue,
  hook: JSValue,
  context: JSValue,
  suite: JSValue,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const hook2 = hook;
    const context2 = context;
    const result = caught(() => testRunnerTestContextAroundSetUp(aroundHook, hook2, context2, suite), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__aroundTearDown(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => testRunnerTestContextAroundTearDown(thisValue), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__assertions(global: true | null, thisValue: JSValue, count: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => assertions(thisValue, count), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__deferHook(
  global: true | null,
  thisValue: JSValue,
  onlyIfFailed: boolean,
  first: ExternDescriptionOrCallback,
  second: Gc<Ref<ExternCallbackOrOptions>> | null,
  third: Gc<Ref<ExternCallbackOrOptions>> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const firstFromExtern = descriptionOrCallbackFromExtern(first);
    const second2 = callbackOrOptionsFromExtern(second!.value);
    const third2 = callbackOrOptionsFromExtern(third!.value);
    const result = failureOf(() => deferHook(thisValue, onlyIfFailed, firstFromExtern, second2, third2), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__expect(global: true | null, thisValue: JSValue, received: JSValue, message: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const received2 = received;
    const result = caught(() => expect(thisValue, received2, message), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__fixtureOnCleanup(global: true | null, thisValue: JSValue, cleanup: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => onCleanup(thisValue, cleanup), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__fixtureOnFulfilled(global: true | null, thisValue: JSValue, returned: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => testRunnerTestContextFixturesOnFulfilled(thisValue, returned), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__fixtureOnRejected(global: true | null, thisValue: JSValue, reason: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => testRunnerTestContextFixturesOnRejected(thisValue, reason), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__fixtureSetUp(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => testRunnerTestContextFixturesSetUp(thisValue), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__fixtureTearDown(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => testRunnerTestContextFixturesTearDown(thisValue), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__getCurrentTest(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => getCurrentTest(), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__getState(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => testContextGetState(thisValue), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__hasAssertions(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => hasAssertions(thisValue), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__poll(global: true | null, thisValue: JSValue, callback: JSValue, options: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const callback2 = callback;
    const result = caught(() => poll(thisValue, callback2, options), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__rejectWithThis(global: true | null, thisValue: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(rejectWithThis(thisValue), value => value);
  });
}

export function Bun__Bindgen__TestContext__setState(global: true | null, thisValue: JSValue, state: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => testContextSetState(thisValue, state), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__skip(global: true | null, thisValue: JSValue, condition: JSValue, note: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const condition2 = condition;
    const result = failureOf(() => skip(thisValue, condition2, note), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__TestContext__soft(global: true | null, thisValue: JSValue, received: JSValue, message: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const received2 = received;
    const result = caught(() => soft(thisValue, received2, message), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__TestContext__useFixture(global: true | null, thisValue: JSValue, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = caught(() => useFixture(thisValue, value2), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ViUtils__resetConfig(global: true | null): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    resetConfig();
    return hostFnReturn_UnitNeverFn(true, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ViUtils__setConfig(global: true | null, config: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => setConfig(config), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function jsViWaitFromJs(value: JSValue): WrapperGuard<ViWait> | null {
  "use inline";
  return WrapperGuard.new<ViWait>(value, Bun__Bindgen__ViWait__fromJS(value) as ViWait | null);
}

/** `null` if the field is empty. */
export function callbackGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 24);
}

export function callbackSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 24, value);
}

/** `null` if the field is empty. */
export function jsViWaitPromiseGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 32);
}

export function jsViWaitPromiseSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 32, value);
}

/** `null` if the field is empty. */
export function lastErrorGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 40);
}

export function lastErrorSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 40, value);
}

/** `null` if the field is empty. */
export function timeoutErrorGetCached(thisValue: JSValue): JSValue | null {
  return internalFieldAt(thisValue, 48);
}

export function timeoutErrorSetCached(thisValue: JSValue, value: JSValue): void {
  setInternalFieldAt(thisValue, 48, value);
}

export function Bun__Bindgen__ViWait__onFulfilled(global: true | null, thisValue: JSValue, value: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const value2 = value;
    const result = failureOf(() => testRunnerViWaitOnFulfilled(thisValue, value2), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ViWait__onRejected(global: true | null, thisValue: JSValue, reason: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = failureOf(() => testRunnerViWaitOnRejected(thisValue, reason), ThrownJsError);
    return hostFnReturn_UnitJsErrorFn(result, value => toJsUndefined(true));
  });
}

export function Bun__Bindgen__ViWait__waitFor(global: true | null, callback: JSValue, options: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => waitFor(callback, options), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function Bun__Bindgen__ViWait__waitUntil(global: true | null, callback: JSValue, options: JSValue): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const result = caught(() => waitUntil(callback, options), ThrownJsError);
    return hostFnReturn3<JSValue | ThrownJsError, JSValue>(result, value => value);
  });
}

export function jsImmediateFromJs(value: JSValue): WrapperGuard<ImmediateObject> | null {
  return WrapperGuard.new<ImmediateObject>(value, null);
}

export function jsTimeoutFromJs(value: JSValue): WrapperGuard<TimeoutObject> | null {
  return WrapperGuard.new<TimeoutObject>(value, null);
}

export function setProtocolRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 24, value);
}

export function setUsernameRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 32, value);
}

export function setPasswordRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 40, value);
}

export function setHostnameRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 48, value);
}

export function setPortRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 56, value);
}

export function setPathnameRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 64, value);
}

export function setSearchRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 72, value);
}

export function setHashRegExp(this_: unknown, value: JSValue): void {
  setInternalFieldAt(jsWrapperToJs(this_), 80, value);
}

export function Bun__Bindgen__URLPatternClass__construct1(
  global: true | null,
  structure: unknown,
  input: Gc<Ref<ExternURLPatternInput | null>> | null,
  options: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const externURLPatternInput = input!.value;
    const input2 = externURLPatternInput !== null ? urlPatternInputFromExtern(externURLPatternInput) : null;
    const options2 = URLPatternOptions.fromExtern(options);
    const result = caught(() => URLPattern.withConstructor(structure, input2, options2), ThrownBindgenError);
    return hostFnReturn<unknown | ThrownBindgenError, unknown>(result, toJsAny_JsWrapperURLPattern2);
  });
}

export function Bun__Bindgen__URLPatternClass__construct2(
  global: true | null,
  structure: unknown,
  input: Gc<Ref<ExternURLPatternInput | null>> | null,
  baseUrl: Pinned<WTFStringImplStruct> | null,
  options: boolean,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const externURLPatternInput = input!.value;
    const input2 = externURLPatternInput !== null ? urlPatternInputFromExtern(externURLPatternInput) : null;
    const baseUrl2 = adoptString(baseUrl);
    const options2 = URLPatternOptions.fromExtern(options);
    const result = caught(() => URLPattern.constructorWithBaseUrl(structure, input2, baseUrl2, options2), ThrownBindgenError);
    return hostFnReturn<unknown | ThrownBindgenError, unknown>(result, toJsAny_JsWrapperURLPattern2);
  });
}

export function Bun__Bindgen__URLPatternPrototype__test(
  global: true | null,
  this_: unknown,
  input: Gc<Ref<ExternURLPatternInput | null>> | null,
  baseUrl: Pinned<WTFStringImplStruct> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const externURLPatternInput = input!.value;
    const input2 = externURLPatternInput !== null ? urlPatternInputFromExtern(externURLPatternInput) : null;
    const baseUrl2 = baseUrl === null ? null : adoptString(baseUrl);
    const result = caught(() => test(jsWrapperPayloadRef<URLPattern>(this2), this2, input2, baseUrl2), ThrownBindgenError);
    return hostFnReturn<boolean | ThrownBindgenError, boolean>(result, value => bool(value));
  });
}

export function Bun__Bindgen__URLPatternPrototype__exec(
  global: true | null,
  this_: unknown,
  input: Gc<Ref<ExternURLPatternInput | null>> | null,
  baseUrl: Pinned<WTFStringImplStruct> | null,
): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    const this2 = this_;
    const externURLPatternInput = input!.value;
    const input2 = externURLPatternInput !== null ? urlPatternInputFromExtern(externURLPatternInput) : null;
    const baseUrl2 = baseUrl === null ? null : adoptString(baseUrl);
    const result = caught(() => exec(jsWrapperPayloadRef<URLPattern>(this2), this2, input2, baseUrl2), ThrownBindgenError);
    return hostFnReturn<Pinned<URLPatternResult> | null | ThrownBindgenError, Pinned<URLPatternResult> | null>(result, value => {
      if (value !== null) return value.intoJs();
      return JS_LOCAL_NULL;
    });
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__protocol(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getProtocol(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__username(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getUsername(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__password(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getPassword(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__hostname(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getHostname(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__port(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getPort(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__pathname(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getPathname(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__search(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getSearch(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__hash(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2(jsWrapperPayloadRef<URLPattern>(this_).getHash(), value => toJsString(value));
  });
}

export function Bun__Bindgen__URLPatternPrototypeGetter__hasRegExpGroups(global: true | null, this_: unknown): JSValue {
  return JsScopeWith<JSValue>(global, () => {
    return hostFnReturn2<boolean>(jsWrapperPayloadRef<URLPattern>(this_).hasRegexpGroups, value => bool(value));
  });
}

export class URLPatternComponentResult implements Value {
  constructor(
    readonly input: JSValue,
    readonly groups: JSValue,
  ) {}

  intoJs(): JSValue {
    const values = this.input;
    const values2 = this.groups;
    return toJsObject(598, 39, true, [values, values2]);
  }
}

export class URLPatternInit implements Value {
  unused: u8 = 0;

  constructor(
    readonly baseUrl: CoreString | null,
    readonly hash: CoreString | null,
    readonly hostname: CoreString | null,
    readonly password: CoreString | null,
    readonly pathname: CoreString | null,
    readonly port: CoreString | null,
    readonly protocol: CoreString | null,
    readonly search: CoreString | null,
    readonly username: CoreString | null,
  ) {}

  static fromExtern(value: Pinned<ExternURLPatternInit>): Pinned<URLPatternInit> {
    return new URLPatternInit(
      value.baseUrl === null ? null : adoptString(value.baseUrl),
      value.hash === null ? null : adoptString(value.hash),
      value.hostname === null ? null : adoptString(value.hostname),
      value.password === null ? null : adoptString(value.password),
      value.pathname === null ? null : adoptString(value.pathname),
      value.port === null ? null : adoptString(value.port),
      value.protocol === null ? null : adoptString(value.protocol),
      value.search === null ? null : adoptString(value.search),
      value.username === null ? null : adoptString(value.username),
    );
  }

  intoJs(this: Pinned<URLPatternInit>): JSValue {
    const value = this.baseUrl;
    const x = value !== null ? toJsString(value) : JSVALUE_ZERO;
    const hash = this.hash;
    const x2 = hash !== null ? toJsString(hash) : JSVALUE_ZERO;
    const hostname = this.hostname;
    const x3 = hostname !== null ? toJsString(hostname) : JSVALUE_ZERO;
    const password = this.password;
    const x4 = password !== null ? toJsString(password) : JSVALUE_ZERO;
    const pathname = this.pathname;
    const x5 = pathname !== null ? toJsString(pathname) : JSVALUE_ZERO;
    const port = this.port;
    const x6 = port !== null ? toJsString(port) : JSVALUE_ZERO;
    const protocol = this.protocol;
    const x7 = protocol !== null ? toJsString(protocol) : JSVALUE_ZERO;
    const search = this.search;
    const x8 = search !== null ? toJsString(search) : JSVALUE_ZERO;
    const username = this.username;
    const values: Lasting<JSValue[]> = [x, x2, x3, x4, x5, x6, x7, x8, username !== null ? toJsString(username) : JSVALUE_ZERO];
    return toJsObject(609, 40, false, values);
  }
}

export class ExternURLPatternInit implements Value {
  constructor(
    public baseUrl: Pinned<WTFStringImplStruct> | null,
    readonly hash: Pinned<WTFStringImplStruct> | null,
    readonly hostname: Pinned<WTFStringImplStruct> | null,
    readonly password: Pinned<WTFStringImplStruct> | null,
    readonly pathname: Pinned<WTFStringImplStruct> | null,
    readonly port: Pinned<WTFStringImplStruct> | null,
    readonly protocol: Pinned<WTFStringImplStruct> | null,
    readonly search: Pinned<WTFStringImplStruct> | null,
    readonly username: Pinned<WTFStringImplStruct> | null,
  ) {}
}

export const enum URLPatternInputKind {
  Init,
  String,
}
export type URLPatternInput =
  | { readonly kind: URLPatternInputKind.Init; readonly value: Pinned<URLPatternInit> }
  | { readonly kind: URLPatternInputKind.String; readonly value: CoreString };

export class ExternURLPatternInput implements Value {
  constructor(
    readonly data: ExternURLPatternInputData,
    readonly tag: u8,
  ) {}
}

export class ExternURLPatternInputData implements Value {
  constructor(
    readonly init: Pinned<ExternURLPatternInit>,
    readonly string_: Pinned<WTFStringImplStruct> | null,
  ) {}
}

function urlPatternInputFromExtern(value: ExternURLPatternInput): URLPatternInput {
  if (value.tag === 0) return { kind: URLPatternInputKind.Init, value: URLPatternInit.fromExtern(value.data.init) };
  if (value.tag === 1) return { kind: URLPatternInputKind.String, value: adoptString(value.data.string_) };
  unreachable();
}

export class URLPatternOptions implements Value {
  constructor(readonly ignoreCase: boolean) {}

  static fromExtern(value: boolean): URLPatternOptions {
    return new URLPatternOptions(value);
  }
}

export class URLPatternResult implements Value {
  unused: u8 = 0;

  constructor(
    readonly inputs: JSValue,
    readonly protocol: URLPatternComponentResult,
    readonly username: URLPatternComponentResult,
    readonly password: URLPatternComponentResult,
    readonly hostname: URLPatternComponentResult,
    readonly port: URLPatternComponentResult,
    readonly pathname: URLPatternComponentResult,
    readonly search: URLPatternComponentResult,
    readonly hash: URLPatternComponentResult,
  ) {}

  intoJs(this: Pinned<URLPatternResult>): JSValue {
    const values: Lasting<JSValue[]> = [
      this.inputs,
      this.protocol.intoJs(),
      this.username.intoJs(),
      this.password.intoJs(),
      this.hostname.intoJs(),
      this.port.intoJs(),
      this.pathname.intoJs(),
      this.search.intoJs(),
      this.hash.intoJs(),
    ];
    return toJsObject(619, 41, true, values);
  }
}
