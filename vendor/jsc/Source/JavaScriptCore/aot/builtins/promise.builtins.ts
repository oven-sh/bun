import * as b from "bun-builtins-table";

type Contents = Readonly<Record<string, b.TableType>>;

const promiseState = "PromiseState";
const operandCodeEffects = { capability: "js", throws: true, runsOnlyOperandCode: true } as const;
const pristinePromise = b.instance("Promise").pristine("Names");
const settledValue = b.slot("this", "value");
const settledReason = b.slot("this", "reason");
const valueOrHandlerResult = b.union(settledValue, b.callbackResult("onRejected"));
const eitherHandlerResult = b.union(b.callbackResult("onFulfilled"), b.callbackResult("onRejected"));
const contentsUpdate = [b.readsContents(), b.writesContents()];
const newPromiseHolding = (contents: Contents) => b.instance("Promise").holding(contents).fresh;
const newArrayOf = (elements: b.TableType) => b.instance("Array").holding({ element: elements }).fresh;

const requiresNew = {
  returns: b.never,
  capability: "none",
  throws: true,
  implementation: b.hostCall,
} satisfies b.FunctionField;

const otherReceiver = b.otherwiseConstructs("this", b.hostCall);

const chainedReaction = (settled: b.TableType) => [
  b.called({ afterwards: "TouchesOnlyWhatRowNames", times: "Later", this: b.undefined, args: [settled], result: "Stored", resultTo: b.resultSlot("value") }),
];
const escapingReaction = (settled: b.TableType) => [b.called({ afterwards: "TouchesOnlyWhatRowNames", times: "Later", this: b.undefined, args: [settled], result: "Escapes" })];

const pristineThen = (onFulfilled: b.TableType, onRejected: b.TableType, contents: Contents) =>
  ({
    ...operandCodeEffects,
    this: pristinePromise,
    args: { onFulfilled, onRejected },
    returns: newPromiseHolding(contents),
    uses: {
      this: contentsUpdate,
      onFulfilled: chainedReaction(settledValue),
      onRejected: chainedReaction(settledReason),
    },
    implementation: b.inline("PromiseThen"),
  }) satisfies b.FunctionField;

const pristineCatch = (onRejected: b.TableType, contents: Contents) =>
  ({
    ...operandCodeEffects,
    this: pristinePromise,
    args: { onRejected },
    returns: newPromiseHolding(contents),
    uses: { this: contentsUpdate, onRejected: chainedReaction(settledReason) },
    implementation: b.inline("PromiseCatch"),
  }) satisfies b.FunctionField;

const resolveImplementation = b.inline("PromiseResolve", { otherwise: b.hostCall });

const elementProtocols = [
  b.runsTransitively("Iterate", "Thenable", b.named("constructor")),
  b.contentsOfContentsOnlyStored,
];
const adoptedElement = b.settled("iterable");
const settlementRecord = b.union(
  b.ordinaryObjectOf("PromiseFulfilledResult"),
  b.ordinaryObjectOf("PromiseRejectedResult"),
).fresh;

const combinator = (feature: string, contents: Contents, ...iterableUses: readonly b.UseSpec[]) =>
  [
    {
      ...operandCodeEffects,
      args: { iterable: b.any },
      returns: newPromiseHolding(contents),
      uses: { this: b.inspected, iterable: [...elementProtocols, ...iterableUses] },
      requiresHolderAsThis: true,
      usesFeature: feature,
      implementation: b.hostCall,
    },
    otherReceiver,
  ] satisfies readonly b.FunctionField[];

// A keyed combinator reads the own enumerable properties of its operand, and takes each value as the others take an element.
const keyedCombinator = [
  {
    ...operandCodeEffects,
    args: { promises: b.any },
    returns: newPromiseHolding({ value: b.object }),
    uses: { this: b.inspected, promises: [b.everything] },
    requiresHolderAsThis: true,
    implementation: b.hostCall,
  },
  otherReceiver,
] satisfies readonly b.FunctionField[];

const disposalOf = (...disposed: readonly b.TableType[]) => [
  b.retained,
  b.called({ afterwards: "TouchesOnlyWhatRowNames", times: "Later", this: b.undefined, args: disposed, result: "Escapes" }),
];
const stackFunction = (name: string) => b.compiled("AsyncDisposableStackPrototype", name);
const fieldsOfNewStack = {
  state: b.state("InternalFields", b.int(0, 1)),
  capability: b.state("InternalFields", b.instance("Array").holding({ element: b.never }).fresh),
};

export default b.declarations(
  b.layout("PromiseCapability", {
    resolve: b.callable,
    reject: b.callable,
    promise: newPromiseHolding({ value: b.any, reason: b.any }),
  }),
  b.layout("PromiseFulfilledResult", { status: b.enumeration(["fulfilled"]), value: b.any }),
  b.layout("PromiseRejectedResult", { status: b.enumeration(["rejected"]), reason: b.any }),

  b.class("Promise", {
    jsType: "JSPromiseType",
    constructorCallee: "Function",
    constructorOnlyReadsPrototypeOfNewTarget: true,
    slots: { value: b.contents("Value", promiseState), reason: b.thrownValue(b.internalField(1, promiseState)) },
    lockedMembers: ["constructor", "prototype"],
    types: [b.viewType("Promise", "value"), b.viewType("PromiseLike", "value")],
    constructorTable: b.staticTable("runtime/JSPromiseConstructor.cpp", "promiseConstructorTable"),
    prototypeTable: b.staticTable("runtime/JSPromisePrototype.cpp", "promisePrototypeTable"),
    call: requiresNew,
    construct: {
      args: { executor: b.callable },
      returns: newPromiseHolding({ value: b.any, reason: b.any }),
      capability: "js",
      runsOnlyOperandCode: true,
      uses: { executor: [b.called({ afterwards: "TouchesOnlyWhatRowNames", times: "Once", this: b.undefined, args: [b.callable, b.callable], result: "Ignored" })] },
      implementation: b.compiled("PromiseConstructor", "Promise"),
    },
    static: {
      "@@species": {
        this: b.any,
        getter: b.operand("this"),
        capability: "none",
        uses: { this: b.inspected },
        implementation: b.hostCall,
      },
      all: combinator("PromiseAll", { value: newArrayOf(b.settled("iterable")) }),
      allKeyed: keyedCombinator,
      allSettled: combinator(
        "PromiseAllSettled",
        { value: newArrayOf(settlementRecord) },
        b.settledValuesStoredIn(b.nativeMemory),
      ),
      allSettledKeyed: keyedCombinator,
      any: combinator("PromiseAny", { value: adoptedElement }),
      race: combinator("PromiseRace", { value: adoptedElement }),
      reject: [
        {
          args: { reason: b.any.optional },
          returns: newPromiseHolding({ value: b.never }),
          capability: "heap",
          uses: { this: b.inspected, reason: [b.storedIn(b.resultSlot("reason")), b.retained] },
          writes: [promiseState],
          requiresHolderAsThis: true,
          privateAlias: true,
          implementation: b.hostCall,
        },
        otherReceiver,
      ],
      resolve: [
        {
          args: { value: pristinePromise },
          returns: b.operand("value"),
          capability: "heap",
          uses: { this: b.inspected, value: b.inspected },
          reads: [promiseState],
          writes: [promiseState],
          requiresHolderAsThis: true,
          privateAlias: true,
          boxedCallStub: "PromiseResolve",
          implementation: resolveImplementation,
        },
        {
          ...operandCodeEffects,
          args: { value: b.instance("Promise") },
          returns: b.instance("Promise"),
          uses: {
            this: b.inspected,
            value: [b.runs("Thenable", b.named("constructor")), b.membersOnlyInspected, b.retained, b.returned],
          },
          reads: [promiseState],
          writes: [promiseState],
          implementation: resolveImplementation,
        },
        {
          args: { value: b.primitiveValue.optional },
          returns: newPromiseHolding({ value: b.operand("value"), reason: b.never }),
          capability: "heap",
          uses: { this: b.inspected, value: b.inspected },
          reads: [promiseState],
          writes: [promiseState],
          implementation: resolveImplementation,
        },
        {
          args: { value: b.any.optional },
          returns: newPromiseHolding({ value: b.operand("value") }),
          capability: "js",
          runsOnlyOperandCode: true,
          uses: { this: b.inspected, value: [b.runs("Thenable")] },
          reads: [promiseState],
          writes: [promiseState],
          implementation: resolveImplementation,
        },
        otherReceiver,
      ],
      try: [
        {
          ...operandCodeEffects,
          args: { callback: b.any, passed: b.any.rest },
          returns: b.instance("Promise"),
          uses: {
            this: b.inspected,
            callback: [b.called({ afterwards: "TouchesOnlyWhatRowNames", times: "Once", this: b.undefined, args: [], spreadArgs: b.operand("passed"), result: "Escapes" })],
            passed: b.inspected,
          },
          requiresHolderAsThis: true,
          implementation: b.compiled("PromiseConstructor", "try"),
        },
        b.otherwiseBy(b.compiled("PromiseConstructor", "try")),
      ],
      withResolvers: [
        {
          returns: b.ordinaryObjectOf("PromiseCapability").fresh,
          capability: "heap",
          uses: { this: b.inspected },
          requiresHolderAsThis: true,
          implementation: b.hostCall,
        },
        otherReceiver,
      ],
    },
    proto: {
      then: [
        {
          ...pristineThen(b.callable, b.callable, { value: eitherHandlerResult }),
          privateAlias: true,
          length: 2,
          boxedCallStub: "PromiseThen",
          nativeSymbols: ["promiseProtoFuncThen"],
        },
        pristineThen(b.callable, b.any.optional, { value: b.callbackResult("onFulfilled") }),
        pristineThen(b.any, b.callable, { value: valueOrHandlerResult }),
        pristineThen(b.any.optional, b.any.optional, { value: settledValue, reason: settledReason }),
        {
          ...operandCodeEffects,
          args: { onFulfilled: b.any.optional, onRejected: b.any.optional },
          returns: b.object,
          uses: {
            this: [...contentsUpdate, b.retained, b.runs("Species")],
            onFulfilled: escapingReaction(settledValue),
            onRejected: escapingReaction(settledReason),
          },
          implementation: b.hostCall,
        },
      ],
      catch: [
        {
          ...pristineCatch(b.callable, { value: valueOrHandlerResult }),
          length: 1,
          boxedCallStub: "PromiseCatch",
          nativeSymbols: ["promiseProtoFuncCatch"],
        },
        pristineCatch(b.any.optional, { value: settledValue, reason: settledReason }),
        {
          ...operandCodeEffects,
          this: b.any.refusing(b.null),
          args: { onRejected: b.any.optional },
          returns: b.any,
          uses: { this: [b.runs(b.calls("then"))], onRejected: [b.retained] },
          implementation: b.hostCall,
        },
      ],
      finally: [
        {
          ...operandCodeEffects,
          this: pristinePromise,
          args: { onFinally: b.any.optional },
          returns: newPromiseHolding({ value: settledValue }),
          uses: {
            this: [...contentsUpdate, b.createdIn(b.any, b.resultSlot("reason"))],
            onFinally: [b.called({ afterwards: "TouchesOnlyWhatRowNames", times: "Later", this: b.undefined, args: [], result: "Stored", resultTo: b.resultSlot("value") })],
          },
          implementation: b.hostCall,
        },
        {
          ...operandCodeEffects,
          this: b.object,
          args: { onFinally: b.any.optional },
          returns: b.any,
          uses: {
            this: [b.runs("Species", b.calls("then"))],
            onFinally: [b.retained, b.called({ afterwards: "TouchesOnlyWhatRowNames", times: "Later", this: b.undefined, args: [], result: "Escapes" })],
          },
          implementation: b.hostCall,
        },
      ],
    },
  }),

  b.class("AsyncDisposableStack", {
    jsType: "AsyncDisposableStackType",
    slots: fieldsOfNewStack,
    stateHeap: "InternalFields",
    types: [b.exactType("AsyncDisposableStack")],
    call: requiresNew,
    construct: {
      returns: b.instance("AsyncDisposableStack").fresh,
      capability: "heap",
      implementation: b.hostCall,
    },
    proto: {
      adopt: {
        args: { value: b.any, onDisposeAsync: b.callable },
        returns: b.operand("value"),
        capability: "heap",
        throws: true,
        uses: {
          this: contentsUpdate,
          value: [b.retained],
          onDisposeAsync: disposalOf(b.operand("value")),
        },
        implementation: stackFunction("adopt"),
      },
      defer: {
        args: { onDisposeAsync: b.callable },
        capability: "heap",
        throws: true,
        uses: { this: contentsUpdate, onDisposeAsync: disposalOf() },
        implementation: stackFunction("deferMethod"),
      },
      disposeAsync: [
        {
          returns: newPromiseHolding({ value: b.undefined, reason: b.any }),
          capability: "js",
          uses: { this: contentsUpdate },
          implementation: stackFunction("disposeAsync"),
        },
        {
          this: b.any,
          returns: newPromiseHolding({ value: b.never, reason: b.instance("TypeError").unaliased }),
          capability: "heap",
          throws: true,
          uses: { this: b.inspected },
          implementation: stackFunction("disposeAsync"),
        },
      ],
      disposed: {
        getter: b.bool,
        capability: "none",
        uses: { this: [b.readsContents()] },
        implementation: b.hostCall,
      },
      move: {
        returns: b.instance("AsyncDisposableStack").holding({ capability: b.slot("this", "capability") }).fresh,
        capability: "heap",
        throws: true,
        uses: { this: contentsUpdate },
        implementation: stackFunction("move"),
      },
      use: {
        ...operandCodeEffects,
        args: { value: b.any },
        returns: b.operand("value"),
        uses: {
          this: contentsUpdate,
          value: [b.runs(b.calls("@@asyncDispose", "@@dispose")), b.retained],
        },
        implementation: stackFunction("use"),
      },
    },
  }),
  b.same("AsyncDisposableStack.prototype.@@asyncDispose", "AsyncDisposableStack.prototype.disposeAsync"),

  // JSPromiseConstructor::finishCreation makes the two under useAwaitDictionary.
  ["Promise.allKeyed", "Promise.allSettledKeyed"].flatMap(path =>
    b.extend(path, { marks: ["IsAddedByOption", "MayBeAbsent"] }),
  ),
  b.replacedByPackages("Promise.allKeyed", "Promise.allSettledKeyed", "Promise.try"),
);
