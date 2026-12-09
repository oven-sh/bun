"use on demand";
import { stringified } from "../../../../rust/script.ts";
import { Loan } from "../../../../rust/spare.ts";
import type { Any } from "../../../../../bun/rust/script.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { usizeOfInt } from "../../../../rust/integers.ts";
import { type Aim, aim, boxed } from "../../../../rust/pointers.ts";
import {
  addressOf,
  bytesOrTextOf,
  callInternal,
  classOf,
  countOnStack,
  held,
  isEmpty,
  item,
  itemOnStack,
  itemsOf,
  newWrapper,
  prototypeAt,
  setHeld,
  valueAt,
} from "../../../../rust/script.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { EMPTY, latin1 } from "dough";
import { JSMySQLQuery, OfPostgresSQLConnection, PostgresSQLQuery } from "../../../ahead.ts";
import {
  Bun__Bindgen__ColorJs__color,
  Bun__Bindgen__CssInternals__attrTest,
  Bun__Bindgen__CssInternals__minifyErrorTestWithOptions,
  Bun__Bindgen__CssInternals__minifyTest,
  Bun__Bindgen__CssInternals__minifyTestWithOptions,
  Bun__Bindgen__CssInternals__prefixTest,
  Bun__Bindgen__CssInternals__prefixTestWithOptions,
  Bun__Bindgen__CssInternals__test,
  Bun__Bindgen__CssInternals__testWithOptions,
  type CssParserFlag,
  ExternBrowserTargets,
  ExternColorChannels,
  ExternColorInput,
  ExternColorInputData,
  type OutputColorFormat,
} from "../../../codegen/generated-bindgen-bun-css-jsc.ts";
import {
  Bun__Bindgen__HostedGitInfoJsc__fromUrl,
  Bun__Bindgen__HostedGitInfoJsc__parseUrl,
  Bun__Bindgen__IniJsc__loadNpmrc,
  Bun__Bindgen__IniJsc__parse,
  Bun__Bindgen__InstallBinding__parseLockfile,
  Bun__Bindgen__NpmJsc__architectureIsMatch,
  Bun__Bindgen__NpmJsc__operatingSystemIsMatch,
  Bun__Bindgen__NpmJsc__parseManifest,
} from "../../../codegen/generated-bindgen-bun-install-jsc.ts";
import { Bun__Bindgen__Macros__onSettled } from "../../../codegen/generated-bindgen-bun-js-parser-jsc.ts";
import {
  Bun__Bindgen__BunStringJsc__escapeRegExp,
  Bun__Bindgen__BunStringJsc__escapeRegExpForPackageNameMatching,
  Bun__Bindgen__BunStringJsc__toUTF16AllocSentinel,
  Bun__Bindgen__BytecodeOrderRecorder__namesForTesting,
  Bun__Bindgen__FmtJsc__fmtString,
  type BytecodeOrderTextKind,
} from "../../../codegen/generated-bindgen-bun-jsc.ts";
import {
  Bun__Bindgen__PatchTesting__apply,
  Bun__Bindgen__PatchTesting__makeDiff,
  Bun__Bindgen__PatchTesting__parse,
} from "../../../codegen/generated-bindgen-bun-patch-jsc.ts";
import {
  Bun__Bindgen__ArchiveClass__construct,
  Bun__Bindgen__ArchiveClass__write,
  Bun__Bindgen__ArchiveInternals__readTar,
  Bun__Bindgen__ArchiveInternals__writeTar,
  Bun__Bindgen__ArchivePrototype__blob,
  Bun__Bindgen__ArchivePrototype__bytes,
  Bun__Bindgen__ArchivePrototype__extract,
  Bun__Bindgen__ArchivePrototype__files,
  Bun__Bindgen__BakePlugins__checkFramework,
  Bun__Bindgen__BakePlugins__isRestart,
  Bun__Bindgen__BakePlugins__isRestarting,
  Bun__Bindgen__BakePlugins__restartProcess,
  Bun__Bindgen__BakePlugins__setConfigPlugins,
  Bun__Bindgen__BakePlugins__setPages,
  Bun__Bindgen__BunTest__bunTestCatch,
  Bun__Bindgen__BunTest__bunTestDoneCallback,
  Bun__Bindgen__BunTest__bunTestThen,
  Bun__Bindgen__BunTest__hook,
  Bun__Bindgen__CheckerQueriesTesting__describeCheckerQueries,
  Bun__Bindgen__CodeResolverTesting__describeCodeGraph,
  Bun__Bindgen__CodeResolverTesting__resolveComputedSpecifier,
  Bun__Bindgen__CrashHandlerJsc__abort,
  Bun__Bindgen__CrashHandlerJsc__fastfail,
  Bun__Bindgen__CrashHandlerJsc__getFeatureData,
  Bun__Bindgen__CrashHandlerJsc__getMachOImageZeroOffset,
  Bun__Bindgen__CrashHandlerJsc__operatorNew,
  Bun__Bindgen__CrashHandlerJsc__outOfMemory,
  Bun__Bindgen__CrashHandlerJsc__panic,
  Bun__Bindgen__CrashHandlerJsc__raiseIgnoringPanicHandler,
  Bun__Bindgen__CrashHandlerJsc__rootError,
  Bun__Bindgen__CrashHandlerJsc__rustPanic,
  Bun__Bindgen__CrashHandlerJsc__segfault,
  Bun__Bindgen__CrashHandlerJsc__segfaultHoldingThreadSuspendLock,
  Bun__Bindgen__CrashHandlerJsc__segfaultInDll,
  Bun__Bindgen__CrashHandlerJsc__stackOverflow,
  Bun__Bindgen__CrashHandlerJsc__stackTraceStartsAtSignedReturnAddress,
  Bun__Bindgen__CrashHandlerJsc__trap,
  Bun__Bindgen__DevServer__getDeinitCountForTesting,
  Bun__Bindgen__DiffObject__applyPatch,
  Bun__Bindgen__DiffObject__arrays,
  Bun__Bindgen__DiffObject__chars,
  Bun__Bindgen__DiffObject__createPatch,
  Bun__Bindgen__DiffObject__hunks,
  Bun__Bindgen__DiffObject__lines,
  Bun__Bindgen__DiffObject__parsePatch,
  Bun__Bindgen__DiffObject__words,
  Bun__Bindgen__Environment__isInPreload,
  Bun__Bindgen__ExpectClassGetter__not,
  Bun__Bindgen__ExpectClassGetter__rejectsTo,
  Bun__Bindgen__ExpectClassGetter__resolvesTo,
  Bun__Bindgen__ExpectClass__addEqualityTesters,
  Bun__Bindgen__ExpectClass__addSnapshotSerializer,
  Bun__Bindgen__ExpectClass__any,
  Bun__Bindgen__ExpectClass__anything,
  Bun__Bindgen__ExpectClass__arrayContaining,
  Bun__Bindgen__ExpectClass__assertions,
  Bun__Bindgen__ExpectClass__call,
  Bun__Bindgen__ExpectClass__closeTo,
  Bun__Bindgen__ExpectClass__construct,
  Bun__Bindgen__ExpectClass__extend,
  Bun__Bindgen__ExpectClass__getState,
  Bun__Bindgen__ExpectClass__hasAssertions,
  Bun__Bindgen__ExpectClass__objectContaining,
  Bun__Bindgen__ExpectClass__poll,
  Bun__Bindgen__ExpectClass__setState,
  Bun__Bindgen__ExpectClass__soft,
  Bun__Bindgen__ExpectClass__stringContaining,
  Bun__Bindgen__ExpectClass__stringMatching,
  Bun__Bindgen__ExpectClass__toSatisfy,
  Bun__Bindgen__ExpectClass__unreachable,
  Bun__Bindgen__ExpectCustomAsymmetricMatcherPrototype__asymmetricMatch,
  Bun__Bindgen__ExpectDeferred__checkPolled,
  Bun__Bindgen__ExpectDeferred__onSettled,
  Bun__Bindgen__ExpectDeferred__pollOnce,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__assertionCalls,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__currentTestName,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__customTesters,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__equals,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__expand,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__expectedAssertionsNumber,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__isExpectingAssertions,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__isNot,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__promise,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__suppressedErrors,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__testPath,
  Bun__Bindgen__ExpectMatcherContextPrototypeGetter__utils,
  Bun__Bindgen__ExpectPrototypeGetter__not,
  Bun__Bindgen__ExpectPrototypeGetter__rejects,
  Bun__Bindgen__ExpectPrototypeGetter__resolves,
  Bun__Bindgen__ExpectPrototype__fail,
  Bun__Bindgen__ExpectPrototype__lastCalledWith,
  Bun__Bindgen__ExpectPrototype__lastReturnedWith,
  Bun__Bindgen__ExpectPrototype__nthCalledWith,
  Bun__Bindgen__ExpectPrototype__nthReturnedWith,
  Bun__Bindgen__ExpectPrototype__pass,
  Bun__Bindgen__ExpectPrototype__toBe,
  Bun__Bindgen__ExpectPrototype__toBeArray,
  Bun__Bindgen__ExpectPrototype__toBeArrayOfSize,
  Bun__Bindgen__ExpectPrototype__toBeBoolean,
  Bun__Bindgen__ExpectPrototype__toBeCalled,
  Bun__Bindgen__ExpectPrototype__toBeCalledTimes,
  Bun__Bindgen__ExpectPrototype__toBeCalledWith,
  Bun__Bindgen__ExpectPrototype__toBeCloseTo,
  Bun__Bindgen__ExpectPrototype__toBeDate,
  Bun__Bindgen__ExpectPrototype__toBeDefined,
  Bun__Bindgen__ExpectPrototype__toBeEmpty,
  Bun__Bindgen__ExpectPrototype__toBeEmptyObject,
  Bun__Bindgen__ExpectPrototype__toBeEven,
  Bun__Bindgen__ExpectPrototype__toBeFalse,
  Bun__Bindgen__ExpectPrototype__toBeFalsy,
  Bun__Bindgen__ExpectPrototype__toBeFinite,
  Bun__Bindgen__ExpectPrototype__toBeFunction,
  Bun__Bindgen__ExpectPrototype__toBeGreaterThan,
  Bun__Bindgen__ExpectPrototype__toBeGreaterThanOrEqual,
  Bun__Bindgen__ExpectPrototype__toBeInstanceOf,
  Bun__Bindgen__ExpectPrototype__toBeInteger,
  Bun__Bindgen__ExpectPrototype__toBeLessThan,
  Bun__Bindgen__ExpectPrototype__toBeLessThanOrEqual,
  Bun__Bindgen__ExpectPrototype__toBeNaN,
  Bun__Bindgen__ExpectPrototype__toBeNegative,
  Bun__Bindgen__ExpectPrototype__toBeNil,
  Bun__Bindgen__ExpectPrototype__toBeNull,
  Bun__Bindgen__ExpectPrototype__toBeNumber,
  Bun__Bindgen__ExpectPrototype__toBeObject,
  Bun__Bindgen__ExpectPrototype__toBeOdd,
  Bun__Bindgen__ExpectPrototype__toBeOneOf,
  Bun__Bindgen__ExpectPrototype__toBePositive,
  Bun__Bindgen__ExpectPrototype__toBeString,
  Bun__Bindgen__ExpectPrototype__toBeSymbol,
  Bun__Bindgen__ExpectPrototype__toBeTrue,
  Bun__Bindgen__ExpectPrototype__toBeTruthy,
  Bun__Bindgen__ExpectPrototype__toBeTypeOf,
  Bun__Bindgen__ExpectPrototype__toBeUndefined,
  Bun__Bindgen__ExpectPrototype__toBeValidDate,
  Bun__Bindgen__ExpectPrototype__toBeWithin,
  Bun__Bindgen__ExpectPrototype__toContain,
  Bun__Bindgen__ExpectPrototype__toContainAllKeys,
  Bun__Bindgen__ExpectPrototype__toContainAllValues,
  Bun__Bindgen__ExpectPrototype__toContainAnyKeys,
  Bun__Bindgen__ExpectPrototype__toContainAnyValues,
  Bun__Bindgen__ExpectPrototype__toContainEqual,
  Bun__Bindgen__ExpectPrototype__toContainKey,
  Bun__Bindgen__ExpectPrototype__toContainKeys,
  Bun__Bindgen__ExpectPrototype__toContainValue,
  Bun__Bindgen__ExpectPrototype__toContainValues,
  Bun__Bindgen__ExpectPrototype__toEndWith,
  Bun__Bindgen__ExpectPrototype__toEqual,
  Bun__Bindgen__ExpectPrototype__toEqualIgnoringWhitespace,
  Bun__Bindgen__ExpectPrototype__toHaveBeenCalled,
  Bun__Bindgen__ExpectPrototype__toHaveBeenCalledAfter,
  Bun__Bindgen__ExpectPrototype__toHaveBeenCalledBefore,
  Bun__Bindgen__ExpectPrototype__toHaveBeenCalledExactlyOnceWith,
  Bun__Bindgen__ExpectPrototype__toHaveBeenCalledOnce,
  Bun__Bindgen__ExpectPrototype__toHaveBeenCalledTimes,
  Bun__Bindgen__ExpectPrototype__toHaveBeenCalledWith,
  Bun__Bindgen__ExpectPrototype__toHaveBeenLastCalledWith,
  Bun__Bindgen__ExpectPrototype__toHaveBeenNthCalledWith,
  Bun__Bindgen__ExpectPrototype__toHaveLastResolvedWith,
  Bun__Bindgen__ExpectPrototype__toHaveLastReturnedWith,
  Bun__Bindgen__ExpectPrototype__toHaveLength,
  Bun__Bindgen__ExpectPrototype__toHaveNthResolvedWith,
  Bun__Bindgen__ExpectPrototype__toHaveNthReturnedWith,
  Bun__Bindgen__ExpectPrototype__toHaveProperty,
  Bun__Bindgen__ExpectPrototype__toHaveResolved,
  Bun__Bindgen__ExpectPrototype__toHaveResolvedTimes,
  Bun__Bindgen__ExpectPrototype__toHaveResolvedWith,
  Bun__Bindgen__ExpectPrototype__toHaveReturned,
  Bun__Bindgen__ExpectPrototype__toHaveReturnedTimes,
  Bun__Bindgen__ExpectPrototype__toHaveReturnedWith,
  Bun__Bindgen__ExpectPrototype__toInclude,
  Bun__Bindgen__ExpectPrototype__toIncludeRepeated,
  Bun__Bindgen__ExpectPrototype__toMatch,
  Bun__Bindgen__ExpectPrototype__toMatchFileSnapshot,
  Bun__Bindgen__ExpectPrototype__toMatchInlineSnapshot,
  Bun__Bindgen__ExpectPrototype__toMatchObject,
  Bun__Bindgen__ExpectPrototype__toMatchSnapshot,
  Bun__Bindgen__ExpectPrototype__toReturn,
  Bun__Bindgen__ExpectPrototype__toSatisfy,
  Bun__Bindgen__ExpectPrototype__toStartWith,
  Bun__Bindgen__ExpectPrototype__toStrictEqual,
  Bun__Bindgen__ExpectPrototype__toThrow,
  Bun__Bindgen__ExpectPrototype__toThrowError,
  Bun__Bindgen__ExpectPrototype__toThrowErrorMatchingInlineSnapshot,
  Bun__Bindgen__ExpectPrototype__toThrowErrorMatchingSnapshot,
  Bun__Bindgen__ExpectStaticPrototypeGetter__not,
  Bun__Bindgen__ExpectStaticPrototypeGetter__rejectsTo,
  Bun__Bindgen__ExpectStaticPrototypeGetter__resolvesTo,
  Bun__Bindgen__ExpectStaticPrototype__any,
  Bun__Bindgen__ExpectStaticPrototype__anything,
  Bun__Bindgen__ExpectStaticPrototype__arrayContaining,
  Bun__Bindgen__ExpectStaticPrototype__closeTo,
  Bun__Bindgen__ExpectStaticPrototype__objectContaining,
  Bun__Bindgen__ExpectStaticPrototype__stringContaining,
  Bun__Bindgen__ExpectStaticPrototype__stringMatching,
  Bun__Bindgen__ExpectStaticPrototype__toSatisfy,
  Bun__Bindgen__ExpectTypeOfClass__call,
  Bun__Bindgen__ExpectTypeOfClass__construct,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__asserts,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__branded,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__constructorParameters,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__guards,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__instance,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__items,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__not,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__parameters,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__resolves,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__returns,
  Bun__Bindgen__ExpectTypeOfPrototypeGetter__thisParameter,
  Bun__Bindgen__ExpectTypeOfPrototype__exclude,
  Bun__Bindgen__ExpectTypeOfPrototype__extract,
  Bun__Bindgen__ExpectTypeOfPrototype__map,
  Bun__Bindgen__ExpectTypeOfPrototype__omit,
  Bun__Bindgen__ExpectTypeOfPrototype__parameter,
  Bun__Bindgen__ExpectTypeOfPrototype__pick,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeAny,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeArray,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeBigInt,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeBoolean,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeCallableWith,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeConstructibleWith,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeFunction,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeNever,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeNull,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeNullable,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeNumber,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeObject,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeString,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeSymbol,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeUndefined,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeUnknown,
  Bun__Bindgen__ExpectTypeOfPrototype__toBeVoid,
  Bun__Bindgen__ExpectTypeOfPrototype__toEqualTypeOf,
  Bun__Bindgen__ExpectTypeOfPrototype__toExtend,
  Bun__Bindgen__ExpectTypeOfPrototype__toHaveProperty,
  Bun__Bindgen__ExpectTypeOfPrototype__toMatchObjectType,
  Bun__Bindgen__ExpectTypeOfPrototype__toMatchTypeOf,
  Bun__Bindgen__Expect__applyCustomMatcher,
  Bun__Bindgen__Expect__diff,
  Bun__Bindgen__Expect__expectedColor,
  Bun__Bindgen__Expect__matcherContextEquals,
  Bun__Bindgen__Expect__matcherHint,
  Bun__Bindgen__Expect__printExpected,
  Bun__Bindgen__Expect__printReceived,
  Bun__Bindgen__Expect__printWithType,
  Bun__Bindgen__Expect__receivedColor,
  Bun__Bindgen__Expect__stringify,
  Bun__Bindgen__Expect__toSatisfyAsCustomMatcher,
  Bun__Bindgen__FileSystemRouterClass__construct,
  Bun__Bindgen__FileSystemRouterPrototypeGetter__assetPrefix,
  Bun__Bindgen__FileSystemRouterPrototypeGetter__origin,
  Bun__Bindgen__FileSystemRouterPrototypeGetter__routes,
  Bun__Bindgen__FileSystemRouterPrototypeGetter__style,
  Bun__Bindgen__FileSystemRouterPrototype__match,
  Bun__Bindgen__FileSystemRouterPrototype__reload,
  Bun__Bindgen__FrameworkFileSystemRouterClass__construct,
  Bun__Bindgen__FrameworkFileSystemRouterPrototype__match,
  Bun__Bindgen__FrameworkFileSystemRouterPrototype__toJSON,
  Bun__Bindgen__FrameworkRouter__parseRoutePattern,
  Bun__Bindgen__HTMLBundlePrototypeGetter__index,
  Bun__Bindgen__JSBundler__onRejectSetup,
  Bun__Bindgen__JSBundler__onResolveSetup,
  Bun__Bindgen__Jest__askedByCompiledTestFile,
  Bun__Bindgen__Jest__fileGeneration,
  Bun__Bindgen__Jest__jest,
  Bun__Bindgen__Jest__nodeTestMarkResult,
  Bun__Bindgen__Jest__returnUndefined,
  Bun__Bindgen__Jest__setDefaultTimeout,
  Bun__Bindgen__JscHooks__onRejectPreload,
  Bun__Bindgen__JscHooks__onResolvePreload,
  Bun__Bindgen__LinearFifoTesting__orderedRemoveProbe,
  Bun__Bindgen__MarkdownObjectInternals__setMaxMarkdownBlockBytesForTesting,
  Bun__Bindgen__MarkdownObject__ansi,
  Bun__Bindgen__MarkdownObject__html,
  Bun__Bindgen__MarkdownObject__react,
  Bun__Bindgen__MarkdownObject__render,
  Bun__Bindgen__MatchedRoutePrototypeGetter__filePath,
  Bun__Bindgen__MatchedRoutePrototypeGetter__kind,
  Bun__Bindgen__MatchedRoutePrototypeGetter__name,
  Bun__Bindgen__MatchedRoutePrototypeGetter__params,
  Bun__Bindgen__MatchedRoutePrototypeGetter__pathname,
  Bun__Bindgen__MatchedRoutePrototypeGetter__query,
  Bun__Bindgen__MatchedRoutePrototypeGetter__scriptSrc,
  Bun__Bindgen__MatchedRoutePrototypeGetter__src,
  Bun__Bindgen__NodeZipBinding__createEncoder,
  Bun__Bindgen__NodeZipBinding__createMember,
  Bun__Bindgen__NodeZipBinding__createWriter,
  Bun__Bindgen__NodeZipBinding__openIndex,
  Bun__Bindgen__NodeZipBinding__openIndexSync,
  Bun__Bindgen__NodeZipBinding__readIndex,
  Bun__Bindgen__PackCommand__readTarball,
  Bun__Bindgen__PrettyFormat__indent,
  Bun__Bindgen__PrettyFormat__printChild,
  Bun__Bindgen__PrettyFormat__printer,
  Bun__Bindgen__SSLConfig__protocolVersionCode,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__afterAll,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__afterEach,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__aroundAll,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__aroundEach,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__beforeAll,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__beforeEach,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__concurrent,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__describe,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__failing,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__fails,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__only,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__sequential,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__serial,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__shuffle,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__skip,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__suite,
  Bun__Bindgen__ScopeFunctionsPrototypeGetter__todo,
  Bun__Bindgen__ScopeFunctionsPrototype__concurrentIf,
  Bun__Bindgen__ScopeFunctionsPrototype__each,
  Bun__Bindgen__ScopeFunctionsPrototype__extend,
  Bun__Bindgen__ScopeFunctionsPrototype__failingIf,
  Bun__Bindgen__ScopeFunctionsPrototype__for,
  Bun__Bindgen__ScopeFunctionsPrototype__if,
  Bun__Bindgen__ScopeFunctionsPrototype__override,
  Bun__Bindgen__ScopeFunctionsPrototype__runIf,
  Bun__Bindgen__ScopeFunctionsPrototype__scoped,
  Bun__Bindgen__ScopeFunctionsPrototype__serialIf,
  Bun__Bindgen__ScopeFunctionsPrototype__skipIf,
  Bun__Bindgen__ScopeFunctionsPrototype__todoIf,
  Bun__Bindgen__ScopeFunctions__callAsFunction,
  Bun__Bindgen__ServerBody__onRejectPlugins,
  Bun__Bindgen__ServerBody__onResolvePlugins,
  Bun__Bindgen__TestContextPrototypeGetter__annotate,
  Bun__Bindgen__TestContextPrototypeGetter__expect,
  Bun__Bindgen__TestContextPrototypeGetter__onTestFailed,
  Bun__Bindgen__TestContextPrototypeGetter__onTestFinished,
  Bun__Bindgen__TestContextPrototypeGetter__signal,
  Bun__Bindgen__TestContextPrototypeGetter__skip,
  Bun__Bindgen__TestContextPrototypeGetter__task,
  Bun__Bindgen__TestContextPrototype__callInstance,
  Bun__Bindgen__TestContext__adoptAsyncContext,
  Bun__Bindgen__TestContext__annotate,
  Bun__Bindgen__TestContext__aroundOnFulfilled,
  Bun__Bindgen__TestContext__aroundOnRejected,
  Bun__Bindgen__TestContext__aroundRun,
  Bun__Bindgen__TestContext__aroundSetUp,
  Bun__Bindgen__TestContext__aroundTearDown,
  Bun__Bindgen__TestContext__assertions,
  Bun__Bindgen__TestContext__deferHook,
  Bun__Bindgen__TestContext__expect,
  Bun__Bindgen__TestContext__fixtureOnCleanup,
  Bun__Bindgen__TestContext__fixtureOnFulfilled,
  Bun__Bindgen__TestContext__fixtureOnRejected,
  Bun__Bindgen__TestContext__fixtureSetUp,
  Bun__Bindgen__TestContext__fixtureTearDown,
  Bun__Bindgen__TestContext__getCurrentTest,
  Bun__Bindgen__TestContext__getState,
  Bun__Bindgen__TestContext__hasAssertions,
  Bun__Bindgen__TestContext__poll,
  Bun__Bindgen__TestContext__rejectWithThis,
  Bun__Bindgen__TestContext__setState,
  Bun__Bindgen__TestContext__skip,
  Bun__Bindgen__TestContext__soft,
  Bun__Bindgen__TestContext__useFixture,
  Bun__Bindgen__TranspilerClass__construct,
  Bun__Bindgen__TranspilerPrototype__scan,
  Bun__Bindgen__TranspilerPrototype__scanImports,
  Bun__Bindgen__TranspilerPrototype__transform,
  Bun__Bindgen__TranspilerPrototype__transformSync,
  Bun__Bindgen__TrimTesting__readTrimTable,
  Bun__Bindgen__TrimTesting__trimExecutable,
  Bun__Bindgen__URLPatternClass__construct1,
  Bun__Bindgen__URLPatternClass__construct2,
  Bun__Bindgen__URLPatternPrototypeGetter__hasRegExpGroups,
  Bun__Bindgen__URLPatternPrototypeGetter__hash,
  Bun__Bindgen__URLPatternPrototypeGetter__hostname,
  Bun__Bindgen__URLPatternPrototypeGetter__password,
  Bun__Bindgen__URLPatternPrototypeGetter__pathname,
  Bun__Bindgen__URLPatternPrototypeGetter__port,
  Bun__Bindgen__URLPatternPrototypeGetter__protocol,
  Bun__Bindgen__URLPatternPrototypeGetter__search,
  Bun__Bindgen__URLPatternPrototypeGetter__username,
  Bun__Bindgen__URLPatternPrototype__exec,
  Bun__Bindgen__URLPatternPrototype__test,
  Bun__Bindgen__ViUtils__resetConfig,
  Bun__Bindgen__ViUtils__setConfig,
  Bun__Bindgen__ViWait__onFulfilled,
  Bun__Bindgen__ViWait__onRejected,
  Bun__Bindgen__ViWait__waitFor,
  Bun__Bindgen__ViWait__waitUntil,
  Bun__Bindgen__XMLObject__parse,
  Bun__Bindgen__XMLObject__stringify,
  Bun__Bindgen__ZipEncoderPrototypeGetter__isFull,
  Bun__Bindgen__ZipEncoderPrototype__close,
  Bun__Bindgen__ZipEncoderPrototype__finish,
  Bun__Bindgen__ZipEncoderPrototype__flush,
  Bun__Bindgen__ZipEncoderPrototype__push,
  Bun__Bindgen__ZipIndexPrototypeGetter__appendOffset,
  Bun__Bindgen__ZipIndexPrototype__check,
  Bun__Bindgen__ZipIndexPrototype__comment,
  Bun__Bindgen__ZipIndexPrototype__member,
  Bun__Bindgen__ZipIndexPrototype__names,
  Bun__Bindgen__ZipIndexPrototype__rawComment,
  Bun__Bindgen__ZipMemberPrototypeGetter__compressedSize,
  Bun__Bindgen__ZipMemberPrototypeGetter__crc32,
  Bun__Bindgen__ZipMemberPrototypeGetter__dataOffset,
  Bun__Bindgen__ZipMemberPrototypeGetter__flags,
  Bun__Bindgen__ZipMemberPrototypeGetter__isSymlink,
  Bun__Bindgen__ZipMemberPrototypeGetter__method,
  Bun__Bindgen__ZipMemberPrototypeGetter__mode,
  Bun__Bindgen__ZipMemberPrototypeGetter__size,
  Bun__Bindgen__ZipMemberPrototype__comment,
  Bun__Bindgen__ZipMemberPrototype__compress,
  Bun__Bindgen__ZipMemberPrototype__compressSync,
  Bun__Bindgen__ZipMemberPrototype__contentOfBytes,
  Bun__Bindgen__ZipMemberPrototype__contentOfBytesSync,
  Bun__Bindgen__ZipMemberPrototype__contentOfFile,
  Bun__Bindgen__ZipMemberPrototype__contentOfFileSync,
  Bun__Bindgen__ZipMemberPrototype__copy,
  Bun__Bindgen__ZipMemberPrototype__descriptor,
  Bun__Bindgen__ZipMemberPrototype__localHeader,
  Bun__Bindgen__ZipMemberPrototype__modified,
  Bun__Bindgen__ZipMemberPrototype__nameBuffer,
  Bun__Bindgen__ZipMemberPrototype__placedAt,
  Bun__Bindgen__ZipMemberPrototype__reader,
  Bun__Bindgen__ZipMemberPrototype__streamed,
  Bun__Bindgen__ZipReaderPrototypeGetter__isDone,
  Bun__Bindgen__ZipReaderPrototype__close,
  Bun__Bindgen__ZipReaderPrototype__readBytes,
  Bun__Bindgen__ZipReaderPrototype__readFile,
  Bun__Bindgen__ZipWriterPrototype__add,
  Bun__Bindgen__ZipWriterPrototype__addCopy,
  Bun__Bindgen__ZipWriterPrototype__close,
  Bun__Bindgen__ZipWriterPrototype__finish,
  Bun__Bindgen__ZipWriterPrototype__keep,
  Bun__Bindgen__ZipWriterPrototype__pass,
  Bun__Bindgen__ZipWriterPrototype__take,
  ExternALPNProtocols,
  ExternALPNProtocolsData,
  ExternAnsiTheme,
  ExternApplyOptions,
  ExternAutolinkOptions,
  ExternAutolinks,
  ExternAutolinksData,
  ExternBunTestOptions,
  ExternCallbackOrOptions,
  ExternCallbackOrOptionsData,
  ExternComponentOverrides,
  ExternDescriptionOrCallback,
  ExternDescriptionOrCallbackData,
  ExternFileSystemRouterOptions,
  ExternFileToApply,
  ExternHeadingOptions,
  ExternHeadings,
  ExternHeadingsData,
  ExternHunkToApply,
  ExternHunksOptions,
  ExternLinesOptions,
  ExternMarkdownOptions,
  ExternOptions,
  ExternPatchOptions,
  ExternPatchToApply,
  ExternPatchToApplyData,
  ExternReactOptions,
  ExternReadTarOptions,
  ExternRenderCallbacks,
  ExternRetry,
  ExternRetryData,
  ExternRoutable,
  ExternRoutableData,
  ExternTLSOptions,
  ExternTLSOptionsFile,
  ExternTLSOptionsFileData,
  ExternTLSOptionsSingleFile,
  ExternTLSOptionsSingleFileData,
  ExternTLSVersion,
  ExternTLSVersionData,
  ExternTextOptions,
  ExternTranspilerExports,
  ExternTranspilerExternal,
  ExternTranspilerExternalData,
  ExternTranspilerMinify,
  ExternTranspilerMinifyData,
  ExternTranspilerMinifyOptions,
  ExternTranspilerOptions,
  ExternTranspilerSourcemap,
  ExternTranspilerSourcemapData,
  ExternURLPatternInit,
  ExternURLPatternInput,
  ExternURLPatternInputData,
  ExternWriteTarFile,
  ExternWriteTarOptions,
  type ReadTarSkip,
} from "../../../codegen/generated-bindgen-bun-runtime.ts";
import {
  Bun__Bindgen__MySQLConnectionPrototypeGetter__inTransaction,
  Bun__Bindgen__MySQLConnectionPrototype__close,
  Bun__Bindgen__MySQLConnectionPrototype__flush,
  Bun__Bindgen__MySQLConnectionPrototype__hold,
  Bun__Bindgen__MySQLConnectionPrototype__unhold,
  Bun__Bindgen__MySQLQueryPrototype__cancel,
  Bun__Bindgen__MySQLQueryPrototype__describeResult,
  Bun__Bindgen__MySQLQueryPrototype__run,
  Bun__Bindgen__MySQLQueryPrototype__setMode,
  Bun__Bindgen__MySQLQueryPrototype__setPendingValue,
  Bun__Bindgen__Mysql__createConnection,
  Bun__Bindgen__Mysql__createQuery,
  Bun__Bindgen__Mysql__init,
  Bun__Bindgen__PostgresSQLConnectionPrototypeGetter__inTransaction,
  Bun__Bindgen__PostgresSQLConnectionPrototypeGetter__sasl,
  Bun__Bindgen__PostgresSQLConnectionPrototype__close,
  Bun__Bindgen__PostgresSQLConnectionPrototype__flush,
  Bun__Bindgen__PostgresSQLConnectionPrototype__hold,
  Bun__Bindgen__PostgresSQLConnectionPrototype__ref,
  Bun__Bindgen__PostgresSQLConnectionPrototype__unhold,
  Bun__Bindgen__PostgresSQLQueryPrototype__cancel,
  Bun__Bindgen__PostgresSQLQueryPrototype__copyDone,
  Bun__Bindgen__PostgresSQLQueryPrototype__copyFail,
  Bun__Bindgen__PostgresSQLQueryPrototype__copyResume,
  Bun__Bindgen__PostgresSQLQueryPrototype__copyWrite,
  Bun__Bindgen__PostgresSQLQueryPrototype__describeResult,
  Bun__Bindgen__PostgresSQLQueryPrototype__run,
  Bun__Bindgen__PostgresSQLQueryPrototype__setCopy,
  Bun__Bindgen__PostgresSQLQueryPrototype__setMode,
  Bun__Bindgen__PostgresSQLQueryPrototype__setPendingValue,
  Bun__Bindgen__Postgres__createConnection,
  Bun__Bindgen__Postgres__createQuery,
  Bun__Bindgen__Postgres__init,
} from "../../../codegen/generated-bindgen-bun-sql-jsc.ts";
import { OF_TEXT_TABLE } from "../../../common/tables.ts";
import { ExternWithValue } from "../../../jsc/bindgen/extern-types.ts";
import type { WTFStringImplStruct } from "../../alloc.ts";
import { made } from "../../core/string.ts";
import type { CallFrame } from "../call-frame.ts";
import { JSVALUE_UNDEFINED, JSValue, jsValueAny, jsValueOf } from "../js-value.ts";
import { blobAt } from "../webcore-types.ts";
import { boolTaken, f64Taken, i32Taken, stringTaken, u16Taken, u32Taken, u64Taken, u8Taken, usizeTaken } from "../../outside.ts";
import { Bun__NativePromiseContext__take } from "../../runtime/api/native-promise-context.ts";
import type { RefPtr } from "../../../ptr/index.ts";
import type { JSTranspiler } from "../../../runtime/api/jstranspiler.ts";
import type { HTMLBundle } from "../../../runtime/server/htmlbundle.ts";
import { JSMySQLConnection } from "../../../sql-jsc/mysql/jsmy-sqlconnection.ts";
import type { PostgresSQLConnection } from "../../../sql-jsc/postgres/postgres-sqlconnection.ts";

function takeColorChannels(it: Any): ExternColorChannels {
  return new ExternColorChannels(
    /* r */ f64Taken(item(it, 0)),
    /* g */ f64Taken(item(it, 1)),
    /* b */ f64Taken(item(it, 2)),
    optional(item(it, 3), it => f64Taken(it)),
  );
}

function takeColorInput(it: Any): ExternColorInput {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  let data: Pinned<ExternColorInputData>;
  switch (tag) {
    case 0:
      u8Taken(it2);
      data = new ExternColorInputData(
        /* number */ 0,
        /* list */ new JSValue(EMPTY),
        new ExternColorChannels(/* r */ 0, /* g */ 0, /* b */ 0, /* a */ null),
        /* text */ null,
      );
      break;
    case 1:
      data = new ExternColorInputData(
        /* number */ f64Taken(it2),
        /* list */ new JSValue(EMPTY),
        new ExternColorChannels(/* r */ 0, /* g */ 0, /* b */ 0, /* a */ null),
        /* text */ null,
      );
      break;
    case 2:
      data = new ExternColorInputData(
        /* number */ 0,
        /* list */ JSValue.taken(it2),
        new ExternColorChannels(/* r */ 0, /* g */ 0, /* b */ 0, /* a */ null),
        /* text */ null,
      );
      break;
    case 3:
      data = new ExternColorInputData(
        /* number */ 0,
        /* list */ JSValue.taken(it2),
        new ExternColorChannels(/* r */ 0, /* g */ 0, /* b */ 0, /* a */ null),
        /* text */ null,
      );
      break;
    case 4:
      data = new ExternColorInputData(/* number */ 0, /* list */ new JSValue(EMPTY), takeColorChannels(it2), /* text */ null);
      break;
    default:
      data = new ExternColorInputData(
        /* number */ 0,
        /* list */ new JSValue(EMPTY),
        new ExternColorChannels(/* r */ 0, /* g */ 0, /* b */ 0, /* a */ null),
        /* text */ externBytesTaken(it2),
      );
  }
  return new ExternColorInput(data, tag);
}

export function Bun__Bindgen__ColorChannels__fromJS(value: JSValue, result: Aim<ExternColorChannels> | null): boolean {
  const it = converted("ColorChannels", value);
  if (!!isEmpty(it)) return false;
  aim<ExternColorChannels>(result!, takeColorChannels(it));
  return true;
}

function takeBrowserTargets(it: Any): Pinned<ExternBrowserTargets> {
  return new ExternBrowserTargets(
    /* android */ optional<u32>(item(it, 0), (it: Any): u32 => u32Taken(it)),
    /* chrome */ optional<u32>(item(it, 1), (it: Any): u32 => u32Taken(it)),
    /* edge */ optional<u32>(item(it, 2), (it: Any): u32 => u32Taken(it)),
    /* firefox */ optional<u32>(item(it, 3), (it: Any): u32 => u32Taken(it)),
    /* ie */ optional<u32>(item(it, 4), (it: Any): u32 => u32Taken(it)),
    /* iosSaf */ optional<u32>(item(it, 5), (it: Any): u32 => u32Taken(it)),
    /* opera */ optional<u32>(item(it, 6), (it: Any): u32 => u32Taken(it)),
    /* safari */ optional<u32>(item(it, 7), (it: Any): u32 => u32Taken(it)),
    /* samsung */ optional<u32>(item(it, 8), (it: Any): u32 => u32Taken(it)),
  );
}

function takeCssParserOptions(it: Any): Pinned<Vec<CssParserFlag>> | null {
  return optional<Pinned<Vec<CssParserFlag>>>(item(it, 0), it => vector(it, it => u32Taken(it) as CssParserFlag));
}

export function Bun__Bindgen__Archive__create(given: true | null, structure: unknown): unknown {
  return wrapper(17, 0, 0, structure);
}

export function Bun__Bindgen__Archive__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 17) return held(jsValueAny(value));
  return null;
}

function takeReadTarOptions(it: Any): ExternReadTarOptions {
  return new ExternReadTarOptions(
    /* npm */ boolTaken(item(it, 0)),
    /* windows */ boolTaken(item(it, 1)),
    /* macos */ boolTaken(item(it, 2)),
    /* stream */ boolTaken(item(it, 3)),
    /* pieceSize */ usizeTaken(item(it, 4)),
    /* lateEnd */ boolTaken(item(it, 5)),
    u32Taken(item(it, 6)) as ReadTarSkip,
  );
}

function takeWriteTarFile(it: Any): ExternWriteTarFile {
  "use inline";
  return new ExternWriteTarFile(
    /* size */ f64Taken(item(it, 0)),
    /* given */ usizeTaken(item(it, 1)),
    /* perm */ u32Taken(item(it, 2)),
    /* mtime */ f64Taken(item(it, 3)),
  );
}

function takeWriteTarOptions(it: Any): ExternWriteTarOptions {
  return new ExternWriteTarOptions(
    /* windows */ boolTaken(item(it, 0)),
    /* gzipLevel */ optional<u8>(item(it, 1), (it: Any): u8 => u8Taken(it)),
    /* writeSize */ usizeTaken(item(it, 2)),
    /* finish */ boolTaken(item(it, 3)),
  );
}

function takeLinesOptions(it: Any): Pinned<ExternLinesOptions> {
  return new ExternLinesOptions(
    /* maxEditLength */ optional<number>(item(it, 0), (it: Any): number => f64Taken(it)),
    /* timeout */ boolTaken(item(it, 1)),
    /* callback */ boolTaken(item(it, 2)),
    /* comparator */ boolTaken(item(it, 3)),
    /* oneChangePerToken */ boolTaken(item(it, 4)),
    /* ignoreCase */ boolTaken(item(it, 5)),
    /* ignoreWhitespace */ boolTaken(item(it, 6)),
    /* stripTrailingCr */ boolTaken(item(it, 7)),
    /* newlineIsToken */ boolTaken(item(it, 8)),
    /* ignoreNewlineAtEof */ boolTaken(item(it, 9)),
  );
}

function takeTextOptions(it: Any): ExternTextOptions {
  return new ExternTextOptions(
    /* maxEditLength */ optional<number>(item(it, 0), (it: Any): number => f64Taken(it)),
    /* timeout */ boolTaken(item(it, 1)),
    /* callback */ boolTaken(item(it, 2)),
    /* comparator */ boolTaken(item(it, 3)),
    /* oneChangePerToken */ boolTaken(item(it, 4)),
    /* ignoreCase */ boolTaken(item(it, 5)),
    /* intlSegmenter */ boolTaken(item(it, 6)),
  );
}

function takeOptions(it: Any): ExternOptions {
  return new ExternOptions(
    /* maxEditLength */ optional<number>(item(it, 0), (it: Any): number => f64Taken(it)),
    /* timeout */ boolTaken(item(it, 1)),
    /* callback */ boolTaken(item(it, 2)),
    /* comparator */ boolTaken(item(it, 3)),
    /* oneChangePerToken */ boolTaken(item(it, 4)),
    /* ignoreCase */ boolTaken(item(it, 5)),
  );
}

function takeHunksOptions(it: Any): Pinned<ExternHunksOptions> {
  return new ExternHunksOptions(
    /* context */ f64Taken(item(it, 0)),
    /* maxEditLength */ optional<number>(item(it, 1), (it: Any): number => f64Taken(it)),
    /* timeout */ boolTaken(item(it, 2)),
    /* callback */ boolTaken(item(it, 3)),
    /* comparator */ boolTaken(item(it, 4)),
    /* oneChangePerToken */ boolTaken(item(it, 5)),
    /* ignoreCase */ boolTaken(item(it, 6)),
    /* ignoreWhitespace */ boolTaken(item(it, 7)),
    /* stripTrailingCr */ boolTaken(item(it, 8)),
    /* newlineIsToken */ boolTaken(item(it, 9)),
    /* ignoreNewlineAtEof */ boolTaken(item(it, 10)),
  );
}

function takePatchOptions(it: Any): Pinned<ExternPatchOptions> {
  return new ExternPatchOptions(
    /* oldFileName */ externBytesTaken(item(it, 0)),
    /* newFileName */ externBytesTaken(item(it, 1)),
    /* oldHeader */ taken(item(it, 2)),
    /* newHeader */ taken(item(it, 3)),
    /* headerOptions */ boolTaken(item(it, 4)),
    /* context */ f64Taken(item(it, 5)),
    /* maxEditLength */ optional<number>(item(it, 6), (it: Any): number => f64Taken(it)),
    /* timeout */ boolTaken(item(it, 7)),
    /* callback */ boolTaken(item(it, 8)),
    /* comparator */ boolTaken(item(it, 9)),
    /* oneChangePerToken */ boolTaken(item(it, 10)),
    /* ignoreCase */ boolTaken(item(it, 11)),
    /* ignoreWhitespace */ boolTaken(item(it, 12)),
    /* stripTrailingCr */ boolTaken(item(it, 13)),
    /* newlineIsToken */ boolTaken(item(it, 14)),
    /* ignoreNewlineAtEof */ boolTaken(item(it, 15)),
  );
}

function takeHunkToApply(it: Any): ExternHunkToApply {
  "use inline";
  return new ExternHunkToApply(
    u32Taken(item(it, 0)),
    vector_PtrWTFStringImplStructFn(item(it, 1), it => taken(it)),
  );
}

function takeFileToApply(it: Any): ExternFileToApply {
  return new ExternFileToApply(
    vector(item(it, 0), it => takeHunkToApply(it)),
    boolTaken(item(it, 1)),
  );
}

function takePatchToApply(it: Any): ExternPatchToApply {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternPatchToApplyData(taken(it2), new Vec<ExternHunkToApply>(), new ExternFileToApply(new Vec<ExternHunkToApply>(), false))
      : tag === 1
        ? new ExternPatchToApplyData(
            null,
            vector(it2, it => takeHunkToApply(it)),
            new ExternFileToApply(new Vec<ExternHunkToApply>(), false),
          )
        : new ExternPatchToApplyData(null, new Vec<ExternHunkToApply>(), takeFileToApply(it2));
  return new ExternPatchToApply(data, tag);
}

function takeApplyOptions(it: Any): ExternApplyOptions {
  "use inline";
  return new ExternApplyOptions(boolTaken(item(it, 0)), boolTaken(item(it, 1)), boolTaken(item(it, 2)));
}

function takeAutolinkOptions(it: Any): ExternAutolinkOptions {
  return new ExternAutolinkOptions(
    optional(item(it, 0), it => boolTaken(it)),
    optional(item(it, 1), it => boolTaken(it)),
    optional(item(it, 2), it => boolTaken(it)),
  );
}

function takeAutolinks(it: Any): ExternAutolinks {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternAutolinksData(boolTaken(it2), new ExternAutolinkOptions(null, null, null))
      : new ExternAutolinksData(false, takeAutolinkOptions(it2));
  return new ExternAutolinks(data, tag);
}

function takeHeadingOptions(it: Any): ExternHeadingOptions {
  return new ExternHeadingOptions(
    optional(item(it, 0), it => boolTaken(it)),
    optional(item(it, 1), it => boolTaken(it)),
  );
}

function takeHeadings(it: Any): ExternHeadings {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternHeadingsData(boolTaken(it2), new ExternHeadingOptions(null, null))
      : new ExternHeadingsData(false, takeHeadingOptions(it2));
  return new ExternHeadings(data, tag);
}

function takeMarkdownOptions(it: Any): Pinned<ExternMarkdownOptions> {
  return new ExternMarkdownOptions(
    optional(item(it, 0), it => takeAutolinks(it)),
    optional(item(it, 1), it => takeHeadings(it)),
    /* tables */ optional<boolean>(item(it, 2), (it: Any): boolean => boolTaken(it)),
    /* strikethrough */ optional<boolean>(item(it, 3), (it: Any): boolean => boolTaken(it)),
    /* tasklists */ optional<boolean>(item(it, 4), (it: Any): boolean => boolTaken(it)),
    /* hardSoftBreaks */ optional<boolean>(item(it, 5), (it: Any): boolean => boolTaken(it)),
    /* wikiLinks */ optional<boolean>(item(it, 6), (it: Any): boolean => boolTaken(it)),
    /* underline */ optional<boolean>(item(it, 7), (it: Any): boolean => boolTaken(it)),
    /* latexMath */ optional<boolean>(item(it, 8), (it: Any): boolean => boolTaken(it)),
    /* collapseWhitespace */ optional<boolean>(item(it, 9), (it: Any): boolean => boolTaken(it)),
    /* permissiveAtxHeaders */ optional<boolean>(item(it, 10), (it: Any): boolean => boolTaken(it)),
    /* noIndentedCodeBlocks */ optional<boolean>(item(it, 11), (it: Any): boolean => boolTaken(it)),
    /* noHtmlBlocks */ optional<boolean>(item(it, 12), (it: Any): boolean => boolTaken(it)),
    /* noHtmlSpans */ optional<boolean>(item(it, 13), (it: Any): boolean => boolTaken(it)),
    /* tagFilter */ optional<boolean>(item(it, 14), (it: Any): boolean => boolTaken(it)),
  );
}

function takeAnsiTheme(it: Any): Pinned<ExternAnsiTheme> {
  return new ExternAnsiTheme(
    /* colors */ optional<boolean>(item(it, 0), (it: Any): boolean => boolTaken(it)),
    /* hyperlinks */ optional<boolean>(item(it, 1), (it: Any): boolean => boolTaken(it)),
    /* kittyGraphics */ optional<boolean>(item(it, 2), (it: Any): boolean => boolTaken(it)),
    /* light */ optional<boolean>(item(it, 3), (it: Any): boolean => boolTaken(it)),
    /* columns */ optional<number>(item(it, 4), (it: Any): number => f64Taken(it)),
  );
}

function takeRenderCallbacks(it: Any): Pinned<ExternRenderCallbacks> {
  return new ExternRenderCallbacks(
    /* heading */ JSValue.taken(item(it, 0)),
    /* paragraph */ JSValue.taken(item(it, 1)),
    /* blockquote */ JSValue.taken(item(it, 2)),
    /* code */ JSValue.taken(item(it, 3)),
    /* list */ JSValue.taken(item(it, 4)),
    JSValue.taken(item(it, 5)),
    /* hr */ JSValue.taken(item(it, 6)),
    /* table */ JSValue.taken(item(it, 7)),
    /* thead */ JSValue.taken(item(it, 8)),
    /* tbody */ JSValue.taken(item(it, 9)),
    /* tr */ JSValue.taken(item(it, 10)),
    /* th */ JSValue.taken(item(it, 11)),
    /* td */ JSValue.taken(item(it, 12)),
    /* html */ JSValue.taken(item(it, 13)),
    /* strong */ JSValue.taken(item(it, 14)),
    /* emphasis */ JSValue.taken(item(it, 15)),
    /* link */ JSValue.taken(item(it, 16)),
    /* image */ JSValue.taken(item(it, 17)),
    /* codespan */ JSValue.taken(item(it, 18)),
    /* strikethrough */ JSValue.taken(item(it, 19)),
    /* text */ JSValue.taken(item(it, 20)),
  );
}

function takeComponentOverrides(it: Any): Pinned<ExternComponentOverrides> {
  return new ExternComponentOverrides(
    /* h1 */ JSValue.taken(item(it, 0)),
    /* h2 */ JSValue.taken(item(it, 1)),
    /* h3 */ JSValue.taken(item(it, 2)),
    /* h4 */ JSValue.taken(item(it, 3)),
    /* h5 */ JSValue.taken(item(it, 4)),
    /* h6 */ JSValue.taken(item(it, 5)),
    /* p */ JSValue.taken(item(it, 6)),
    /* blockquote */ JSValue.taken(item(it, 7)),
    /* ul */ JSValue.taken(item(it, 8)),
    /* ol */ JSValue.taken(item(it, 9)),
    /* li */ JSValue.taken(item(it, 10)),
    /* pre */ JSValue.taken(item(it, 11)),
    /* hr */ JSValue.taken(item(it, 12)),
    /* html */ JSValue.taken(item(it, 13)),
    /* table */ JSValue.taken(item(it, 14)),
    /* thead */ JSValue.taken(item(it, 15)),
    /* tbody */ JSValue.taken(item(it, 16)),
    /* tr */ JSValue.taken(item(it, 17)),
    /* th */ JSValue.taken(item(it, 18)),
    /* td */ JSValue.taken(item(it, 19)),
    JSValue.taken(item(it, 20)),
    /* strong */ JSValue.taken(item(it, 21)),
    JSValue.taken(item(it, 22)),
    /* img */ JSValue.taken(item(it, 23)),
    /* code */ JSValue.taken(item(it, 24)),
    /* del */ JSValue.taken(item(it, 25)),
    /* math */ JSValue.taken(item(it, 26)),
    JSValue.taken(item(it, 27)),
    /* br */ JSValue.taken(item(it, 28)),
  );
}

function takeReactOptions(it: Any): Pinned<ExternReactOptions> {
  return new ExternReactOptions(
    /* reactVersion */ optional<number>(item(it, 0), (it: Any): number => f64Taken(it)),
    optional(item(it, 1), it => takeAutolinks(it)),
    optional(item(it, 2), it => takeHeadings(it)),
    /* tables */ optional<boolean>(item(it, 3), (it: Any): boolean => boolTaken(it)),
    /* strikethrough */ optional<boolean>(item(it, 4), (it: Any): boolean => boolTaken(it)),
    /* tasklists */ optional<boolean>(item(it, 5), (it: Any): boolean => boolTaken(it)),
    /* hardSoftBreaks */ optional<boolean>(item(it, 6), (it: Any): boolean => boolTaken(it)),
    /* wikiLinks */ optional<boolean>(item(it, 7), (it: Any): boolean => boolTaken(it)),
    /* underline */ optional<boolean>(item(it, 8), (it: Any): boolean => boolTaken(it)),
    /* latexMath */ optional<boolean>(item(it, 9), (it: Any): boolean => boolTaken(it)),
    /* collapseWhitespace */ optional<boolean>(item(it, 10), (it: Any): boolean => boolTaken(it)),
    /* permissiveAtxHeaders */ optional<boolean>(item(it, 11), (it: Any): boolean => boolTaken(it)),
    /* noIndentedCodeBlocks */ optional<boolean>(item(it, 12), (it: Any): boolean => boolTaken(it)),
    /* noHtmlBlocks */ optional<boolean>(item(it, 13), (it: Any): boolean => boolTaken(it)),
    /* noHtmlSpans */ optional<boolean>(item(it, 14), (it: Any): boolean => boolTaken(it)),
    /* tagFilter */ optional<boolean>(item(it, 15), (it: Any): boolean => boolTaken(it)),
  );
}

function takeTranspilerExternal(it: Any): ExternTranspilerExternal {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternTranspilerExternalData(taken(it2), new Vec<Pinned<WTFStringImplStruct> | null>())
      : new ExternTranspilerExternalData(
          null,
          vector_PtrWTFStringImplStructFn(it2, it => taken(it)),
        );
  return new ExternTranspilerExternal(data, tag);
}

function takeTranspilerMinifyOptions(it: Any): ExternTranspilerMinifyOptions {
  return new ExternTranspilerMinifyOptions(
    optional(item(it, 0), it => boolTaken(it)),
    optional(item(it, 1), it => boolTaken(it)),
    optional(item(it, 2), it => boolTaken(it)),
  );
}

function takeTranspilerMinify(it: Any): ExternTranspilerMinify {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternTranspilerMinifyData(boolTaken(it2), new ExternTranspilerMinifyOptions(null, null, null))
      : new ExternTranspilerMinifyData(false, takeTranspilerMinifyOptions(it2));
  return new ExternTranspilerMinify(data, tag);
}

function takeTranspilerSourcemap(it: Any): ExternTranspilerSourcemap {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0 ? new ExternTranspilerSourcemapData(boolTaken(it2), null) : new ExternTranspilerSourcemapData(false, externBytesTaken(it2));
  return new ExternTranspilerSourcemap(data, tag);
}

function takeTranspilerExports(it: Any): ExternTranspilerExports {
  "use inline";
  return new ExternTranspilerExports(JSValue.taken(item(it, 0)), JSValue.taken(item(it, 1)));
}

function takeTranspilerOptions(it: Any): Pinned<ExternTranspilerOptions> {
  return new ExternTranspilerOptions(
    /* define */ JSValue.taken(item(it, 0)),
    optional(item(it, 1), it => takeTranspilerExternal(it)),
    /* loader */ JSValue.taken(item(it, 2)),
    /* target */ externBytesTaken(item(it, 3)),
    /* tsconfig */ JSValue.taken(item(it, 4)),
    /* macro */ JSValue.taken(item(it, 5)),
    /* autoImportJsx */ optional<boolean>(item(it, 6), (it: Any): boolean => boolTaken(it)),
    /* allowBunRuntime */ optional<boolean>(item(it, 7), (it: Any): boolean => boolTaken(it)),
    /* inlining */ optional<boolean>(item(it, 8), (it: Any): boolean => boolTaken(it)),
    /* minifyWhitespace */ optional<boolean>(item(it, 9), (it: Any): boolean => boolTaken(it)),
    /* deadCodeElimination */ optional<boolean>(item(it, 10), (it: Any): boolean => boolTaken(it)),
    /* replMode */ optional<boolean>(item(it, 11), (it: Any): boolean => boolTaken(it)),
    optional(item(it, 12), it => takeTranspilerMinify(it)),
    optional(item(it, 13), it => takeTranspilerSourcemap(it)),
    /* packages */ externBytesTaken(item(it, 14)),
    /* treeShaking */ optional<boolean>(item(it, 15), (it: Any): boolean => boolTaken(it)),
    /* trimUnusedImports */ optional<boolean>(item(it, 16), (it: Any): boolean => boolTaken(it)),
    optional(item(it, 17), it => takeTranspilerExports(it)),
    /* logLevel */ externBytesTaken(item(it, 18)),
  );
}

export function Bun__Bindgen__FileSystemRouter__create(given: true | null, structure: unknown): unknown {
  return wrapper(28, 4, 0, structure);
}

export function Bun__Bindgen__FileSystemRouter__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 28) return true;
  return false;
}

function takeFileSystemRouterOptions(it: Any): Pinned<ExternFileSystemRouterOptions> {
  return new ExternFileSystemRouterOptions(
    /* style */ externBytesTaken(item(it, 0)),
    /* dir */ externBytesTaken(item(it, 1)),
    /* fileExtensions */ optional<Pinned<Vec<Pinned<WTFStringImplStruct> | null>>>(item(it, 2), it =>
      vector_PtrWTFStringImplStructFn(it, it => taken(it)),
    ),
    /* assetPrefix */ externBytesTaken(item(it, 3)),
    /* origin */ externBytesTaken(item(it, 4)),
  );
}

function takeRoutable(it: Any): ExternRoutable {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternRoutableData(taken(it2), null)
      : tag === 1
        ? new ExternRoutableData(null, addressOf(it2))
        : new ExternRoutableData(null, addressOf(it2));
  return new ExternRoutable(data, tag);
}

export function Bun__Bindgen__FrameworkFileSystemRouter__create(given: true | null, structure: unknown): unknown {
  return wrapper(29, 0, 0, structure);
}

function optional<T>(it: Any, take: (a: Any) => T): T | null {
  "use inline";
  return !isEmpty(it) ? take(it) : null;
}

function optional_ExternCssParserOptionsFn(
  it: Any,
  take: (a: Any) => Pinned<Vec<CssParserFlag>> | null,
): Pinned<Vec<CssParserFlag>> | null | undefined {
  "use inline";
  return !isEmpty(it) ? take(it) : undefined;
}

function vector<T>(it: Any, take: (a: Any) => T): Vec<T> {
  "use inline";
  const all = itemsOf(it);
  const vec = pinned(new Vec<T>());
  vec.reserve(all.length);
  for (const item of all) vec.push(take(item));
  return vec.moved();
}

function vector_PtrWTFStringImplStructFn(
  it: Any,
  take: (a: Any) => Pinned<WTFStringImplStruct> | null,
): Vec<Pinned<WTFStringImplStruct> | null> {
  const all = itemsOf(it);
  const vec = pinned(new Vec<Pinned<WTFStringImplStruct> | null>());
  vec.reserve(all.length);
  for (const item of all) vec.push(take(item));
  return vec.moved();
}

function rest(it: Any): Lasting<JSValue[]> {
  const count = countOnStack(it);
  switch (count) {
    case 0:
      return [];
    case 1: {
      const parts = boxed<[JSValue]>([jsValueOf(itemOnStack(it, 0))]).value;
      return [parts[0]];
    }
    case 2: {
      const parts = boxed<[JSValue, JSValue]>([jsValueOf(itemOnStack(it, 0)), jsValueOf(itemOnStack(it, 1))]).value;
      return [parts[0], parts[1]];
    }
  }
  if (count < 0) {
    const all = itemsOf(it);
    const vec = pinned(new Vec<JSValue>());
    vec.reserve(all.length);
    for (const item of all) vec.push(jsValueOf(item));
    return vec.all();
  }
  const all = vecOf(filled(usizeOfInt(count), JSVALUE_UNDEFINED)).all();
  const end = all.length;
  for (let at = 0; at < end; at++) {
    const next = jsValueOf(itemOnStack(it, at));
    all[at] = next;
  }
  return all;
}

export function Bun__Bindgen__MatchedRoute__create(given: true | null, structure: unknown): unknown {
  return wrapper(30, 7, 0, structure);
}

function converted(name: string, value: JSValue): Any {
  "use inline";
  return callInternal("converted", [latin1(bytesOf(name)), jsValueAny(value)]);
}

export function Bun__Bindgen__MatchedRoute__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 30) return true;
  return false;
}

function told(key: string): JSValue {
  "use inline";
  return jsValueOf(latin1(bytesOf(key)));
}

export function Bun__Bindgen__ZipEncoder__create(given: true | null, structure: unknown): unknown {
  return wrapper(61, 0, 0, structure);
}

function wrapper(class_: u32, slots: usize, kind: u8, structure: unknown): unknown {
  "use inline";
  const prototype = structure === null ? prototypeAt(class_) : valueAt(structure);
  return addressOf(newWrapper(prototype, class_, slots, kind));
}

function wrapping2<T>(cell: unknown, wrapped: Pinned<RefPtr<T>>): unknown {
  "use inline";
  setHeld(valueAt(cell), wrapped.intoRaw_2());
  return cell;
}

function wrapping<T, TClass extends { rcDeref(this_: T | null): void }>(
  cell: unknown,
  wrapped: Pinned<RefPtr<T>>,
  classOfT: TClass,
): unknown {
  let wrappedLives = true;
  try {
    const cellValueAt = valueAt(cell);
    wrappedLives = false;
    setHeld(cellValueAt, wrapped.intoRaw(classOfT));
    return cell;
  } finally {
    if (wrappedLives) wrapped.drop(classOfT);
  }
}

export function externBytesTaken(it: Any): Bytes | null {
  return bytesOrTextOf(it);
}

export function Bun__Bindgen__ZipEncoder__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 61) return true;
  return false;
}

function externVariadicArgumentsTaken(it: Any): Lasting<JSValue[]> {
  return rest(it);
}

export function Bun__Bindgen__ZipIndex__create(given: true | null, structure: unknown): unknown {
  return wrapper(62, 0, 0, structure);
}

/** For what keeps nothing of the units */
function withText(it: Any, run: (text: Pinned<WTFStringImplStruct> | null) => Any): Any {
  "use inline";
  const text: string | null = isEmpty(it) ? null : stringified(it), loan = Loan.of(text ?? "");
  const result = run(text === null ? null : made(text, loan.bytes, loan.units).leakWtfImpl());
  loan.end();
  return result;
}

/** For what does not ask for the units */
function asText(it: Any): Pinned<WTFStringImplStruct> | null {
  return isEmpty(it) ? null : made(stringified(it), OF_TEXT_TABLE, null).leakWtfImpl();
}

function taken(it: Any): Pinned<WTFStringImplStruct> | null {
  if (isEmpty(it)) return null;
  const text = stringTaken(it);
  return (text.isEmpty() ? made(null, OF_TEXT_TABLE, null) : text).leakWtfImpl();
}

export function Bun__Bindgen__ZipIndex__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 62) return true;
  return false;
}

export function Bun__Bindgen__ZipMember__create(given: true | null, structure: unknown): unknown {
  return wrapper(63, 1, 0, structure);
}

export function Bun__Bindgen__ZipMember__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 63) return true;
  return false;
}

export function Bun__Bindgen__ZipReader__create(given: true | null, structure: unknown): unknown {
  return wrapper(64, 0, 0, structure);
}

export function Bun__Bindgen__ZipReader__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 64) return true;
  return false;
}

export function Bun__Bindgen__ZipWriter__create(given: true | null, structure: unknown): unknown {
  return wrapper(65, 0, 0, structure);
}

export function Bun__Bindgen__ZipWriter__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 65) return true;
  return false;
}

export function Bun__Bindgen__HTMLBundle__create(wrapped: Pinned<RefPtr<HTMLBundle>>): JSValue {
  return JSValue.fromCell(wrapping2(wrapper(72, 1, 0, null), wrapped));
}

export function Bun__Bindgen__HTMLBundle__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 72) return held(jsValueAny(value));
  return null;
}

function takeTLSOptionsSingleFile(it: Any): ExternTLSOptionsSingleFile {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternTLSOptionsSingleFileData(taken(it2), null)
      : tag === 1
        ? new ExternTLSOptionsSingleFileData(null, addressOf(it2))
        : new ExternTLSOptionsSingleFileData(null, blobAt(it2));
  return new ExternTLSOptionsSingleFile(data, tag);
}

function takeTLSOptionsFile(it: Any): ExternTLSOptionsFile {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  let data: ExternTLSOptionsFileData;
  switch (tag) {
    case 0:
      u8Taken(it2);
      data = new ExternTLSOptionsFileData(null, null, new Vec<ExternTLSOptionsSingleFile>());
      break;
    case 1:
      data = new ExternTLSOptionsFileData(taken(it2), null, new Vec<ExternTLSOptionsSingleFile>());
      break;
    case 2:
      data = new ExternTLSOptionsFileData(null, addressOf(it2), new Vec<ExternTLSOptionsSingleFile>());
      break;
    case 3:
      data = new ExternTLSOptionsFileData(null, blobAt(it2), new Vec<ExternTLSOptionsSingleFile>());
      break;
    default:
      data = new ExternTLSOptionsFileData(
        null,
        null,
        vector(it2, it => takeTLSOptionsSingleFile(it)),
      );
  }
  return new ExternTLSOptionsFile(data, tag);
}

function takeTLSVersion(it: Any): ExternTLSVersion {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  let data: ExternTLSVersionData;
  if (tag === 0) {
    u8Taken(it2);
    data = new ExternTLSVersionData(null, 0);
  } else if (tag === 1) {
    data = new ExternTLSVersionData(taken(it2), 0);
  } else {
    data = new ExternTLSVersionData(null, i32Taken(it2));
  }
  return new ExternTLSVersion(data, tag);
}

function takeALPNProtocols(it: Any): ExternALPNProtocols {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  let data: ExternALPNProtocolsData;
  if (tag === 0) {
    u8Taken(it2);
    data = new ExternALPNProtocolsData(null, null);
  } else if (tag === 1) {
    data = new ExternALPNProtocolsData(taken(it2), null);
  } else {
    data = new ExternALPNProtocolsData(null, addressOf(it2));
  }
  return new ExternALPNProtocols(data, tag);
}

function takeTLSOptions(it: Any): ExternTLSOptions {
  "use inline";
  return new ExternTLSOptions(
    /* passphrase */ taken(item(it, 0)),
    /* dhParamsFile */ taken(item(it, 1)),
    /* serverName */ taken(item(it, 2)),
    /* lowMemoryMode */ boolTaken(item(it, 3)),
    /* rejectUnauthorized */ optional<boolean>(item(it, 4), (it: Any): boolean => boolTaken(it)),
    /* requestCert */ boolTaken(item(it, 5)),
    /* ca */ takeTLSOptionsFile(item(it, 6)),
    /* cert */ takeTLSOptionsFile(item(it, 7)),
    /* key */ takeTLSOptionsFile(item(it, 8)),
    /* secureOptions */ u32Taken(item(it, 9)),
    /* sslMinVersion */ takeTLSVersion(item(it, 10)),
    /* sslMaxVersion */ takeTLSVersion(item(it, 11)),
    /* keyFile */ taken(item(it, 12)),
    /* certFile */ taken(item(it, 13)),
    /* caFile */ taken(item(it, 14)),
    takeALPNProtocols(item(it, 15)),
    /* ciphers */ taken(item(it, 16)),
    /* clientRenegotiationLimit */ u32Taken(item(it, 17)),
    /* clientRenegotiationWindow */ u32Taken(item(it, 18)),
    /* crl */ takeTLSOptionsFile(item(it, 19)),
    /* allowPartialTrustChain */ boolTaken(item(it, 20)),
    /* sessionTimeout */ i32Taken(item(it, 21)),
    /* sigalgs */ taken(item(it, 22)),
    /* ecdhCurve */ taken(item(it, 23)),
  );
}

export function Bun__Bindgen__TLSOptions__fromJS(value: JSValue, result: Pinned<ExternTLSOptions> | null): boolean {
  const it = converted("TLSOptions", value);
  if (!!isEmpty(it)) return false;
  result!.become(takeTLSOptions(it));
  return true;
}

function takeDescriptionOrCallback(it: Any): ExternDescriptionOrCallback {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  let data: ExternDescriptionOrCallbackData;
  switch (tag) {
    case 0:
      u8Taken(it2);
      data = new ExternDescriptionOrCallbackData(new JSValue(EMPTY), null, 0);
      break;
    case 1:
      data = new ExternDescriptionOrCallbackData(JSValue.taken(it2), null, 0);
      break;
    case 2:
      data = new ExternDescriptionOrCallbackData(new JSValue(EMPTY), taken(it2), 0);
      break;
    case 3:
      data = new ExternDescriptionOrCallbackData(new JSValue(EMPTY), null, f64Taken(it2));
      break;
    default:
      data = new ExternDescriptionOrCallbackData(JSValue.taken(it2), null, 0);
  }
  return new ExternDescriptionOrCallback(data, tag);
}

function takeRetryOptions(it: Any): number | null {
  "use inline";
  return optional<number>(item(it, 0), it => f64Taken(it));
}

function takeRetry(it: Any): ExternRetry {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data = tag === 0 ? new ExternRetryData(f64Taken(it2), null) : new ExternRetryData(0, takeRetryOptions(it2));
  return new ExternRetry(data, tag);
}

function takeBunTestOptions(it: Any): Pinned<ExternBunTestOptions> {
  return new ExternBunTestOptions(
    /* timeout */ optional<number>(item(it, 0), (it: Any): number => f64Taken(it)),
    optional(item(it, 1), it => takeRetry(it)),
    /* repeats */ optional<number>(item(it, 2), (it: Any): number => f64Taken(it)),
    /* only */ optional<boolean>(item(it, 3), (it: Any): boolean => boolTaken(it)),
    /* skip */ optional<boolean>(item(it, 4), (it: Any): boolean => boolTaken(it)),
    /* todo */ optional<boolean>(item(it, 5), (it: Any): boolean => boolTaken(it)),
    /* fails */ optional<boolean>(item(it, 6), (it: Any): boolean => boolTaken(it)),
    /* shuffle */ optional<boolean>(item(it, 7), (it: Any): boolean => boolTaken(it)),
    /* concurrent */ optional<boolean>(item(it, 8), (it: Any): boolean => boolTaken(it)),
    /* sequential */ optional<boolean>(item(it, 9), (it: Any): boolean => boolTaken(it)),
  );
}

const NO_TEST_OPTIONS = pinned(
  new ExternBunTestOptions(
    /* timeout */ null,
    /* retry */ null,
    /* repeats */ null,
    /* only */ null,
    /* skip */ null,
    /* todo */ null,
    /* fails */ null,
    /* shuffle */ null,
    /* concurrent */ null,
    /* sequential */ null,
  ),
);
function take_CallbackOrOptions(it: Any): ExternCallbackOrOptions {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  let data: ExternCallbackOrOptionsData;
  switch (tag) {
    case 0:
      u8Taken(it2);
      data = new ExternCallbackOrOptionsData(new JSValue(EMPTY), 0, NO_TEST_OPTIONS);
      break;
    case 1:
      data = new ExternCallbackOrOptionsData(JSValue.taken(it2), 0, NO_TEST_OPTIONS);
      break;
    case 2:
      data = new ExternCallbackOrOptionsData(new JSValue(EMPTY), f64Taken(it2), NO_TEST_OPTIONS);
      break;
    case 3:
      data = new ExternCallbackOrOptionsData(new JSValue(EMPTY), 0, takeBunTestOptions(it2));
      break;
    default:
      data = new ExternCallbackOrOptionsData(JSValue.taken(it2), 0, NO_TEST_OPTIONS);
  }
  return new ExternCallbackOrOptions(data, tag);
}

export function Bun__Bindgen__Expect__create(given: true | null, structure: unknown): unknown {
  return wrapper(86, 2, 0, structure);
}

export function Bun__Bindgen__Expect__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 86) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__Expect__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 86) return true;
  return false;
}

export function Bun__Bindgen__ExpectAny__create(given: true | null, structure: unknown): unknown {
  return wrapper(87, 1, 1, structure);
}

export function Bun__Bindgen__ExpectAny__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 87) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectAny__fromJSDirect(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 87) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectAny__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 87) return true;
  return false;
}

export function Bun__Bindgen__ExpectAnything__create(given: true | null, structure: unknown): unknown {
  return wrapper(88, 0, 1, structure);
}

export function Bun__Bindgen__ExpectAnything__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 88) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectAnything__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 88) return true;
  return false;
}

export function Bun__Bindgen__ExpectArrayContaining__create(given: true | null, structure: unknown): unknown {
  return wrapper(89, 1, 1, structure);
}

export function Bun__Bindgen__ExpectArrayContaining__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 89) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectArrayContaining__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 89) return true;
  return false;
}

export function Bun__Bindgen__ExpectCloseTo__create(given: true | null, structure: unknown): unknown {
  return wrapper(90, 2, 1, structure);
}

export function Bun__Bindgen__ExpectCloseTo__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 90) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectCloseTo__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 90) return true;
  return false;
}

export function Bun__Bindgen__ExpectCustomAsymmetricMatcher__create(given: true | null, structure: unknown): unknown {
  return wrapper(91, 2, 1, structure);
}

export function Bun__Bindgen__ExpectCustomAsymmetricMatcher__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 91) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectMatcherContext__create(given: true | null, structure: unknown): unknown {
  return wrapper(92, 0, 0, structure);
}

export function Bun__Bindgen__ExpectMatcherUtils__create(given: true | null, structure: unknown): unknown {
  return wrapper(93, 5, 0, structure);
}

export function Bun__Bindgen__ExpectMatcherUtils__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 93) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectMatcherUtils__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 93) return true;
  return false;
}

export function Bun__Bindgen__ExpectObjectContaining__create(given: true | null, structure: unknown): unknown {
  return wrapper(94, 1, 1, structure);
}

export function Bun__Bindgen__ExpectObjectContaining__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 94) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectObjectContaining__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 94) return true;
  return false;
}

export function Bun__Bindgen__ExpectStatic__create(given: true | null, structure: unknown): unknown {
  return wrapper(95, 0, 0, structure);
}

export function Bun__Bindgen__ExpectStatic__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 95) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectStatic__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 95) return true;
  return false;
}

export function Bun__Bindgen__ExpectStringContaining__create(given: true | null, structure: unknown): unknown {
  return wrapper(96, 1, 1, structure);
}

export function Bun__Bindgen__ExpectStringContaining__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 96) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectStringContaining__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 96) return true;
  return false;
}

export function Bun__Bindgen__ExpectStringMatching__create(given: true | null, structure: unknown): unknown {
  return wrapper(97, 2, 1, structure);
}

export function Bun__Bindgen__ExpectStringMatching__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 97) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ExpectStringMatching__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 97) return true;
  return false;
}

export function Bun__Bindgen__ExpectTypeOf__create(given: true | null, structure: unknown): unknown {
  return wrapper(98, 0, 0, structure);
}

export function Bun__Bindgen__ExpectTypeOf__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 98) return true;
  return false;
}

export function Bun__Bindgen__ExpectDeferred__create(given: true | null, structure: unknown): unknown {
  return wrapper(99, 6, 0, structure);
}

export function Bun__Bindgen__ExpectDeferred__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 99) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__DoneCallback__create(given: true | null, structure: unknown): unknown {
  return wrapper(100, 0, 0, structure);
}

export function Bun__Bindgen__DoneCallback__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 100) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ScopeFunctions__create(given: true | null, structure: unknown): unknown {
  return wrapper(101, 19, 0, structure);
}

export function Bun__Bindgen__ScopeFunctions__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 101) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ActiveFixture__create(given: true | null, structure: unknown): unknown {
  return wrapper(102, 7, 0, structure);
}

export function Bun__Bindgen__ActiveFixture__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 102) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__AroundHook__create(given: true | null, structure: unknown): unknown {
  return wrapper(103, 5, 0, structure);
}

export function Bun__Bindgen__AroundHook__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 103) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__TestContext__create(given: true | null, structure: unknown): unknown {
  return wrapper(104, 12, 2, structure);
}

export function Bun__Bindgen__TestContext__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 104) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__TestFixtures__create(given: true | null, structure: unknown): unknown {
  return wrapper(105, 2, 0, structure);
}

export function Bun__Bindgen__TestFixtures__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 105) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__ViWait__create(given: true | null, structure: unknown): unknown {
  return wrapper(106, 4, 0, structure);
}

export function Bun__Bindgen__ViWait__fromJS(value: JSValue): unknown {
  "use inline";
  if (classOf(jsValueAny(value)) === 106) return held(jsValueAny(value));
  return null;
}

export function Bun__Bindgen__URLPattern__create(given: true | null, structure: unknown): unknown {
  return wrapper(122, 16, 0, structure);
}

function takeURLPatternInit(it: Any): Pinned<ExternURLPatternInit> {
  return new ExternURLPatternInit(
    /* baseUrl */ taken(item(it, 0)),
    /* hash */ taken(item(it, 1)),
    /* hostname */ taken(item(it, 2)),
    /* password */ taken(item(it, 3)),
    /* pathname */ taken(item(it, 4)),
    /* port */ taken(item(it, 5)),
    /* protocol */ taken(item(it, 6)),
    /* search */ taken(item(it, 7)),
    /* username */ taken(item(it, 8)),
  );
}

function takeURLPatternInput(it: Any): ExternURLPatternInput {
  const tag = u8Taken(item(it, 0));
  const it2 = item(it, 1);
  const data =
    tag === 0
      ? new ExternURLPatternInputData(takeURLPatternInit(it2), null)
      : new ExternURLPatternInputData(
          new ExternURLPatternInit(
            /* baseUrl */ null,
            /* hash */ null,
            /* hostname */ null,
            /* password */ null,
            /* pathname */ null,
            /* port */ null,
            /* protocol */ null,
            /* search */ null,
            /* username */ null,
          ),
          taken(it2),
        );
  return new ExternURLPatternInput(data, tag);
}

function takeURLPatternOptions(it: Any): boolean {
  return boolTaken(item(it, 0));
}

export function Bun__Bindgen__MySQLConnection__create(wrapped: Pinned<RefPtr<JSMySQLConnection>>): JSValue {
  let wrappedLives = true;
  try {
    const cell = wrapper(126, 5, 0, null);
    wrappedLives = false;
    return JSValue.fromCell(wrapping(cell, wrapped, JSMySQLConnection));
  } finally {
    if (wrappedLives) wrapped.drop(JSMySQLConnection);
  }
}

export function Bun__Bindgen__MySQLConnection__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 126) return true;
  return false;
}

export function Bun__Bindgen__MySQLQuery__create(wrapped: Pinned<RefPtr<JSMySQLQuery>>): JSValue {
  let wrappedLives = true;
  try {
    const cell = wrapper(127, 3, 0, null);
    wrappedLives = false;
    return JSValue.fromCell(wrapping(cell, wrapped, JSMySQLQuery));
  } finally {
    if (wrappedLives) wrapped.drop(JSMySQLQuery);
  }
}

export function Bun__Bindgen__MySQLQuery__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 127) return true;
  return false;
}

export function Bun__Bindgen__PostgresSQLConnection__create(wrapped: Pinned<RefPtr<PostgresSQLConnection>>): JSValue {
  let wrappedLives = true;
  try {
    const cell = wrapper(128, 6, 0, null);
    wrappedLives = false;
    return JSValue.fromCell(wrapping(cell, wrapped, OfPostgresSQLConnection));
  } finally {
    if (wrappedLives) wrapped.drop(OfPostgresSQLConnection);
  }
}

export function Bun__Bindgen__PostgresSQLConnection__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 128) return true;
  return false;
}

export function Bun__Bindgen__PostgresSQLQuery__create(wrapped: Pinned<RefPtr<PostgresSQLQuery>>): JSValue {
  let wrappedLives = true;
  try {
    const cell = wrapper(129, 4, 0, null);
    wrappedLives = false;
    return JSValue.fromCell(wrapping(cell, wrapped, PostgresSQLQuery));
  } finally {
    if (wrappedLives) wrapped.drop(PostgresSQLQuery);
  }
}

export function Bun__Bindgen__PostgresSQLQuery__isInstance(value: JSValue): boolean {
  "use inline";
  if (classOf(jsValueAny(value)) === 129) return true;
  return false;
}

export function Bun__Macro__onSettled(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  const frame2 = frame!.value;
  return Bun__Bindgen__Macros__onSettled(global, frame2.argument(0), held(jsValueAny(frame2.argument(1))));
}

export function Bun__JSBundler__onRejectSetup(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  const frame2 = frame!.value;
  return Bun__Bindgen__JSBundler__onRejectSetup(
    global,
    frame2.argument(0),
    new ExternWithValue<unknown>(Bun__NativePromiseContext__take(frame2.argument(1)), frame2.argument(1)),
  );
}

export function Bun__JSBundler__onResolveSetup(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  const frame2 = frame!.value;
  return Bun__Bindgen__JSBundler__onResolveSetup(
    global,
    frame2.argument(0),
    new ExternWithValue<unknown>(Bun__NativePromiseContext__take(frame2.argument(1)), frame2.argument(1)),
  );
}

export function Bun__onRejectPreload(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  const frame2 = frame!.value;
  return Bun__Bindgen__JscHooks__onRejectPreload(global, frame2.argument(0), frame2.argument(1));
}

export function Bun__onResolvePreload(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  const frame2 = frame!.value;
  return Bun__Bindgen__JscHooks__onResolvePreload(global, frame2.argument(0), frame2.argument(1));
}

export function BunServe__onRejectPlugins(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("server_body.onRejectPlugins");
  const frame2 = frame.value;
  return Bun__Bindgen__ServerBody__onRejectPlugins(global, frame2.argument(0), held(jsValueAny(frame2.argument(1))));
}

export function BunServe__onResolvePlugins(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("server_body.onResolvePlugins");
  const frame2 = frame.value;
  return Bun__Bindgen__ServerBody__onResolvePlugins(global, frame2.argument(0), held(jsValueAny(frame2.argument(1))));
}

export function Bun__TestScope__Describe2__bunTestCatch(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("BunTest.bunTestCatch");
  const frame2 = frame.value;
  return Bun__Bindgen__BunTest__bunTestCatch(global, frame2.argument(0), held(jsValueAny(frame2.argument(1))));
}

export function Bun__BunTest__bunTestDoneCallback(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("BunTest.bunTestDoneCallback");
  unreachable();
}

export function Bun__TestScope__Describe2__bunTestThen(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("BunTest.bunTestThen");
  const frame2 = frame.value;
  return Bun__Bindgen__BunTest__bunTestThen(global, frame2.argument(0), held(jsValueAny(frame2.argument(1))));
}

export function Bun__BunTest__hook(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("BunTest.hook");
  unreachable();
}

export function Bun__ScopeFunctions__callAsFunction(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("ScopeFunctions.callAsFunction");
  unreachable();
}

export function Bun__Expect__applyCustomMatcher(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("expect.applyCustomMatcher");
  unreachable();
}

export function Bun__ExpectMatcherUtils__diff(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect.diff");
  const frame2 = frame.value;
  return Bun__Bindgen__Expect__diff(global, frame2.argument(0), frame2.argument(1));
}

export function Bun__ExpectMatcherUtils__expectedColor(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("expect.expectedColor");
  unreachable();
}

export function Bun__ExpectMatcherContext__equals(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("expect.matcherContextEquals");
  unreachable();
}

export function Bun__ExpectMatcherUtils__matcherHint(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("expect.matcherHint");
  unreachable();
}

export function Bun__ExpectMatcherUtils__printExpected(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect.printExpected");
  const frame2 = frame.value;
  return Bun__Bindgen__Expect__printExpected(global, frame2.argument(0));
}

export function Bun__ExpectMatcherUtils__printReceived(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect.printReceived");
  const frame2 = frame.value;
  return Bun__Bindgen__Expect__printReceived(global, frame2.argument(0));
}

export function Bun__ExpectMatcherUtils__printWithType(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect.printWithType");
  const frame2 = frame.value;
  return Bun__Bindgen__Expect__printWithType(global, frame2.argument(0), frame2.argument(1), frame2.argument(2));
}

export function Bun__ExpectMatcherUtils__receivedColor(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("expect.receivedColor");
  unreachable();
}

export function Bun__ExpectMatcherUtils__stringify(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect.stringify");
  const frame2 = frame.value;
  return Bun__Bindgen__Expect__stringify(global, frame2.argument(0));
}

export function Bun__Expect__toSatisfyAsCustomMatcher(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect.toSatisfyAsCustomMatcher");
  const frame2 = frame.value;
  return Bun__Bindgen__Expect__toSatisfyAsCustomMatcher(global, frame2.argument(0), frame2.argument(1));
}

export function Bun__ExpectDeferred__checkPolled(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect_deferred.checkPolled");
  const frame2 = frame.value;
  return Bun__Bindgen__ExpectDeferred__checkPolled(global, frame2.argument(0), frame2.argument(1), frame2.argument(2));
}

export function Bun__ExpectDeferred__onSettled(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect_deferred.onSettled");
  const frame2 = frame.value;
  return Bun__Bindgen__ExpectDeferred__onSettled(global, frame2.argument(0), frame2.argument(1));
}

export function Bun__ExpectDeferred__pollOnce(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("expect_deferred.pollOnce");
  const frame2 = frame.value;
  return Bun__Bindgen__ExpectDeferred__pollOnce(global, frame2.argument(0), frame2.argument(1));
}

export function Bun__Jest__returnUndefined(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("jest.returnUndefined");
  return Bun__Bindgen__Jest__returnUndefined(global);
}

export function Bun__Jest__setDefaultTimeout(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("jest.setDefaultTimeout");
  unreachable();
}

export function Bun__JestPrettyFormat__indent(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("pretty_format.indent");
  const frame2 = frame.value;
  return Bun__Bindgen__PrettyFormat__indent(global, frame2.argument(0), frame2.argument(1));
}

export function Bun__JestPrettyFormat__printChild(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("pretty_format.printChild");
  const frame2 = frame.value;
  return Bun__Bindgen__PrettyFormat__printChild(global, frame2.argument(0), frame2.argument(1), frame2.argument(2), frame2.argument(3));
}

export function Bun__JestPrettyFormat__printer(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("pretty_format.printer");
  unreachable();
}

export function Bun__AroundHook__adoptAsyncContext(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("test_context.adoptAsyncContext");
  const frame2 = frame.value;
  return Bun__Bindgen__TestContext__adoptAsyncContext(global, frame2.argument(0));
}

export function Bun__TestContext__annotate(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.annotate");
  unreachable();
}

export function Bun__AroundHook__onFulfilled(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.aroundOnFulfilled");
  unreachable();
}

export function Bun__AroundHook__onRejected(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.aroundOnRejected");
  unreachable();
}

export function Bun__AroundHook__run(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.aroundRun");
  unreachable();
}

export function Bun__AroundHook__setUp(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("test_context.aroundSetUp");
  const frame2 = frame.value;
  return Bun__Bindgen__TestContext__aroundSetUp(global, frame2.argument(0), frame2.argument(1), frame2.argument(2), frame2.argument(3));
}

export function Bun__AroundHook__tearDown(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.aroundTearDown");
  unreachable();
}

export function Bun__TestContext__assertions(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.assertions");
  unreachable();
}

export function Bun__TestContext__deferHook(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.deferHook");
  unreachable();
}

export function Bun__TestContext__expect(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.expect");
  unreachable();
}

export function Bun__ActiveFixture__onCleanup(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.fixtureOnCleanup");
  unreachable();
}

export function Bun__ActiveFixture__onFulfilled(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.fixtureOnFulfilled");
  unreachable();
}

export function Bun__ActiveFixture__onRejected(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.fixtureOnRejected");
  unreachable();
}

export function Bun__ActiveFixture__setUp(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.fixtureSetUp");
  unreachable();
}

export function Bun__ActiveFixture__tearDown(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.fixtureTearDown");
  unreachable();
}

export function Bun__TestContext__getCurrentTest(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.getCurrentTest");
  return Bun__Bindgen__TestContext__getCurrentTest(global);
}

export function Bun__TestContext__getState(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.getState");
  unreachable();
}

export function Bun__TestContext__hasAssertions(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.hasAssertions");
  unreachable();
}

export function Bun__TestContext__poll(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.poll");
  unreachable();
}

export function Bun__TestContext__rejectWithThis(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.rejectWithThis");
  unreachable();
}

export function Bun__TestContext__setState(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.setState");
  unreachable();
}

export function Bun__TestContext__skip(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.skip");
  unreachable();
}

export function Bun__TestContext__soft(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.soft");
  unreachable();
}

export function Bun__ActiveFixture__useFixture(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("test_context.useFixture");
  unreachable();
}

export function Bun__ViUtils__resetConfig(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("vi_utils.resetConfig");
  return Bun__Bindgen__ViUtils__resetConfig(global);
}

export function Bun__ViUtils__setConfig(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("vi_utils.setConfig");
  const frame2 = frame.value;
  return Bun__Bindgen__ViUtils__setConfig(global, frame2.argument(0));
}

export function Bun__ViWait__onFulfilled(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("vi_wait.onFulfilled");
  unreachable();
}

export function Bun__ViWait__onRejected(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  "use inline";
  if (frame === null) return told("vi_wait.onRejected");
  unreachable();
}

export function Bun__ViWait__waitFor(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("vi_wait.waitFor");
  const frame2 = frame.value;
  return Bun__Bindgen__ViWait__waitFor(global, frame2.argument(0), frame2.argument(1));
}

export function Bun__ViWait__waitUntil(global: true | null, frame: Gc<Ref<CallFrame>> | null): JSValue {
  if (frame === null) return told("vi_wait.waitUntil");
  const frame2 = frame.value;
  return Bun__Bindgen__ViWait__waitUntil(global, frame2.argument(0), frame2.argument(1));
}

function call0(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(
        Bun__Bindgen__ColorJs__color(global, new Ref<ExternColorInput>(takeColorInput(given[0])), u32Taken(given[1]) as OutputColorFormat),
      );
    case 1: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const minify = boolTaken(given[2]);
      const ref: Gc<Ref<Pinned<ExternBrowserTargets> | null>> = new Ref<Pinned<ExternBrowserTargets> | null>(
        optional(given[3], it => takeBrowserTargets(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__attrTest(global, source, expected, minify, ref));
    }
    case 2: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const ref: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> = new Ref<Pinned<Vec<CssParserFlag>> | null | undefined>(
        optional_ExternCssParserOptionsFn(given[2], it => takeCssParserOptions(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__minifyErrorTestWithOptions(global, source, expected, ref));
    }
    case 3: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const ref: Gc<Ref<Pinned<ExternBrowserTargets> | null>> = new Ref<Pinned<ExternBrowserTargets> | null>(
        optional(given[2], it => takeBrowserTargets(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__minifyTest(global, source, expected, ref));
    }
    case 4: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const ref: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> = new Ref<Pinned<Vec<CssParserFlag>> | null | undefined>(
        optional_ExternCssParserOptionsFn(given[2], it => takeCssParserOptions(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__minifyTestWithOptions(global, source, expected, ref));
    }
    case 5: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const ref: Gc<Ref<Pinned<ExternBrowserTargets> | null>> = new Ref<Pinned<ExternBrowserTargets> | null>(
        optional(given[2], (it: Any): Pinned<ExternBrowserTargets> => takeBrowserTargets(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__prefixTest(global, source, expected, ref));
    }
    case 6: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const ref: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> = new Ref<Pinned<Vec<CssParserFlag>> | null | undefined>(
        optional_ExternCssParserOptionsFn(given[2], (it: Any): Pinned<Vec<CssParserFlag>> | null => takeCssParserOptions(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__prefixTestWithOptions(global, source, expected, ref));
    }
    case 7: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const ref: Gc<Ref<Pinned<ExternBrowserTargets> | null>> = new Ref<Pinned<ExternBrowserTargets> | null>(
        optional(given[2], (it: Any): Pinned<ExternBrowserTargets> => takeBrowserTargets(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__test(global, source, expected, ref));
    }
    case 8: {
      const source = externBytesTaken(given[0]);
      const expected = externBytesTaken(given[1]);
      const ref: Gc<Ref<Pinned<Vec<CssParserFlag>> | null | undefined>> = new Ref<Pinned<Vec<CssParserFlag>> | null | undefined>(
        optional_ExternCssParserOptionsFn(given[2], (it: Any): Pinned<Vec<CssParserFlag>> | null => takeCssParserOptions(it)),
      );
      return jsValueAny(Bun__Bindgen__CssInternals__testWithOptions(global, source, expected, ref));
    }
    case 9:
      return jsValueAny(Bun__Bindgen__HostedGitInfoJsc__fromUrl(global, externBytesTaken(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__HostedGitInfoJsc__parseUrl(global, externBytesTaken(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__IniJsc__loadNpmrc(global, externBytesTaken(given[0]), JSValue.taken(given[1])));
    case 12:
      return jsValueAny(Bun__Bindgen__IniJsc__parse(global, externBytesTaken(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__InstallBinding__parseLockfile(global, externBytesTaken(given[0])));
    case 14:
      return jsValueAny(
        Bun__Bindgen__NpmJsc__architectureIsMatch(
          global,
          vector_PtrWTFStringImplStructFn(given[0], (it: Any): Pinned<WTFStringImplStruct> | null => taken(it)),
        ),
      );
    case 15:
      return jsValueAny(Bun__Bindgen__NpmJsc__parseManifest(global, externBytesTaken(given[0]), externBytesTaken(given[1])));
    case 16:
      return jsValueAny(
        Bun__Bindgen__NpmJsc__operatingSystemIsMatch(
          global,
          vector_PtrWTFStringImplStructFn(given[0], (it: Any): Pinned<WTFStringImplStruct> | null => taken(it)),
        ),
      );
    case 17:
      return jsValueAny(
        Bun__Bindgen__BytecodeOrderRecorder__namesForTesting(
          global,
          externBytesTaken(given[0]),
          u32Taken(given[1]) as BytecodeOrderTextKind,
          externBytesTaken(given[2]),
        ),
      );
    case 18:
      return jsValueAny(Bun__Bindgen__BunStringJsc__escapeRegExp(global, taken(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__BunStringJsc__escapeRegExpForPackageNameMatching(global, taken(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__BunStringJsc__toUTF16AllocSentinel(global, externBytesTaken(given[0])));
    case 21:
      return jsValueAny(Bun__Bindgen__FmtJsc__fmtString(global, externBytesTaken(given[0]), u32Taken(given[1])));
    case 22:
      return jsValueAny(Bun__Bindgen__PatchTesting__apply(global, externBytesTaken(given[0]), externBytesTaken(given[1])));
    case 23:
      return jsValueAny(Bun__Bindgen__PatchTesting__makeDiff(global, externBytesTaken(given[0]), externBytesTaken(given[1])));
    case 24:
      return jsValueAny(Bun__Bindgen__PatchTesting__parse(global, externBytesTaken(given[0])));
    case 25:
      return jsValueAny(
        Bun__Bindgen__ArchiveClass__construct(global, addressOf(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 26:
      return jsValueAny(Bun__Bindgen__ArchivePrototype__blob(global, addressOf(given[0])));
    case 27:
      return jsValueAny(Bun__Bindgen__ArchivePrototype__bytes(global, addressOf(given[0])));
    case 28:
      return jsValueAny(
        Bun__Bindgen__ArchivePrototype__extract(global, addressOf(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 29:
      return jsValueAny(Bun__Bindgen__ArchivePrototype__files(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 30:
      return jsValueAny(
        Bun__Bindgen__ArchiveClass__write(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 31:
      return jsValueAny(
        Bun__Bindgen__ArchiveInternals__readTar(
          global,
          externBytesTaken(given[0]),
          new Ref<ExternReadTarOptions>(takeReadTarOptions(given[1])),
        ),
      );
    default:
      return undefined;
  }
}

function call1(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0: {
      const files = pinned(vector(given[0], (it): ExternWriteTarFile => takeWriteTarFile(it)));
      return jsValueAny(
        Bun__Bindgen__ArchiveInternals__writeTar(
          global,
          files,
          externBytesTaken(given[1]),
          externBytesTaken(given[2]),
          new Ref<ExternWriteTarOptions>(takeWriteTarOptions(given[3])),
        ),
      );
    }
    case 1:
      return jsValueAny(Bun__Bindgen__DiffObject__lines(global, asText(given[0]), asText(given[1]), takeLinesOptions(given[2])));
    case 2:
      return jsValueAny(
        Bun__Bindgen__DiffObject__words(global, asText(given[0]), asText(given[1]), new Ref<ExternTextOptions>(takeTextOptions(given[2]))),
      );
    case 3:
      return jsValueAny(
        Bun__Bindgen__DiffObject__chars(global, asText(given[0]), asText(given[1]), new Ref<ExternTextOptions>(takeTextOptions(given[2]))),
      );
    case 4:
      return jsValueAny(
        Bun__Bindgen__DiffObject__arrays(
          global,
          JSValue.taken(given[0]),
          JSValue.taken(given[1]),
          new Ref<ExternOptions>(takeOptions(given[2])),
        ),
      );
    case 5:
      return jsValueAny(Bun__Bindgen__DiffObject__hunks(global, asText(given[0]), asText(given[1]), takeHunksOptions(given[2])));
    case 6:
      return jsValueAny(Bun__Bindgen__DiffObject__createPatch(global, asText(given[0]), asText(given[1]), takePatchOptions(given[2])));
    case 7:
      return withText(given[0], a => jsValueAny(Bun__Bindgen__DiffObject__parsePatch(global, a)));
    case 8:
      return withText(given[0], a => jsValueAny(
        Bun__Bindgen__DiffObject__applyPatch(
          global,
          a,
          new Ref<ExternPatchToApply>(takePatchToApply(given[1])),
          takeApplyOptions(given[2]),
        ),
      ));
    case 9: {
      const ref: Gc<Ref<ExternWithValue<Bytes | null>>> = new Ref<ExternWithValue<Bytes | null>>(
        new ExternWithValue<Bytes | null>(externBytesTaken(item(given[0], 0)), jsValueOf(item(given[0], 1))),
      );
      const ref2: Gc<Ref<Pinned<ExternMarkdownOptions> | null>> = new Ref<Pinned<ExternMarkdownOptions> | null>(
        optional(given[1], (it: Any): Pinned<ExternMarkdownOptions> => takeMarkdownOptions(it)),
      );
      return jsValueAny(Bun__Bindgen__MarkdownObject__html(global, ref, ref2));
    }
    case 10: {
      const ref: Gc<Ref<ExternWithValue<Bytes | null>>> = new Ref<ExternWithValue<Bytes | null>>(
        new ExternWithValue<Bytes | null>(externBytesTaken(item(given[0], 0)), jsValueOf(item(given[0], 1))),
      );
      return jsValueAny(Bun__Bindgen__MarkdownObject__ansi(global, ref, takeAnsiTheme(given[1])));
    }
    case 11: {
      const input = JSValue.taken(given[0]);
      const ref: Gc<Ref<Pinned<ExternRenderCallbacks> | null>> = new Ref<Pinned<ExternRenderCallbacks> | null>(
        optional<Pinned<ExternRenderCallbacks>>(given[1], (it: Any): Pinned<ExternRenderCallbacks> => takeRenderCallbacks(it)),
      );
      const ref2: Gc<Ref<Pinned<ExternMarkdownOptions> | null>> = new Ref<Pinned<ExternMarkdownOptions> | null>(
        optional<Pinned<ExternMarkdownOptions>>(given[2], (it: Any): Pinned<ExternMarkdownOptions> => takeMarkdownOptions(it)),
      );
      return jsValueAny(Bun__Bindgen__MarkdownObject__render(global, input, ref, ref2));
    }
    case 12: {
      const input = JSValue.taken(given[0]);
      const ref: Gc<Ref<Pinned<ExternComponentOverrides> | null>> = new Ref<Pinned<ExternComponentOverrides> | null>(
        optional<Pinned<ExternComponentOverrides>>(given[1], (it: Any): Pinned<ExternComponentOverrides> => takeComponentOverrides(it)),
      );
      const ref2: Gc<Ref<Pinned<ExternReactOptions> | null>> = new Ref<Pinned<ExternReactOptions> | null>(
        optional<Pinned<ExternReactOptions>>(given[2], (it: Any): Pinned<ExternReactOptions> => takeReactOptions(it)),
      );
      return jsValueAny(Bun__Bindgen__MarkdownObject__react(global, input, ref, ref2));
    }
    case 13:
      return jsValueAny(Bun__Bindgen__MarkdownObjectInternals__setMaxMarkdownBlockBytesForTesting(global, f64Taken(given[0])));
    case 14: {
      const ref: Gc<Ref<Pinned<ExternTranspilerOptions> | null>> = new Ref<Pinned<ExternTranspilerOptions> | null>(
        optional<Pinned<ExternTranspilerOptions>>(given[0], (it: Any): Pinned<ExternTranspilerOptions> => takeTranspilerOptions(it)),
      );
      const wrapped: Pinned<RefPtr<JSTranspiler>> | null = Bun__Bindgen__TranspilerClass__construct(global, ref);
      return wrapped !== null
        ? jsValueAny(JSValue.fromCell<unknown>(wrapping2(wrapper(20, 0, 0, addressOf(given[given.length - 1])), wrapped)))
        : EMPTY;
    }
    case 15:
      return jsValueAny(
        Bun__Bindgen__TranspilerPrototype__scan(
          global,
          addressOf(given[0]),
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[1], 0)), jsValueOf(item(given[1], 1))),
          JSValue.taken(given[2]),
        ),
      );
    case 16:
      return jsValueAny(
        Bun__Bindgen__TranspilerPrototype__scanImports(
          global,
          addressOf(given[0]),
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[1], 0)), jsValueOf(item(given[1], 1))),
          JSValue.taken(given[2]),
        ),
      );
    case 17:
      return jsValueAny(
        Bun__Bindgen__TranspilerPrototype__transform(
          global,
          addressOf(given[0]),
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[1], 0)), jsValueOf(item(given[1], 1))),
          JSValue.taken(given[2]),
        ),
      );
    case 18:
      return jsValueAny(
        Bun__Bindgen__TranspilerPrototype__transformSync(
          global,
          addressOf(given[0]),
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[1], 0)), jsValueOf(item(given[1], 1))),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
        ),
      );
    case 19:
      return jsValueAny(
        Bun__Bindgen__XMLObject__parse(
          global,
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[0], 0)), jsValueOf(item(given[0], 1))),
          JSValue.taken(given[1]),
        ),
      );
    case 20:
      return jsValueAny(
        Bun__Bindgen__XMLObject__stringify(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 21:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__getMachOImageZeroOffset(global));
    case 22:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__getFeatureData(global));
    case 23:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__segfault(global));
    case 24:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__segfaultHoldingThreadSuspendLock(global));
    case 25:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__segfaultInDll(global));
    case 26:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__panic(global));
    case 27:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__rustPanic(global));
    case 28:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__stackOverflow(global));
    case 29:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__rootError(global));
    case 30:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__outOfMemory(global));
    case 31:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__operatorNew(global, boolTaken(given[0])));
    default:
      return undefined;
  }
}

function call2(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__abort(global));
    case 1:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__fastfail(global));
    case 2:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__trap(global));
    case 3:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__raiseIgnoringPanicHandler(global));
    case 4:
      return jsValueAny(Bun__Bindgen__CrashHandlerJsc__stackTraceStartsAtSignedReturnAddress(global));
    case 5:
      return jsValueAny(Bun__Bindgen__FileSystemRouterClass__construct(global, addressOf(given[0]), takeFileSystemRouterOptions(given[1])));
    case 6:
      return jsValueAny(Bun__Bindgen__FileSystemRouterPrototypeGetter__assetPrefix(global, addressOf(given[0])));
    case 7:
      return jsValueAny(Bun__Bindgen__FileSystemRouterPrototype__match(global, addressOf(given[0]), takeRoutable(given[1])));
    case 8:
      return jsValueAny(Bun__Bindgen__FileSystemRouterPrototypeGetter__origin(global, addressOf(given[0])));
    case 9:
      return jsValueAny(Bun__Bindgen__FileSystemRouterPrototype__reload(global, addressOf(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__FileSystemRouterPrototypeGetter__routes(global, addressOf(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__FileSystemRouterPrototypeGetter__style(global, addressOf(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__FrameworkFileSystemRouterClass__construct(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 13:
      return jsValueAny(Bun__Bindgen__FrameworkFileSystemRouterPrototype__match(global, addressOf(given[0]), externBytesTaken(given[1])));
    case 14:
      return jsValueAny(Bun__Bindgen__FrameworkFileSystemRouterPrototype__toJSON(global, addressOf(given[0])));
    case 15:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__filePath(global, addressOf(given[0])));
    case 16:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__kind(global, addressOf(given[0])));
    case 17:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__name(global, addressOf(given[0])));
    case 18:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__params(global, addressOf(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__pathname(global, addressOf(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__query(global, addressOf(given[0])));
    case 21:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__scriptSrc(global, addressOf(given[0])));
    case 22:
      return jsValueAny(Bun__Bindgen__MatchedRoutePrototypeGetter__src(global, addressOf(given[0])));
    case 23:
      return jsValueAny(Bun__Bindgen__TrimTesting__readTrimTable(global, externBytesTaken(given[0])));
    case 24:
      return jsValueAny(
        Bun__Bindgen__TrimTesting__trimExecutable(
          global,
          externBytesTaken(given[0]),
          externBytesTaken(given[1]),
          externBytesTaken(given[2]),
          externBytesTaken(given[3]),
        ),
      );
    case 25:
      return jsValueAny(Bun__Bindgen__DevServer__getDeinitCountForTesting(global));
    case 26:
      return jsValueAny(Bun__Bindgen__BakePlugins__checkFramework(global, JSValue.taken(given[0])));
    case 27:
      return jsValueAny(Bun__Bindgen__BakePlugins__isRestart(global));
    case 28:
      return jsValueAny(Bun__Bindgen__BakePlugins__isRestarting(global));
    case 29:
      return jsValueAny(Bun__Bindgen__BakePlugins__restartProcess(global));
    case 30:
      return jsValueAny(
        Bun__Bindgen__BakePlugins__setConfigPlugins(
          global,
          JSValue.taken(given[0]),
          vector_PtrWTFStringImplStructFn(given[1], (it: Any): Pinned<WTFStringImplStruct> | null => taken(it)),
        ),
      );
    case 31:
      return jsValueAny(Bun__Bindgen__BakePlugins__setPages(global, JSValue.taken(given[0])));
    default:
      return undefined;
  }
}

function call3(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__FrameworkRouter__parseRoutePattern(global, JSValue.taken(given[0]), externBytesTaken(given[1])));
    case 1:
      return jsValueAny(
        Bun__Bindgen__CheckerQueriesTesting__describeCheckerQueries(
          global,
          externBytesTaken(given[0]),
          optional<i32>(given[1], (it: Any): i32 => i32Taken(it)),
        ),
      );
    case 2:
      return jsValueAny(Bun__Bindgen__PackCommand__readTarball(global, externBytesTaken(given[0])));
    case 3:
      return jsValueAny(
        Bun__Bindgen__CodeResolverTesting__describeCodeGraph(
          global,
          externBytesTaken(given[0]),
          externBytesTaken(given[1]),
          i32Taken(given[2]),
          externBytesTaken(given[3]),
          externBytesTaken(given[4]),
          externBytesTaken(given[5]),
        ),
      );
    case 4:
      return jsValueAny(
        Bun__Bindgen__CodeResolverTesting__resolveComputedSpecifier(
          global,
          externBytesTaken(given[0]),
          externBytesTaken(given[1]),
          externBytesTaken(given[2]),
          externBytesTaken(given[3]),
        ),
      );
    case 5:
      return jsValueAny(Bun__Bindgen__LinearFifoTesting__orderedRemoveProbe(global, i32Taken(given[0])));
    case 6:
      return jsValueAny(Bun__Bindgen__NodeZipBinding__createEncoder(global, addressOf(given[0])));
    case 7:
      return jsValueAny(
        Bun__Bindgen__NodeZipBinding__createMember(
          global,
          externBytesTaken(given[0]),
          externBytesTaken(given[1]),
          boolTaken(given[2]),
          u32Taken(given[3]),
          f64Taken(given[4]),
        ),
      );
    case 8:
      return jsValueAny(Bun__Bindgen__NodeZipBinding__createWriter(global));
    case 9:
      return jsValueAny(Bun__Bindgen__NodeZipBinding__openIndex(global, i32Taken(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__NodeZipBinding__openIndexSync(global, i32Taken(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__NodeZipBinding__readIndex(global, externBytesTaken(given[0])));
    case 12:
      return jsValueAny(
        Bun__Bindgen__ZipEncoderPrototype__push(global, addressOf(given[0]), externBytesTaken(given[1]), usizeTaken(given[2])),
      );
    case 13:
      return jsValueAny(Bun__Bindgen__ZipEncoderPrototypeGetter__isFull(global, addressOf(given[0])));
    case 14:
      return jsValueAny(Bun__Bindgen__ZipEncoderPrototype__flush(global, addressOf(given[0]), boolTaken(given[1])));
    case 15:
      return jsValueAny(Bun__Bindgen__ZipEncoderPrototype__finish(global, addressOf(given[0]), u64Taken(given[1])));
    case 16:
      return jsValueAny(Bun__Bindgen__ZipEncoderPrototype__close(global, addressOf(given[0])));
    case 17:
      return jsValueAny(Bun__Bindgen__ZipIndexPrototype__names(global, addressOf(given[0])));
    case 18:
      return jsValueAny(Bun__Bindgen__ZipIndexPrototype__comment(global, addressOf(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__ZipIndexPrototype__rawComment(global, addressOf(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__ZipIndexPrototypeGetter__appendOffset(global, addressOf(given[0])));
    case 21:
      return jsValueAny(Bun__Bindgen__ZipIndexPrototype__check(global, addressOf(given[0])));
    case 22:
      return jsValueAny(Bun__Bindgen__ZipIndexPrototype__member(global, addressOf(given[0]), usizeTaken(given[1])));
    case 23:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__method(global, addressOf(given[0])));
    case 24:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__flags(global, addressOf(given[0])));
    case 25:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__crc32(global, addressOf(given[0])));
    case 26:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__size(global, addressOf(given[0])));
    case 27:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__compressedSize(global, addressOf(given[0])));
    case 28:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__dataOffset(global, addressOf(given[0])));
    case 29:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__mode(global, addressOf(given[0])));
    case 30:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototypeGetter__isSymlink(global, addressOf(given[0])));
    case 31:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__nameBuffer(global, addressOf(given[0])));
    default:
      return undefined;
  }
}

function call4(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__comment(global, addressOf(given[0])));
    case 1:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__modified(global, addressOf(given[0])));
    case 2:
      return jsValueAny(
        Bun__Bindgen__ZipMemberPrototype__contentOfFile(global, addressOf(given[0]), i32Taken(given[1]), boolTaken(given[2])),
      );
    case 3:
      return jsValueAny(
        Bun__Bindgen__ZipMemberPrototype__contentOfBytes(
          global,
          addressOf(given[0]),
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[1], 0)), jsValueOf(item(given[1], 1))),
          boolTaken(given[2]),
        ),
      );
    case 4:
      return jsValueAny(
        Bun__Bindgen__ZipMemberPrototype__contentOfFileSync(global, addressOf(given[0]), i32Taken(given[1]), boolTaken(given[2])),
      );
    case 5:
      return jsValueAny(
        Bun__Bindgen__ZipMemberPrototype__contentOfBytesSync(global, addressOf(given[0]), externBytesTaken(given[1]), boolTaken(given[2])),
      );
    case 6:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__reader(global, addressOf(given[0]), boolTaken(given[1]), boolTaken(given[2])));
    case 7:
      return jsValueAny(
        Bun__Bindgen__ZipMemberPrototype__compress(
          global,
          addressOf(given[0]),
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[1], 0)), jsValueOf(item(given[1], 1))),
          u16Taken(given[2]),
        ),
      );
    case 8:
      return jsValueAny(
        Bun__Bindgen__ZipMemberPrototype__compressSync(global, addressOf(given[0]), externBytesTaken(given[1]), u16Taken(given[2])),
      );
    case 9:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__streamed(global, addressOf(given[0]), u16Taken(given[1]), u64Taken(given[2])));
    case 10:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__localHeader(global, addressOf(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__descriptor(global, addressOf(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__copy(global, addressOf(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__ZipMemberPrototype__placedAt(global, addressOf(given[0]), u64Taken(given[1]), u64Taken(given[2])));
    case 14:
      return jsValueAny(Bun__Bindgen__ZipReaderPrototypeGetter__isDone(global, addressOf(given[0])));
    case 15:
      return jsValueAny(Bun__Bindgen__ZipReaderPrototype__readFile(global, addressOf(given[0]), i32Taken(given[1])));
    case 16:
      return jsValueAny(
        Bun__Bindgen__ZipReaderPrototype__readBytes(
          global,
          addressOf(given[0]),
          new ExternWithValue<Pinned<WTFStringImplStruct> | null>(taken(item(given[1], 0)), jsValueOf(item(given[1], 1))),
        ),
      );
    case 17:
      return jsValueAny(Bun__Bindgen__ZipReaderPrototype__close(global, addressOf(given[0])));
    case 18:
      return jsValueAny(Bun__Bindgen__ZipWriterPrototype__add(global, addressOf(given[0]), addressOf(given[1]), u64Taken(given[2])));
    case 19:
      return jsValueAny(Bun__Bindgen__ZipWriterPrototype__keep(global, addressOf(given[0]), addressOf(given[1])));
    case 20:
      return jsValueAny(
        Bun__Bindgen__ZipWriterPrototype__addCopy(
          global,
          addressOf(given[0]),
          addressOf(given[1]),
          externBytesTaken(given[2]),
          u64Taken(given[3]),
        ),
      );
    case 21:
      return jsValueAny(Bun__Bindgen__ZipWriterPrototype__take(global, addressOf(given[0])));
    case 22:
      return jsValueAny(Bun__Bindgen__ZipWriterPrototype__pass(global, addressOf(given[0]), externBytesTaken(given[1])));
    case 23:
      return jsValueAny(
        Bun__Bindgen__ZipWriterPrototype__finish(global, addressOf(given[0]), u64Taken(given[1]), externBytesTaken(given[2])),
      );
    case 24:
      return jsValueAny(Bun__Bindgen__ZipWriterPrototype__close(global, addressOf(given[0])));
    case 25:
      return jsValueAny(Bun__Bindgen__HTMLBundlePrototypeGetter__index(global, addressOf(given[0])));
    case 26:
      return jsValueAny(Bun__Bindgen__ServerBody__onRejectPlugins(global, JSValue.taken(given[0]), held(given[1])));
    case 27:
      return jsValueAny(Bun__Bindgen__ServerBody__onResolvePlugins(global, JSValue.taken(given[0]), held(given[1])));
    case 28:
      return jsValueAny(Bun__Bindgen__SSLConfig__protocolVersionCode(global, externBytesTaken(given[0])));
    case 29:
      return jsValueAny(Bun__Bindgen__BunTest__bunTestCatch(global, JSValue.taken(given[0]), held(given[1])));
    case 30:
      return jsValueAny(Bun__Bindgen__BunTest__bunTestDoneCallback(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 31:
      return jsValueAny(Bun__Bindgen__BunTest__bunTestThen(global, JSValue.taken(given[0]), held(given[1])));
    default:
      return undefined;
  }
}

function call5(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0: {
      const thisValue = JSValue.taken(given[0]);
      const hook = u8Taken(given[1]);
      const descriptionOrCallback = takeDescriptionOrCallback(given[2]);
      return jsValueAny(
        Bun__Bindgen__BunTest__hook(
          global,
          thisValue,
          hook,
          descriptionOrCallback,
          new Ref<ExternCallbackOrOptions>(take_CallbackOrOptions(given[3])),
          new Ref<ExternCallbackOrOptions>(take_CallbackOrOptions(given[4])),
        ),
      );
    }
    case 1: {
      const thisValue = JSValue.taken(given[0]);
      const ref: Gc<Ref<ExternWithValue<ExternDescriptionOrCallback>>> = new Ref<ExternWithValue<ExternDescriptionOrCallback>>(
        new ExternWithValue<ExternDescriptionOrCallback>(takeDescriptionOrCallback(item(given[1], 0)), jsValueOf(item(given[1], 1))),
      );
      const ref2: Gc<Ref<ExternCallbackOrOptions>> = new Ref<ExternCallbackOrOptions>(take_CallbackOrOptions(given[2]));
      return jsValueAny(
        Bun__Bindgen__ScopeFunctions__callAsFunction(
          global,
          thisValue,
          ref,
          ref2,
          new Ref<ExternCallbackOrOptions>(take_CallbackOrOptions(given[3])),
        ),
      );
    }
    case 2:
      return jsValueAny(Bun__Bindgen__Environment__isInPreload(global));
    case 3:
      return jsValueAny(
        Bun__Bindgen__Expect__applyCustomMatcher(
          global,
          JSValue.taken(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 4:
      return jsValueAny(Bun__Bindgen__Expect__diff(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 5:
      return jsValueAny(Bun__Bindgen__Expect__expectedColor(global, externVariadicArgumentsTaken(given[0])));
    case 6:
      return jsValueAny(
        Bun__Bindgen__Expect__matcherContextEquals(
          global,
          JSValue.taken(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          boolTaken(given[3]),
        ),
      );
    case 7:
      return jsValueAny(Bun__Bindgen__Expect__matcherHint(global, externVariadicArgumentsTaken(given[0])));
    case 8:
      return jsValueAny(Bun__Bindgen__Expect__printExpected(global, JSValue.taken(given[0])));
    case 9:
      return jsValueAny(Bun__Bindgen__Expect__printReceived(global, JSValue.taken(given[0])));
    case 10:
      return jsValueAny(
        Bun__Bindgen__Expect__printWithType(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 11:
      return jsValueAny(Bun__Bindgen__Expect__receivedColor(global, externVariadicArgumentsTaken(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__Expect__stringify(global, JSValue.taken(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__Expect__toSatisfyAsCustomMatcher(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 14:
      return jsValueAny(Bun__Bindgen__ExpectClass__construct(global, addressOf(given[0])));
    case 15:
      return jsValueAny(Bun__Bindgen__ExpectClass__call(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 16:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__fail(global, addressOf(given[0]), JSValue.taken(given[1]), externVariadicArgumentsTaken(given[2])),
      );
    case 17:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__lastCalledWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 18:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__lastReturnedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 19:
      return jsValueAny(Bun__Bindgen__ExpectPrototypeGetter__not(global, addressOf(given[0])));
    case 20:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__nthCalledWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 21:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__nthReturnedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 22:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__pass(global, addressOf(given[0]), JSValue.taken(given[1]), externVariadicArgumentsTaken(given[2])),
      );
    case 23:
      return jsValueAny(Bun__Bindgen__ExpectPrototypeGetter__rejects(global, addressOf(given[0])));
    case 24:
      return jsValueAny(Bun__Bindgen__ExpectPrototypeGetter__resolves(global, addressOf(given[0])));
    case 25:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBe(global, addressOf(given[0]), JSValue.taken(given[1]), externVariadicArgumentsTaken(given[2])),
      );
    case 26:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeArray(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 27:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeArrayOfSize(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 28:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeBoolean(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 29:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeCalled(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 30:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeCalledTimes(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 31:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeCalledWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    default:
      return undefined;
  }
}

function call6(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeCloseTo(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 1:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeDate(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 2:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeDefined(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 3:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeEmpty(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 4:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeEmptyObject(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 5:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeEven(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 6:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeFalse(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 7:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeFalsy(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 8:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeFinite(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 9:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeFunction(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 10:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeGreaterThan(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 11:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeGreaterThanOrEqual(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 12:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeInstanceOf(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 13:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeInteger(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 14:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeLessThan(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 15:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeLessThanOrEqual(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 16:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeNaN(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 17:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeNegative(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 18:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeNil(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 19:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeNull(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 20:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeNumber(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 21:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeObject(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 22:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeOdd(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 23:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeOneOf(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 24:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBePositive(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 25:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeString(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 26:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeSymbol(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 27:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeTrue(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 28:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeTruthy(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 29:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeTypeOf(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 30:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeUndefined(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 31:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeValidDate(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    default:
      return undefined;
  }
}

function call7(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toBeWithin(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 1:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContain(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 2:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainAllKeys(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 3:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainAllValues(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 4:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainAnyKeys(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 5:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainAnyValues(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 6:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainEqual(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 7:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainKey(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 8:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainKeys(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 9:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainValue(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 10:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toContainValues(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 11:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toEndWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 12:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toEqual(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 13:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toEqualIgnoringWhitespace(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 14:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenCalled(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 15:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenCalledAfter(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 16:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenCalledBefore(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 17:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenCalledExactlyOnceWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 18:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenCalledOnce(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 19:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenCalledTimes(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 20:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenCalledWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 21:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenLastCalledWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 22:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveBeenNthCalledWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 23:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveLastResolvedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 24:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveLastReturnedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 25:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveLength(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 26:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveNthResolvedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 27:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveNthReturnedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 28:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveProperty(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 29:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveResolved(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 30:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveResolvedTimes(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 31:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveResolvedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    default:
      return undefined;
  }
}

function call8(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveReturned(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 1:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveReturnedTimes(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 2:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toHaveReturnedWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 3:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toInclude(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 4:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toIncludeRepeated(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 5:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toMatch(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 6:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toMatchFileSnapshot(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 7:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toMatchInlineSnapshot(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 8:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toMatchObject(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 9:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toMatchSnapshot(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 10:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toReturn(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 11:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toSatisfy(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 12:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toStartWith(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 13:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toStrictEqual(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 14:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toThrow(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 15:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toThrowError(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 16:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toThrowErrorMatchingInlineSnapshot(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 17:
      return jsValueAny(
        Bun__Bindgen__ExpectPrototype__toThrowErrorMatchingSnapshot(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 18:
      return jsValueAny(Bun__Bindgen__ExpectClass__addEqualityTesters(global, JSValue.taken(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__ExpectClass__addSnapshotSerializer(global, JSValue.taken(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__ExpectClass__any(global, JSValue.taken(given[0])));
    case 21:
      return jsValueAny(Bun__Bindgen__ExpectClass__anything(global));
    case 22:
      return jsValueAny(Bun__Bindgen__ExpectClass__arrayContaining(global, JSValue.taken(given[0])));
    case 23:
      return jsValueAny(Bun__Bindgen__ExpectClass__assertions(global, JSValue.taken(given[0])));
    case 24:
      return jsValueAny(Bun__Bindgen__ExpectClass__closeTo(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 25:
      return jsValueAny(Bun__Bindgen__ExpectClass__extend(global, JSValue.taken(given[0])));
    case 26:
      return jsValueAny(Bun__Bindgen__ExpectClass__getState(global));
    case 27:
      return jsValueAny(Bun__Bindgen__ExpectClass__hasAssertions(global));
    case 28:
      return jsValueAny(Bun__Bindgen__ExpectClassGetter__not(global, JSValue.taken(given[0]), addressOf(given[1])));
    case 29:
      return jsValueAny(Bun__Bindgen__ExpectClass__objectContaining(global, JSValue.taken(given[0])));
    case 30:
      return jsValueAny(Bun__Bindgen__ExpectClass__poll(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 31:
      return jsValueAny(Bun__Bindgen__ExpectClassGetter__rejectsTo(global, JSValue.taken(given[0]), addressOf(given[1])));
    default:
      return undefined;
  }
}

function call9(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__ExpectClassGetter__resolvesTo(global, JSValue.taken(given[0]), addressOf(given[1])));
    case 1:
      return jsValueAny(Bun__Bindgen__ExpectClass__setState(global, JSValue.taken(given[0])));
    case 2:
      return jsValueAny(Bun__Bindgen__ExpectClass__soft(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 3:
      return jsValueAny(Bun__Bindgen__ExpectClass__stringContaining(global, JSValue.taken(given[0])));
    case 4:
      return jsValueAny(Bun__Bindgen__ExpectClass__stringMatching(global, JSValue.taken(given[0])));
    case 5:
      return jsValueAny(Bun__Bindgen__ExpectClass__toSatisfy(global, externVariadicArgumentsTaken(given[0])));
    case 6:
      return jsValueAny(Bun__Bindgen__ExpectClass__unreachable(global, JSValue.taken(given[0])));
    case 7:
      return jsValueAny(
        Bun__Bindgen__ExpectCustomAsymmetricMatcherPrototype__asymmetricMatch(global, addressOf(given[0]), JSValue.taken(given[1])),
      );
    case 8:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__assertionCalls(global, addressOf(given[0])));
    case 9:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__currentTestName(global, addressOf(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__customTesters(global, addressOf(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__equals(global, addressOf(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__expand(global, addressOf(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__expectedAssertionsNumber(global, addressOf(given[0])));
    case 14:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__isExpectingAssertions(global, addressOf(given[0])));
    case 15:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__isNot(global, addressOf(given[0])));
    case 16:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__promise(global, addressOf(given[0])));
    case 17:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__suppressedErrors(global, addressOf(given[0])));
    case 18:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__testPath(global, addressOf(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__ExpectMatcherContextPrototypeGetter__utils(global, addressOf(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototype__any(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 21:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototype__anything(global, addressOf(given[0])));
    case 22:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototype__arrayContaining(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 23:
      return jsValueAny(
        Bun__Bindgen__ExpectStaticPrototype__closeTo(global, addressOf(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 24:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototypeGetter__not(global, addressOf(given[0])));
    case 25:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototype__objectContaining(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 26:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototypeGetter__rejectsTo(global, addressOf(given[0])));
    case 27:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototypeGetter__resolvesTo(global, addressOf(given[0])));
    case 28:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototype__stringContaining(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 29:
      return jsValueAny(Bun__Bindgen__ExpectStaticPrototype__stringMatching(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 30:
      return jsValueAny(
        Bun__Bindgen__ExpectStaticPrototype__toSatisfy(global, addressOf(given[0]), externVariadicArgumentsTaken(given[1])),
      );
    case 31:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfClass__construct(global, addressOf(given[0])));
    default:
      return undefined;
  }
}

function call10(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfClass__call(global));
    case 1:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__asserts(global, addressOf(given[0])));
    case 2:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__branded(global, addressOf(given[0])));
    case 3:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__constructorParameters(global, addressOf(given[0])));
    case 4:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__exclude(global, addressOf(given[0])));
    case 5:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__extract(global, addressOf(given[0])));
    case 6:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__guards(global, addressOf(given[0])));
    case 7:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__instance(global, addressOf(given[0])));
    case 8:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__items(global, addressOf(given[0])));
    case 9:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__map(global, addressOf(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__not(global, addressOf(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__omit(global, addressOf(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__parameter(global, addressOf(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__parameters(global, addressOf(given[0])));
    case 14:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__pick(global, addressOf(given[0])));
    case 15:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__resolves(global, addressOf(given[0])));
    case 16:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__returns(global, addressOf(given[0])));
    case 17:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototypeGetter__thisParameter(global, addressOf(given[0])));
    case 18:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeAny(global, addressOf(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeArray(global, addressOf(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeBigInt(global, addressOf(given[0])));
    case 21:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeBoolean(global, addressOf(given[0])));
    case 22:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeCallableWith(global, addressOf(given[0])));
    case 23:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeConstructibleWith(global, addressOf(given[0])));
    case 24:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeFunction(global, addressOf(given[0])));
    case 25:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeNever(global, addressOf(given[0])));
    case 26:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeNull(global, addressOf(given[0])));
    case 27:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeNullable(global, addressOf(given[0])));
    case 28:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeNumber(global, addressOf(given[0])));
    case 29:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeObject(global, addressOf(given[0])));
    case 30:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeString(global, addressOf(given[0])));
    case 31:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeSymbol(global, addressOf(given[0])));
    default:
      return undefined;
  }
}

function call11(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeUndefined(global, addressOf(given[0])));
    case 1:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeUnknown(global, addressOf(given[0])));
    case 2:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toBeVoid(global, addressOf(given[0])));
    case 3:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toEqualTypeOf(global, addressOf(given[0])));
    case 4:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toExtend(global, addressOf(given[0])));
    case 5:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toHaveProperty(global, addressOf(given[0])));
    case 6:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toMatchObjectType(global, addressOf(given[0])));
    case 7:
      return jsValueAny(Bun__Bindgen__ExpectTypeOfPrototype__toMatchTypeOf(global, addressOf(given[0])));
    case 8:
      return jsValueAny(
        Bun__Bindgen__ExpectDeferred__checkPolled(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 9:
      return jsValueAny(Bun__Bindgen__ExpectDeferred__onSettled(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 10:
      return jsValueAny(Bun__Bindgen__ExpectDeferred__pollOnce(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 11:
      return jsValueAny(Bun__Bindgen__Jest__askedByCompiledTestFile(global, boolTaken(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__Jest__fileGeneration(global));
    case 13:
      return jsValueAny(Bun__Bindgen__Jest__jest(global, externBytesTaken(given[0])));
    case 14:
      return jsValueAny(Bun__Bindgen__Jest__nodeTestMarkResult(global, boolTaken(given[0]), JSValue.taken(given[1])));
    case 15:
      return jsValueAny(Bun__Bindgen__Jest__returnUndefined(global));
    case 16:
      return jsValueAny(Bun__Bindgen__Jest__setDefaultTimeout(global, f64Taken(given[0])));
    case 17:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__afterAll(global, addressOf(given[0])));
    case 18:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__afterEach(global, addressOf(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__aroundAll(global, addressOf(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__aroundEach(global, addressOf(given[0])));
    case 21:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__beforeAll(global, addressOf(given[0])));
    case 22:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__beforeEach(global, addressOf(given[0])));
    case 23:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__concurrent(global, addressOf(given[0])));
    case 24:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototype__concurrentIf(global, addressOf(given[0]), boolTaken(given[1])));
    case 25:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__describe(global, addressOf(given[0])));
    case 26:
      return jsValueAny(
        Bun__Bindgen__ScopeFunctionsPrototype__each(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    case 27:
      return jsValueAny(
        Bun__Bindgen__ScopeFunctionsPrototype__extend(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
        ),
      );
    case 28:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__failing(global, addressOf(given[0])));
    case 29:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototype__failingIf(global, addressOf(given[0]), boolTaken(given[1])));
    case 30:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__fails(global, addressOf(given[0])));
    case 31:
      return jsValueAny(
        Bun__Bindgen__ScopeFunctionsPrototype__for(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          externVariadicArgumentsTaken(given[2]),
        ),
      );
    default:
      return undefined;
  }
}

function call12(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototype__if(global, addressOf(given[0]), boolTaken(given[1])));
    case 1:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__only(global, addressOf(given[0])));
    case 2:
      return jsValueAny(
        Bun__Bindgen__ScopeFunctionsPrototype__override(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
        ),
      );
    case 3:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototype__runIf(global, addressOf(given[0]), boolTaken(given[1])));
    case 4:
      return jsValueAny(
        Bun__Bindgen__ScopeFunctionsPrototype__scoped(
          global,
          addressOf(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
        ),
      );
    case 5:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__sequential(global, addressOf(given[0])));
    case 6:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__serial(global, addressOf(given[0])));
    case 7:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototype__serialIf(global, addressOf(given[0]), boolTaken(given[1])));
    case 8:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__shuffle(global, addressOf(given[0])));
    case 9:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__skip(global, addressOf(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototype__skipIf(global, addressOf(given[0]), boolTaken(given[1])));
    case 11:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__suite(global, addressOf(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototypeGetter__todo(global, addressOf(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__ScopeFunctionsPrototype__todoIf(global, addressOf(given[0]), boolTaken(given[1])));
    case 14:
      return jsValueAny(Bun__Bindgen__PrettyFormat__indent(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 15:
      return jsValueAny(
        Bun__Bindgen__PrettyFormat__printChild(
          global,
          JSValue.taken(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
        ),
      );
    case 16:
      return jsValueAny(
        Bun__Bindgen__PrettyFormat__printer(
          global,
          JSValue.taken(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
          JSValue.taken(given[4]),
          boolTaken(given[5]),
        ),
      );
    case 17:
      return jsValueAny(Bun__Bindgen__TestContext__adoptAsyncContext(global, JSValue.taken(given[0])));
    case 18:
      return jsValueAny(
        Bun__Bindgen__TestContext__annotate(
          global,
          JSValue.taken(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
        ),
      );
    case 19:
      return jsValueAny(Bun__Bindgen__TestContext__aroundOnFulfilled(global, JSValue.taken(given[0])));
    case 20:
      return jsValueAny(Bun__Bindgen__TestContext__aroundOnRejected(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 21:
      return jsValueAny(Bun__Bindgen__TestContext__aroundRun(global, JSValue.taken(given[0])));
    case 22:
      return jsValueAny(
        Bun__Bindgen__TestContext__aroundSetUp(
          global,
          JSValue.taken(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          JSValue.taken(given[3]),
        ),
      );
    case 23:
      return jsValueAny(Bun__Bindgen__TestContext__aroundTearDown(global, JSValue.taken(given[0])));
    case 24:
      return jsValueAny(Bun__Bindgen__TestContext__assertions(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 25: {
      const thisValue = JSValue.taken(given[0]);
      const onlyIfFailed = boolTaken(given[1]);
      const descriptionOrCallback = takeDescriptionOrCallback(given[2]);
      const ref: Gc<Ref<ExternCallbackOrOptions>> = new Ref<ExternCallbackOrOptions>(take_CallbackOrOptions(given[3]));
      return jsValueAny(
        Bun__Bindgen__TestContext__deferHook(
          global,
          thisValue,
          onlyIfFailed,
          descriptionOrCallback,
          ref,
          new Ref<ExternCallbackOrOptions>(take_CallbackOrOptions(given[4])),
        ),
      );
    }
    case 26:
      return jsValueAny(
        Bun__Bindgen__TestContext__expect(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])),
      );
    case 27:
      return jsValueAny(Bun__Bindgen__TestContext__fixtureOnCleanup(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 28:
      return jsValueAny(Bun__Bindgen__TestContext__fixtureOnFulfilled(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 29:
      return jsValueAny(Bun__Bindgen__TestContext__fixtureOnRejected(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 30:
      return jsValueAny(Bun__Bindgen__TestContext__fixtureSetUp(global, JSValue.taken(given[0])));
    case 31:
      return jsValueAny(Bun__Bindgen__TestContext__fixtureTearDown(global, JSValue.taken(given[0])));
    default:
      return undefined;
  }
}

function call13(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__TestContext__getCurrentTest(global));
    case 1:
      return jsValueAny(Bun__Bindgen__TestContext__getState(global, JSValue.taken(given[0])));
    case 2:
      return jsValueAny(Bun__Bindgen__TestContext__hasAssertions(global, JSValue.taken(given[0])));
    case 3:
      return jsValueAny(Bun__Bindgen__TestContext__poll(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])));
    case 4:
      return jsValueAny(Bun__Bindgen__TestContext__rejectWithThis(global, JSValue.taken(given[0])));
    case 5:
      return jsValueAny(Bun__Bindgen__TestContext__setState(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 6:
      return jsValueAny(Bun__Bindgen__TestContext__skip(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])));
    case 7:
      return jsValueAny(Bun__Bindgen__TestContext__soft(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])));
    case 8:
      return jsValueAny(Bun__Bindgen__TestContext__useFixture(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 9:
      return jsValueAny(Bun__Bindgen__TestContextPrototype__callInstance(global, addressOf(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__TestContextPrototypeGetter__task(global, addressOf(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__TestContextPrototypeGetter__expect(global, addressOf(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__TestContextPrototypeGetter__signal(global, addressOf(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__TestContextPrototypeGetter__skip(global, addressOf(given[0])));
    case 14:
      return jsValueAny(Bun__Bindgen__TestContextPrototypeGetter__onTestFinished(global, addressOf(given[0])));
    case 15:
      return jsValueAny(Bun__Bindgen__TestContextPrototypeGetter__onTestFailed(global, addressOf(given[0])));
    case 16:
      return jsValueAny(Bun__Bindgen__TestContextPrototypeGetter__annotate(global, addressOf(given[0])));
    case 17:
      return jsValueAny(Bun__Bindgen__ViUtils__resetConfig(global));
    case 18:
      return jsValueAny(Bun__Bindgen__ViUtils__setConfig(global, JSValue.taken(given[0])));
    case 19:
      return jsValueAny(Bun__Bindgen__ViWait__onFulfilled(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 20:
      return jsValueAny(Bun__Bindgen__ViWait__onRejected(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 21:
      return jsValueAny(Bun__Bindgen__ViWait__waitFor(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 22:
      return jsValueAny(Bun__Bindgen__ViWait__waitUntil(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 23: {
      const structure = addressOf(given[0]);
      const ref: Gc<Ref<ExternURLPatternInput | null>> = new Ref<ExternURLPatternInput | null>(
        optional(given[1], (it: Any): ExternURLPatternInput => takeURLPatternInput(it)),
      );
      return jsValueAny(Bun__Bindgen__URLPatternClass__construct1(global, structure, ref, takeURLPatternOptions(given[2])));
    }
    case 24: {
      const structure = addressOf(given[0]);
      const ref: Gc<Ref<ExternURLPatternInput | null>> = new Ref<ExternURLPatternInput | null>(
        optional(given[1], (it: Any): ExternURLPatternInput => takeURLPatternInput(it)),
      );
      return jsValueAny(
        Bun__Bindgen__URLPatternClass__construct2(global, structure, ref, taken(given[2]), takeURLPatternOptions(given[3])),
      );
    }
    case 25:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__protocol(global, addressOf(given[0])));
    case 26:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__username(global, addressOf(given[0])));
    case 27:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__password(global, addressOf(given[0])));
    case 28:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__hostname(global, addressOf(given[0])));
    case 29:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__port(global, addressOf(given[0])));
    case 30:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__pathname(global, addressOf(given[0])));
    case 31:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__search(global, addressOf(given[0])));
    default:
      return undefined;
  }
}

function call14(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__hash(global, addressOf(given[0])));
    case 1:
      return jsValueAny(Bun__Bindgen__URLPatternPrototypeGetter__hasRegExpGroups(global, addressOf(given[0])));
    case 2: {
      const this_ = addressOf(given[0]);
      const ref: Gc<Ref<ExternURLPatternInput | null>> = new Ref<ExternURLPatternInput | null>(
        optional(given[1], (it: Any): ExternURLPatternInput => takeURLPatternInput(it)),
      );
      return jsValueAny(Bun__Bindgen__URLPatternPrototype__test(global, this_, ref, taken(given[2])));
    }
    case 3: {
      const this_ = addressOf(given[0]);
      const ref: Gc<Ref<ExternURLPatternInput | null>> = new Ref<ExternURLPatternInput | null>(
        optional(given[1], (it: Any): ExternURLPatternInput => takeURLPatternInput(it)),
      );
      return jsValueAny(Bun__Bindgen__URLPatternPrototype__exec(global, this_, ref, taken(given[2])));
    }
    case 4:
      return jsValueAny(Bun__Bindgen__Mysql__init(global, JSValue.taken(given[0]), JSValue.taken(given[1])));
    case 5:
      return jsValueAny(
        Bun__Bindgen__Mysql__createQuery(
          global,
          taken(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          boolTaken(given[3]),
          boolTaken(given[4]),
        ),
      );
    case 6:
      return jsValueAny(
        Bun__Bindgen__Mysql__createConnection(
          global,
          externBytesTaken(given[0]),
          f64Taken(given[1]),
          externBytesTaken(given[2]),
          externBytesTaken(given[3]),
          externBytesTaken(given[4]),
          u8Taken(given[5]),
          JSValue.taken(given[6]),
          JSValue.taken(given[7]),
          externBytesTaken(given[8]),
          JSValue.taken(given[9]),
          JSValue.taken(given[10]),
          f64Taken(given[11]),
          f64Taken(given[12]),
          f64Taken(given[13]),
          JSValue.taken(given[14]),
          boolTaken(given[15]),
          JSValue.taken(given[16]),
          boolTaken(given[17]),
          JSValue.taken(given[18]),
          JSValue.taken(given[19]),
        ),
      );
    case 7:
      return jsValueAny(Bun__Bindgen__MySQLConnectionPrototype__close(global, addressOf(given[0])));
    case 8:
      return jsValueAny(Bun__Bindgen__MySQLConnectionPrototype__flush(global, addressOf(given[0])));
    case 9:
      return jsValueAny(Bun__Bindgen__MySQLConnectionPrototype__hold(global, addressOf(given[0])));
    case 10:
      return jsValueAny(Bun__Bindgen__MySQLConnectionPrototypeGetter__inTransaction(global, addressOf(given[0])));
    case 11:
      return jsValueAny(Bun__Bindgen__MySQLConnectionPrototype__unhold(global, addressOf(given[0])));
    case 12:
      return jsValueAny(Bun__Bindgen__MySQLQueryPrototype__cancel(global, addressOf(given[0])));
    case 13:
      return jsValueAny(Bun__Bindgen__MySQLQueryPrototype__describeResult(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 14:
      return jsValueAny(Bun__Bindgen__MySQLQueryPrototype__run(global, addressOf(given[0]), addressOf(given[1]), JSValue.taken(given[2])));
    case 15:
      return jsValueAny(Bun__Bindgen__MySQLQueryPrototype__setMode(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 16:
      return jsValueAny(Bun__Bindgen__MySQLQueryPrototype__setPendingValue(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 17:
      return jsValueAny(Bun__Bindgen__Postgres__init(global, JSValue.taken(given[0]), JSValue.taken(given[1]), JSValue.taken(given[2])));
    case 18:
      return jsValueAny(
        Bun__Bindgen__Postgres__createQuery(
          global,
          taken(given[0]),
          JSValue.taken(given[1]),
          JSValue.taken(given[2]),
          boolTaken(given[3]),
          boolTaken(given[4]),
        ),
      );
    case 19:
      return jsValueAny(
        Bun__Bindgen__Postgres__createConnection(
          global,
          externBytesTaken(given[0]),
          f64Taken(given[1]),
          externBytesTaken(given[2]),
          externBytesTaken(given[3]),
          externBytesTaken(given[4]),
          u8Taken(given[5]),
          JSValue.taken(given[6]),
          externBytesTaken(given[7]),
          externBytesTaken(given[8]),
          JSValue.taken(given[9]),
          JSValue.taken(given[10]),
          f64Taken(given[11]),
          f64Taken(given[12]),
          f64Taken(given[13]),
          boolTaken(given[14]),
          JSValue.taken(given[15]),
          JSValue.taken(given[16]),
          JSValue.taken(given[17]),
          u8Taken(given[18]),
          JSValue.taken(given[19]),
          externBytesTaken(given[20]),
        ),
      );
    case 20:
      return jsValueAny(Bun__Bindgen__PostgresSQLConnectionPrototype__close(global, addressOf(given[0])));
    case 21:
      return jsValueAny(Bun__Bindgen__PostgresSQLConnectionPrototype__flush(global, addressOf(given[0])));
    case 22:
      return jsValueAny(Bun__Bindgen__PostgresSQLConnectionPrototype__hold(global, addressOf(given[0])));
    case 23:
      return jsValueAny(Bun__Bindgen__PostgresSQLConnectionPrototypeGetter__inTransaction(global, addressOf(given[0])));
    case 24:
      return jsValueAny(Bun__Bindgen__PostgresSQLConnectionPrototype__ref(global, addressOf(given[0])));
    case 25:
      return jsValueAny(Bun__Bindgen__PostgresSQLConnectionPrototypeGetter__sasl(global, addressOf(given[0])));
    case 26:
      return jsValueAny(Bun__Bindgen__PostgresSQLConnectionPrototype__unhold(global, addressOf(given[0])));
    case 27:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__cancel(global, addressOf(given[0])));
    case 28:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__copyDone(global, addressOf(given[0])));
    case 29:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__copyFail(global, addressOf(given[0]), externBytesTaken(given[1])));
    case 30:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__copyResume(global, addressOf(given[0])));
    case 31:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__copyWrite(global, addressOf(given[0]), JSValue.taken(given[1])));
    default:
      return undefined;
  }
}

function call15(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  "use gates";
  switch (number) {
    case 0:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__describeResult(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 1:
      return jsValueAny(
        Bun__Bindgen__PostgresSQLQueryPrototype__run(global, addressOf(given[0]), addressOf(given[1]), JSValue.taken(given[2])),
      );
    case 2:
      return jsValueAny(
        Bun__Bindgen__PostgresSQLQueryPrototype__setCopy(global, addressOf(given[0]), JSValue.taken(given[1]), boolTaken(given[2])),
      );
    case 3:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__setMode(global, addressOf(given[0]), JSValue.taken(given[1])));
    case 4:
      return jsValueAny(Bun__Bindgen__PostgresSQLQueryPrototype__setPendingValue(global, addressOf(given[0]), JSValue.taken(given[1])));
    default:
      return undefined;
  }
}

export function madeCall(global: true | null, number: usize, given: Lasting<Any[]>): Any {
  switch (Math.trunc(number / 32)) {
    case 0:
      return call0(global, number % 32, given);
    case 1:
      return call1(global, number % 32, given);
    case 2:
      return call2(global, number % 32, given);
    case 3:
      return call3(global, number % 32, given);
    case 4:
      return call4(global, number % 32, given);
    case 5:
      return call5(global, number % 32, given);
    case 6:
      return call6(global, number % 32, given);
    case 7:
      return call7(global, number % 32, given);
    case 8:
      return call8(global, number % 32, given);
    case 9:
      return call9(global, number % 32, given);
    case 10:
      return call10(global, number % 32, given);
    case 11:
      return call11(global, number % 32, given);
    case 12:
      return call12(global, number % 32, given);
    case 13:
      return call13(global, number % 32, given);
    case 14:
      return call14(global, number % 32, given);
    case 15:
      return call15(global, number % 32, given);
    default:
      return undefined;
  }
}
