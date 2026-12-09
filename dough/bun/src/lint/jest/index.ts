"use on demand";
"use among threads";
import { Vec } from "../../../rust/vec.ts";
import type { Name } from "../ast/name.ts";
import "./jest.ts";
import "./jest-expect.ts";
import "./jest-hooks.ts";
import "./jest-mocks.ts";
import "./jest-tests.ts";
import { NoConfusingSetTimeout } from "./rules/jest-no-confusing-set-timeout.ts";
import { NoDeprecatedFunctions } from "./rules/jest-no-deprecated-functions.ts";
import { NoDoneCallback } from "./rules/jest-no-done-callback.ts";
import { NoExport } from "./rules/jest-no-export.ts";
import { NoInterpolationInSnapshots } from "./rules/jest-no-interpolation-in-snapshots.ts";
import { NoJasmineGlobals } from "./rules/jest-no-jasmine-globals.ts";
import { NoUntypedMockFactory } from "./rules/jest-no-untyped-mock-factory.ts";
import { PreferEndingWithAnExpect } from "./rules/jest-prefer-ending-with-an-expect.ts";
import { PreferImportingJestGlobals } from "./rules/jest-prefer-importing-jest-globals.ts";
import { PreferJestMocked } from "./rules/jest-prefer-jest-mocked.ts";
import { PreferToHaveBeenCalled } from "./rules/jest-prefer-to-have-been-called.ts";
import { ConsistentEachFor } from "./rules/vitest-consistent-each-for.ts";
import { ConsistentTestFilename } from "./rules/vitest-consistent-test-filename.ts";
import { ConsistentVitestVi } from "./rules/vitest-consistent-vitest-vi.ts";
import { HoistedApisOnTop } from "./rules/vitest-hoisted-apis-on-top.ts";
import { NoConditionalTests } from "./rules/vitest-no-conditional-tests.ts";
import { NoImportNodeTest } from "./rules/vitest-no-import-node-test.ts";
import { NoImportingVitestGlobals } from "./rules/vitest-no-importing-vitest-globals.ts";
import { PreferCalledExactlyOnceWith } from "./rules/vitest-prefer-called-exactly-once-with.ts";
import { PreferCalledOnce } from "./rules/vitest-prefer-called-once.ts";
import { PreferCalledTimes } from "./rules/vitest-prefer-called-times.ts";
import { PreferDescribeFunctionTitle } from "./rules/vitest-prefer-describe-function-title.ts";
import { PreferExpectTypeOf } from "./rules/vitest-prefer-expect-type-of.ts";
import { PreferImportInMock } from "./rules/vitest-prefer-import-in-mock.ts";
import { PreferImportingVitestGlobals } from "./rules/vitest-prefer-importing-vitest-globals.ts";
import { PreferStrictBooleanMatchers } from "./rules/vitest-prefer-strict-boolean-matchers.ts";
import { PreferToBeObject } from "./rules/vitest-prefer-to-be-object.ts";
import { RequireAwaitedExpectPoll } from "./rules/vitest-require-awaited-expect-poll.ts";
import { RequireLocalTestContextForConcurrentSnapshots } from "./rules/vitest-require-local-test-context-for-concurrent-snapshots.ts";
import { RequireMockTypeParameters } from "./rules/vitest-require-mock-type-parameters.ts";
import { RequireTestTimeout } from "./rules/vitest-require-test-timeout.ts";
import { WarnTodo } from "./rules/vitest-warn-todo.ts";
import type { RuleEntry } from "../runner.ts";
import { RuleMadeBy, RuleOf } from "../../model/lint/runner.ts";
import { ConsistentTestIt } from "./rules/jest-consistent-test-it.ts";
import { MaxExpects } from "./rules/jest-max-expects.ts";
import { MaxNestedDescribe } from "./rules/jest-max-nested-describe.ts";
import { NoAliasMethods } from "./rules/jest-no-alias-methods.ts";
import { NoCommentedOutTests } from "./rules/jest-no-commented-out-tests.ts";
import { NoConditionalExpect } from "./rules/jest-no-conditional-expect.ts";
import { NoConditionalInTest } from "./rules/jest-no-conditional-in-test.ts";
import { NoDisabledTests } from "./rules/jest-no-disabled-tests.ts";
import { NoDuplicateHooks } from "./rules/jest-no-duplicate-hooks.ts";
import { NoHooks } from "./rules/jest-no-hooks.ts";
import { NoIdenticalTitle } from "./rules/jest-no-identical-title.ts";
import { NoLargeSnapshots } from "./rules/jest-no-large-snapshots.ts";
import { NoMocksImport } from "./rules/jest-no-mocks-import.ts";
import { NoRestrictedJestMethods } from "./rules/jest-no-restricted-jest-methods.ts";
import { NoRestrictedMatchers } from "./rules/jest-no-restricted-matchers.ts";
import { NoStandaloneExpect } from "./rules/jest-no-standalone-expect.ts";
import { NoTestPrefixes } from "./rules/jest-no-test-prefixes.ts";
import { NoTestReturnStatement } from "./rules/jest-no-test-return-statement.ts";
import { NoUnneededAsyncExpectFunction } from "./rules/jest-no-unneeded-async-expect-function.ts";
import { PaddingAroundAfterAllBlocks } from "./rules/jest-padding-around-after-all-blocks.ts";
import { PaddingAroundTestBlocks } from "./rules/jest-padding-around-test-blocks.ts";
import { PreferCalledWith } from "./rules/jest-prefer-called-with.ts";
import { PreferComparisonMatcher } from "./rules/jest-prefer-comparison-matcher.ts";
import { PreferEach } from "./rules/jest-prefer-each.ts";
import { PreferExpectAssertions } from "./rules/jest-prefer-expect-assertions.ts";
import { PreferExpectResolves } from "./rules/jest-prefer-expect-resolves.ts";
import { PreferHooksInOrder } from "./rules/jest-prefer-hooks-in-order.ts";
import { PreferLowercaseTitle } from "./rules/jest-prefer-lowercase-title.ts";
import { PreferSnapshotHint } from "./rules/jest-prefer-snapshot-hint.ts";
import { PreferStrictEqual } from "./rules/jest-prefer-strict-equal.ts";
import { PreferToBe } from "./rules/jest-prefer-to-be.ts";
import { PreferToBeFalsy } from "./rules/vitest-prefer-to-be-falsy.ts";
import { PreferTodo } from "./rules/jest-prefer-todo.ts";
import { RequireToThrowMessage } from "./rules/jest-require-to-throw-message.ts";
import { RequireTopLevelDescribe } from "./rules/jest-require-top-level-describe.ts";
import { ValidDescribeCallback } from "./rules/jest-valid-describe-callback.ts";
import { ValidExpect } from "./rules/jest-valid-expect.ts";
import { ValidTitle } from "./rules/jest-valid-title.ts";
import { ExpectExpect } from "./rules/jest-expect-expect.ts";
import { NoFocusedTests } from "./rules/jest-no-focused-tests.ts";
import { PreferEqualityMatcher } from "./rules/jest-prefer-equality-matcher.ts";
import { PreferHooksOnTop } from "./rules/jest-prefer-hooks-on-top.ts";
import { PreferMockPromiseShorthand } from "./rules/jest-prefer-mock-promise-shorthand.ts";
import { PreferMockReturnShorthand } from "./rules/jest-prefer-mock-return-shorthand.ts";
import { PreferSpyOn } from "./rules/jest-prefer-spy-on.ts";
import { PreferToContain } from "./rules/jest-prefer-to-contain.ts";
import { PreferToHaveLength } from "./rules/jest-prefer-to-have-length.ts";
import { RequireHook } from "./rules/jest-require-hook.ts";
import { ValidExpectInPromise } from "./rules/jest-valid-expect-in-promise.ts";
import { PreferToHaveBeenCalledTimes } from "./rules/jest-prefer-to-have-been-called-times.ts";

/** Sorted by name. */
export const RULES: Lasting<RuleEntry[]> = [
  new RuleMadeBy(ConsistentTestFilename.META(2), ConsistentTestFilename.ON, it => ConsistentTestFilename.new(it, 2)),
  new RuleMadeBy(ConsistentTestIt.META(2), ConsistentTestIt.ON, it => ConsistentTestIt.new(it, 2)),
  new RuleMadeBy(ExpectExpect.META(2), ExpectExpect.ON, it => ExpectExpect.new(it, 2)),
  new RuleMadeBy(MaxExpects.META(2), MaxExpects.ON, it => MaxExpects.new(it, 2)),
  new RuleMadeBy(MaxNestedDescribe.META(2), MaxNestedDescribe.ON, it => MaxNestedDescribe.new(it, 2)),
  new RuleMadeBy(NoAliasMethods.META(2), NoAliasMethods.ON, it => NoAliasMethods.new(it, 2)),
  new RuleMadeBy(NoCommentedOutTests.META(2), NoCommentedOutTests.ON, it => NoCommentedOutTests.new(it, 2)),
  new RuleMadeBy(NoConditionalExpect.META(2), NoConditionalExpect.ON, it => NoConditionalExpect.new(it, 2)),
  new RuleMadeBy(NoConditionalInTest.META(2), NoConditionalInTest.ON, it => NoConditionalInTest.new(it, 2)),
  new RuleMadeBy(NoConditionalTests.META(2), NoConditionalTests.ON, it => NoConditionalTests.new(it, 2)),
  new RuleMadeBy(NoDisabledTests.META(2), NoDisabledTests.ON, it => NoDisabledTests.new(it, 2)),
  new RuleMadeBy(NoDoneCallback.META(2), NoDoneCallback.ON, it => NoDoneCallback.new(it, 2)),
  new RuleMadeBy(NoDuplicateHooks.META(2), NoDuplicateHooks.ON, it => NoDuplicateHooks.new(it, 2)),
  new RuleMadeBy(NoExport.META(2), NoExport.ON, it => NoExport.new(it, 2)),
  new RuleMadeBy(NoFocusedTests.META(2), NoFocusedTests.ON, it => NoFocusedTests.new(it, 2)),
  new RuleMadeBy(NoHooks.META(2), NoHooks.ON, it => NoHooks.new(it, 2)),
  new RuleMadeBy(NoIdenticalTitle.META(2), NoIdenticalTitle.ON, it => NoIdenticalTitle.new(it, 2)),
  new RuleMadeBy(NoInterpolationInSnapshots.META(2), NoInterpolationInSnapshots.ON, it => NoInterpolationInSnapshots.new(it, 2)),
  new RuleMadeBy(NoLargeSnapshots.META(2), NoLargeSnapshots.ON, it => NoLargeSnapshots.new(it, 2)),
  new RuleMadeBy(NoRestrictedJestMethods.META(2), NoRestrictedJestMethods.ON, it => NoRestrictedJestMethods.new(it, 2)),
  new RuleMadeBy(NoRestrictedMatchers.META(2), NoRestrictedMatchers.ON, it => NoRestrictedMatchers.new(it, 2)),
  new RuleMadeBy(NoStandaloneExpect.META(2), NoStandaloneExpect.ON, it => NoStandaloneExpect.new(it, 2)),
  new RuleMadeBy(NoTestPrefixes.META(2), NoTestPrefixes.ON, it => NoTestPrefixes.new(it, 2)),
  new RuleMadeBy(NoTestReturnStatement.META(2), NoTestReturnStatement.ON, it => NoTestReturnStatement.new(it, 2)),
  new RuleMadeBy(NoUnneededAsyncExpectFunction.META(2), NoUnneededAsyncExpectFunction.ON, it => NoUnneededAsyncExpectFunction.new(it, 2)),
  new RuleMadeBy(PaddingAroundAfterAllBlocks.META(2), PaddingAroundAfterAllBlocks.ON, it => PaddingAroundAfterAllBlocks.new(it, 2)),
  new RuleMadeBy(PaddingAroundTestBlocks.META(2), PaddingAroundTestBlocks.ON, it => PaddingAroundTestBlocks.new(it, 2)),
  new RuleMadeBy(PreferCalledOnce.META(2), PreferCalledOnce.ON, it => PreferCalledOnce.new(it, 2)),
  new RuleMadeBy(PreferCalledTimes.META(2), PreferCalledTimes.ON, it => PreferCalledTimes.new(it, 2)),
  new RuleMadeBy(PreferCalledWith.META(2), PreferCalledWith.ON, it => PreferCalledWith.new(it, 2)),
  new RuleMadeBy(PreferComparisonMatcher.META(2), PreferComparisonMatcher.ON, it => PreferComparisonMatcher.new(it, 2)),
  new RuleMadeBy(PreferDescribeFunctionTitle.META(2), PreferDescribeFunctionTitle.ON, it => PreferDescribeFunctionTitle.new(it, 2)),
  new RuleMadeBy(PreferEach.META(2), PreferEach.ON, it => PreferEach.new(it, 2)),
  new RuleMadeBy(PreferEndingWithAnExpect.META(2), PreferEndingWithAnExpect.ON, it => PreferEndingWithAnExpect.new(it, 2)),
  new RuleMadeBy(PreferEqualityMatcher.META(2), PreferEqualityMatcher.ON, it => PreferEqualityMatcher.new(it, 2)),
  new RuleMadeBy(PreferExpectAssertions.META(2), PreferExpectAssertions.ON, it => PreferExpectAssertions.new(it, 2)),
  new RuleMadeBy(PreferExpectResolves.META(2), PreferExpectResolves.ON, it => PreferExpectResolves.new(it, 2)),
  new RuleMadeBy(PreferExpectTypeOf.META(2), PreferExpectTypeOf.ON, it => PreferExpectTypeOf.new(it, 2)),
  new RuleMadeBy(PreferHooksInOrder.META(2), PreferHooksInOrder.ON, it => PreferHooksInOrder.new(it, 2)),
  new RuleMadeBy(PreferHooksOnTop.META(2), PreferHooksOnTop.ON, it => PreferHooksOnTop.new(it, 2)),
  new RuleMadeBy(PreferLowercaseTitle.META(2), PreferLowercaseTitle.ON, it => PreferLowercaseTitle.new(it, 2)),
  new RuleMadeBy(PreferMockPromiseShorthand.META(2), PreferMockPromiseShorthand.ON, it => PreferMockPromiseShorthand.new(it, 2)),
  new RuleMadeBy(PreferMockReturnShorthand.META(2), PreferMockReturnShorthand.ON, it => PreferMockReturnShorthand.new(it, 2)),
  new RuleMadeBy(PreferSnapshotHint.META(2), PreferSnapshotHint.ON, it => PreferSnapshotHint.new(it, 2)),
  new RuleMadeBy(PreferSpyOn.META(2), PreferSpyOn.ON, it => PreferSpyOn.new(it, 2)),
  new RuleMadeBy(PreferStrictBooleanMatchers.META(2), PreferStrictBooleanMatchers.ON, it => PreferStrictBooleanMatchers.new(it, 2)),
  new RuleMadeBy(PreferStrictEqual.META(2), PreferStrictEqual.ON, it => PreferStrictEqual.new(it, 2)),
  new RuleMadeBy(PreferToBe.META(2), PreferToBe.ON, it => PreferToBe.new(it, 2)),
  new RuleMadeBy(PreferToBeFalsy.META(2, false), PreferToBeFalsy.ON, it => PreferToBeFalsy.new(it, 2, false)),
  new RuleMadeBy(PreferToBeFalsy.META(2, true), PreferToBeFalsy.ON, it => PreferToBeFalsy.new(it, 2, true)),
  new RuleMadeBy(PreferToContain.META(2), PreferToContain.ON, it => PreferToContain.new(it, 2)),
  new RuleMadeBy(PreferToHaveBeenCalled.META(2), PreferToHaveBeenCalled.ON, it => PreferToHaveBeenCalled.new(it, 2)),
  new RuleMadeBy(PreferToHaveBeenCalledTimes.META(2), PreferToHaveBeenCalledTimes.ON, it => PreferToHaveBeenCalledTimes.new(it, 2)),
  new RuleMadeBy(PreferToHaveLength.META(2), PreferToHaveLength.ON, it => PreferToHaveLength.new(it, 2)),
  new RuleMadeBy(PreferTodo.META(2), PreferTodo.ON, it => PreferTodo.new(it, 2)),
  new RuleMadeBy(RequireHook.META(2), RequireHook.ON, it => RequireHook.new(it, 2)),
  new RuleMadeBy(RequireMockTypeParameters.META(2), RequireMockTypeParameters.ON, it => RequireMockTypeParameters.new(it, 2)),
  new RuleMadeBy(RequireTestTimeout.META(2), RequireTestTimeout.ON, it => RequireTestTimeout.new(it, 2)),
  new RuleMadeBy(RequireToThrowMessage.META(2), RequireToThrowMessage.ON, it => RequireToThrowMessage.new(it, 2)),
  new RuleMadeBy(RequireTopLevelDescribe.META(2), RequireTopLevelDescribe.ON, it => RequireTopLevelDescribe.new(it, 2)),
  new RuleMadeBy(ValidDescribeCallback.META(2), ValidDescribeCallback.ON, it => ValidDescribeCallback.new(it, 2)),
  new RuleMadeBy(ValidExpect.META(2), ValidExpect.ON, it => ValidExpect.new(it, 2)),
  new RuleMadeBy(ValidExpectInPromise.META(2), ValidExpectInPromise.ON, it => ValidExpectInPromise.new(it, 2)),
  new RuleMadeBy(ValidTitle.META(2), ValidTitle.ON, it => ValidTitle.new(it, 2)),
  new RuleMadeBy(WarnTodo.META(2), WarnTodo.ON, it => WarnTodo.new(it, 2)),
  new RuleMadeBy(ConsistentTestIt.META(0), ConsistentTestIt.ON, it => ConsistentTestIt.new(it, 0)),
  new RuleMadeBy(ExpectExpect.META(0), ExpectExpect.ON, it => ExpectExpect.new(it, 0)),
  new RuleMadeBy(MaxExpects.META(0), MaxExpects.ON, it => MaxExpects.new(it, 0)),
  new RuleMadeBy(MaxNestedDescribe.META(0), MaxNestedDescribe.ON, it => MaxNestedDescribe.new(it, 0)),
  new RuleMadeBy(NoAliasMethods.META(0), NoAliasMethods.ON, it => NoAliasMethods.new(it, 0)),
  new RuleMadeBy(NoCommentedOutTests.META(0), NoCommentedOutTests.ON, it => NoCommentedOutTests.new(it, 0)),
  new RuleMadeBy(NoConditionalExpect.META(0), NoConditionalExpect.ON, it => NoConditionalExpect.new(it, 0)),
  new RuleMadeBy(NoConditionalInTest.META(0), NoConditionalInTest.ON, it => NoConditionalInTest.new(it, 0)),
  new RuleOf(NoConfusingSetTimeout),
  new RuleOf<typeof NoDeprecatedFunctions, Pinned<Vec<Name>>>(NoDeprecatedFunctions),
  new RuleMadeBy(NoDisabledTests.META(0), NoDisabledTests.ON, it => NoDisabledTests.new(it, 0)),
  new RuleMadeBy(NoDoneCallback.META(0), NoDoneCallback.ON, it => NoDoneCallback.new(it, 0)),
  new RuleMadeBy(NoDuplicateHooks.META(0), NoDuplicateHooks.ON, it => NoDuplicateHooks.new(it, 0)),
  new RuleMadeBy(NoExport.META(0), NoExport.ON, it => NoExport.new(it, 0)),
  new RuleMadeBy(NoFocusedTests.META(0), NoFocusedTests.ON, it => NoFocusedTests.new(it, 0)),
  new RuleMadeBy(NoHooks.META(0), NoHooks.ON, it => NoHooks.new(it, 0)),
  new RuleMadeBy(NoIdenticalTitle.META(0), NoIdenticalTitle.ON, it => NoIdenticalTitle.new(it, 0)),
  new RuleMadeBy(NoInterpolationInSnapshots.META(0), NoInterpolationInSnapshots.ON, it => NoInterpolationInSnapshots.new(it, 0)),
  new RuleOf(NoJasmineGlobals),
  new RuleMadeBy(NoLargeSnapshots.META(0), NoLargeSnapshots.ON, it => NoLargeSnapshots.new(it, 0)),
  new RuleMadeBy(NoMocksImport.META(0), NoMocksImport.ON, it => NoMocksImport.new(it, 0)),
  new RuleMadeBy(NoRestrictedJestMethods.META(0), NoRestrictedJestMethods.ON, it => NoRestrictedJestMethods.new(it, 0)),
  new RuleMadeBy(NoRestrictedMatchers.META(0), NoRestrictedMatchers.ON, it => NoRestrictedMatchers.new(it, 0)),
  new RuleMadeBy(NoStandaloneExpect.META(0), NoStandaloneExpect.ON, it => NoStandaloneExpect.new(it, 0)),
  new RuleMadeBy(NoTestPrefixes.META(0), NoTestPrefixes.ON, it => NoTestPrefixes.new(it, 0)),
  new RuleMadeBy(NoTestReturnStatement.META(0), NoTestReturnStatement.ON, it => NoTestReturnStatement.new(it, 0)),
  new RuleMadeBy(NoUnneededAsyncExpectFunction.META(0), NoUnneededAsyncExpectFunction.ON, it => NoUnneededAsyncExpectFunction.new(it, 0)),
  new RuleOf(NoUntypedMockFactory),
  new RuleMadeBy(PaddingAroundAfterAllBlocks.META(0), PaddingAroundAfterAllBlocks.ON, it => PaddingAroundAfterAllBlocks.new(it, 0)),
  new RuleMadeBy(PaddingAroundTestBlocks.META(0), PaddingAroundTestBlocks.ON, it => PaddingAroundTestBlocks.new(it, 0)),
  new RuleMadeBy(PreferCalledWith.META(0), PreferCalledWith.ON, it => PreferCalledWith.new(it, 0)),
  new RuleMadeBy(PreferComparisonMatcher.META(0), PreferComparisonMatcher.ON, it => PreferComparisonMatcher.new(it, 0)),
  new RuleMadeBy(PreferEach.META(0), PreferEach.ON, it => PreferEach.new(it, 0)),
  new RuleMadeBy(PreferEndingWithAnExpect.META(0), PreferEndingWithAnExpect.ON, it => PreferEndingWithAnExpect.new(it, 0)),
  new RuleMadeBy(PreferEqualityMatcher.META(0), PreferEqualityMatcher.ON, it => PreferEqualityMatcher.new(it, 0)),
  new RuleMadeBy(PreferExpectAssertions.META(0), PreferExpectAssertions.ON, it => PreferExpectAssertions.new(it, 0)),
  new RuleMadeBy(PreferExpectResolves.META(0), PreferExpectResolves.ON, it => PreferExpectResolves.new(it, 0)),
  new RuleMadeBy(PreferHooksInOrder.META(0), PreferHooksInOrder.ON, it => PreferHooksInOrder.new(it, 0)),
  new RuleMadeBy(PreferHooksOnTop.META(0), PreferHooksOnTop.ON, it => PreferHooksOnTop.new(it, 0)),
  new RuleOf<typeof PreferImportingJestGlobals, true, Pinned<PreferImportingJestGlobals>>(PreferImportingJestGlobals),
  new RuleOf(PreferJestMocked),
  new RuleMadeBy(PreferLowercaseTitle.META(0), PreferLowercaseTitle.ON, it => PreferLowercaseTitle.new(it, 0)),
  new RuleMadeBy(PreferMockPromiseShorthand.META(0), PreferMockPromiseShorthand.ON, it => PreferMockPromiseShorthand.new(it, 0)),
  new RuleMadeBy(PreferMockReturnShorthand.META(0), PreferMockReturnShorthand.ON, it => PreferMockReturnShorthand.new(it, 0)),
  new RuleMadeBy(PreferSnapshotHint.META(0), PreferSnapshotHint.ON, it => PreferSnapshotHint.new(it, 0)),
  new RuleMadeBy(PreferSpyOn.META(0), PreferSpyOn.ON, it => PreferSpyOn.new(it, 0)),
  new RuleMadeBy(PreferStrictEqual.META(0), PreferStrictEqual.ON, it => PreferStrictEqual.new(it, 0)),
  new RuleMadeBy(PreferToBe.META(0), PreferToBe.ON, it => PreferToBe.new(it, 0)),
  new RuleMadeBy(PreferToContain.META(0), PreferToContain.ON, it => PreferToContain.new(it, 0)),
  new RuleMadeBy(PreferToHaveBeenCalled.META(0), PreferToHaveBeenCalled.ON, it => PreferToHaveBeenCalled.new(it, 0)),
  new RuleMadeBy(PreferToHaveBeenCalledTimes.META(0), PreferToHaveBeenCalledTimes.ON, it => PreferToHaveBeenCalledTimes.new(it, 0)),
  new RuleMadeBy(PreferToHaveLength.META(0), PreferToHaveLength.ON, it => PreferToHaveLength.new(it, 0)),
  new RuleMadeBy(PreferTodo.META(0), PreferTodo.ON, it => PreferTodo.new(it, 0)),
  new RuleMadeBy(RequireHook.META(0), RequireHook.ON, it => RequireHook.new(it, 0)),
  new RuleMadeBy(RequireToThrowMessage.META(0), RequireToThrowMessage.ON, it => RequireToThrowMessage.new(it, 0)),
  new RuleMadeBy(RequireTopLevelDescribe.META(0), RequireTopLevelDescribe.ON, it => RequireTopLevelDescribe.new(it, 0)),
  new RuleMadeBy(ValidDescribeCallback.META(0), ValidDescribeCallback.ON, it => ValidDescribeCallback.new(it, 0)),
  new RuleMadeBy(ValidExpect.META(0), ValidExpect.ON, it => ValidExpect.new(it, 0)),
  new RuleMadeBy(ValidExpectInPromise.META(0), ValidExpectInPromise.ON, it => ValidExpectInPromise.new(it, 0)),
  new RuleMadeBy(ValidTitle.META(0), ValidTitle.ON, it => ValidTitle.new(it, 0)),
  new RuleOf(ConsistentEachFor),
  new RuleMadeBy(ConsistentTestFilename.META(1), ConsistentTestFilename.ON, it => ConsistentTestFilename.new(it, 1)),
  new RuleMadeBy(ConsistentTestIt.META(1), ConsistentTestIt.ON, it => ConsistentTestIt.new(it, 1)),
  new RuleOf<typeof ConsistentVitestVi, Name>(ConsistentVitestVi),
  new RuleMadeBy(ExpectExpect.META(1), ExpectExpect.ON, it => ExpectExpect.new(it, 1)),
  new RuleOf(HoistedApisOnTop),
  new RuleMadeBy(MaxExpects.META(1), MaxExpects.ON, it => MaxExpects.new(it, 1)),
  new RuleMadeBy(MaxNestedDescribe.META(1), MaxNestedDescribe.ON, it => MaxNestedDescribe.new(it, 1)),
  new RuleMadeBy(NoAliasMethods.META(1), NoAliasMethods.ON, it => NoAliasMethods.new(it, 1)),
  new RuleMadeBy(NoCommentedOutTests.META(1), NoCommentedOutTests.ON, it => NoCommentedOutTests.new(it, 1)),
  new RuleMadeBy(NoConditionalExpect.META(1), NoConditionalExpect.ON, it => NoConditionalExpect.new(it, 1)),
  new RuleMadeBy(NoConditionalInTest.META(1), NoConditionalInTest.ON, it => NoConditionalInTest.new(it, 1)),
  new RuleMadeBy(NoConditionalTests.META(1), NoConditionalTests.ON, it => NoConditionalTests.new(it, 1)),
  new RuleMadeBy(NoDisabledTests.META(1), NoDisabledTests.ON, it => NoDisabledTests.new(it, 1)),
  new RuleMadeBy(NoDuplicateHooks.META(1), NoDuplicateHooks.ON, it => NoDuplicateHooks.new(it, 1)),
  new RuleMadeBy(NoFocusedTests.META(1), NoFocusedTests.ON, it => NoFocusedTests.new(it, 1)),
  new RuleMadeBy(NoHooks.META(1), NoHooks.ON, it => NoHooks.new(it, 1)),
  new RuleMadeBy(NoIdenticalTitle.META(1), NoIdenticalTitle.ON, it => NoIdenticalTitle.new(it, 1)),
  new RuleOf(NoImportNodeTest),
  new RuleOf(NoImportingVitestGlobals),
  new RuleMadeBy(NoInterpolationInSnapshots.META(1), NoInterpolationInSnapshots.ON, it => NoInterpolationInSnapshots.new(it, 1)),
  new RuleMadeBy(NoLargeSnapshots.META(1), NoLargeSnapshots.ON, it => NoLargeSnapshots.new(it, 1)),
  new RuleMadeBy(NoMocksImport.META(1), NoMocksImport.ON, it => NoMocksImport.new(it, 1)),
  new RuleMadeBy(NoRestrictedMatchers.META(1), NoRestrictedMatchers.ON, it => NoRestrictedMatchers.new(it, 1)),
  new RuleMadeBy(NoRestrictedJestMethods.META(1), NoRestrictedJestMethods.ON, it => NoRestrictedJestMethods.new(it, 1)),
  new RuleMadeBy(NoStandaloneExpect.META(1), NoStandaloneExpect.ON, it => NoStandaloneExpect.new(it, 1)),
  new RuleMadeBy(NoTestPrefixes.META(1), NoTestPrefixes.ON, it => NoTestPrefixes.new(it, 1)),
  new RuleMadeBy(NoTestReturnStatement.META(1), NoTestReturnStatement.ON, it => NoTestReturnStatement.new(it, 1)),
  new RuleMadeBy(NoUnneededAsyncExpectFunction.META(1), NoUnneededAsyncExpectFunction.ON, it => NoUnneededAsyncExpectFunction.new(it, 1)),
  new RuleMadeBy(PaddingAroundAfterAllBlocks.META(1), PaddingAroundAfterAllBlocks.ON, it => PaddingAroundAfterAllBlocks.new(it, 1)),
  new RuleMadeBy(PaddingAroundTestBlocks.META(1), PaddingAroundTestBlocks.ON, it => PaddingAroundTestBlocks.new(it, 1)),
  new RuleOf(PreferCalledExactlyOnceWith),
  new RuleMadeBy(PreferCalledOnce.META(1), PreferCalledOnce.ON, it => PreferCalledOnce.new(it, 1)),
  new RuleMadeBy(PreferCalledTimes.META(1), PreferCalledTimes.ON, it => PreferCalledTimes.new(it, 1)),
  new RuleMadeBy(PreferCalledWith.META(1), PreferCalledWith.ON, it => PreferCalledWith.new(it, 1)),
  new RuleMadeBy(PreferComparisonMatcher.META(1), PreferComparisonMatcher.ON, it => PreferComparisonMatcher.new(it, 1)),
  new RuleMadeBy(PreferDescribeFunctionTitle.META(1), PreferDescribeFunctionTitle.ON, it => PreferDescribeFunctionTitle.new(it, 1)),
  new RuleMadeBy(PreferEach.META(1), PreferEach.ON, it => PreferEach.new(it, 1)),
  new RuleMadeBy(PreferEqualityMatcher.META(1), PreferEqualityMatcher.ON, it => PreferEqualityMatcher.new(it, 1)),
  new RuleMadeBy(PreferExpectAssertions.META(1), PreferExpectAssertions.ON, it => PreferExpectAssertions.new(it, 1)),
  new RuleMadeBy(PreferExpectResolves.META(1), PreferExpectResolves.ON, it => PreferExpectResolves.new(it, 1)),
  new RuleMadeBy(PreferExpectTypeOf.META(1), PreferExpectTypeOf.ON, it => PreferExpectTypeOf.new(it, 1)),
  new RuleMadeBy(PreferHooksInOrder.META(1), PreferHooksInOrder.ON, it => PreferHooksInOrder.new(it, 1)),
  new RuleMadeBy(PreferHooksOnTop.META(1), PreferHooksOnTop.ON, it => PreferHooksOnTop.new(it, 1)),
  new RuleOf(PreferImportInMock),
  new RuleOf(PreferImportingVitestGlobals),
  new RuleMadeBy(PreferLowercaseTitle.META(1), PreferLowercaseTitle.ON, it => PreferLowercaseTitle.new(it, 1)),
  new RuleMadeBy(PreferMockPromiseShorthand.META(1), PreferMockPromiseShorthand.ON, it => PreferMockPromiseShorthand.new(it, 1)),
  new RuleMadeBy(PreferMockReturnShorthand.META(1), PreferMockReturnShorthand.ON, it => PreferMockReturnShorthand.new(it, 1)),
  new RuleMadeBy(PreferSnapshotHint.META(1), PreferSnapshotHint.ON, it => PreferSnapshotHint.new(it, 1)),
  new RuleMadeBy(PreferSpyOn.META(1), PreferSpyOn.ON, it => PreferSpyOn.new(it, 1)),
  new RuleMadeBy(PreferStrictBooleanMatchers.META(1), PreferStrictBooleanMatchers.ON, it => PreferStrictBooleanMatchers.new(it, 1)),
  new RuleMadeBy(PreferStrictEqual.META(1), PreferStrictEqual.ON, it => PreferStrictEqual.new(it, 1)),
  new RuleMadeBy(PreferToBe.META(1), PreferToBe.ON, it => PreferToBe.new(it, 1)),
  new RuleMadeBy(PreferToBeFalsy.META(1, false), PreferToBeFalsy.ON, it => PreferToBeFalsy.new(it, 1, false)),
  new RuleOf(PreferToBeObject),
  new RuleMadeBy(PreferToBeFalsy.META(1, true), PreferToBeFalsy.ON, it => PreferToBeFalsy.new(it, 1, true)),
  new RuleMadeBy(PreferToContain.META(1), PreferToContain.ON, it => PreferToContain.new(it, 1)),
  new RuleMadeBy(PreferToHaveBeenCalledTimes.META(1), PreferToHaveBeenCalledTimes.ON, it => PreferToHaveBeenCalledTimes.new(it, 1)),
  new RuleMadeBy(PreferToHaveLength.META(1), PreferToHaveLength.ON, it => PreferToHaveLength.new(it, 1)),
  new RuleMadeBy(PreferTodo.META(1), PreferTodo.ON, it => PreferTodo.new(it, 1)),
  new RuleOf(RequireAwaitedExpectPoll),
  new RuleMadeBy(RequireHook.META(1), RequireHook.ON, it => RequireHook.new(it, 1)),
  new RuleOf(RequireLocalTestContextForConcurrentSnapshots),
  new RuleMadeBy(RequireMockTypeParameters.META(1), RequireMockTypeParameters.ON, it => RequireMockTypeParameters.new(it, 1)),
  new RuleMadeBy(RequireTestTimeout.META(1), RequireTestTimeout.ON, it => RequireTestTimeout.new(it, 1)),
  new RuleMadeBy(RequireToThrowMessage.META(1), RequireToThrowMessage.ON, it => RequireToThrowMessage.new(it, 1)),
  new RuleMadeBy(RequireTopLevelDescribe.META(1), RequireTopLevelDescribe.ON, it => RequireTopLevelDescribe.new(it, 1)),
  new RuleMadeBy(ValidDescribeCallback.META(1), ValidDescribeCallback.ON, it => ValidDescribeCallback.new(it, 1)),
  new RuleMadeBy(ValidExpect.META(1), ValidExpect.ON, it => ValidExpect.new(it, 1)),
  new RuleMadeBy(ValidExpectInPromise.META(1), ValidExpectInPromise.ON, it => ValidExpectInPromise.new(it, 1)),
  new RuleMadeBy(ValidTitle.META(1), ValidTitle.ON, it => ValidTitle.new(it, 1)),
  new RuleMadeBy(WarnTodo.META(1), WarnTodo.ON, it => WarnTodo.new(it, 1)),
];

// From src/lint/jest/lib.rs:
// oxlint's `jest` and `vitest` rules. Each is a port of the oxlint 1.87 rule of the same name, with the same options,
// messages and report positions. They're only available with an oxlint config.
// - https://github.com/oxc-project/oxc (Copyright VoidZero Inc. and contributors, MIT License)
// - which are ports of https://github.com/jest-community/eslint-plugin-jest (Copyright Jonathan Kim, MIT License) and
//   https://github.com/vitest-dev/eslint-plugin-vitest (Copyright Verite Mugabo, MIT License)
