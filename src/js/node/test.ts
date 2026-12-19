// Hardcoded module "node:test"
// This follows the Node.js API as described in: https://nodejs.org/api/test.html
//
// Outside of `bun test` this is Node's runner (internal/test_runner). Inside of it,
// top-level tests and suites are scheduled through bun:test (Bun.jest), while
// subtests created inside a running test are executed inline by this module so
// that Node's TestContext semantics (subtests, hooks, plan, mock tracker,
// getTestContext) are observable without a separate runner process.

const { jest } = Bun;
const { kEmptyObject, throwNotImplemented, builtinChannel, reportUncaughtException } = require("internal/shared");
const AsyncContextFrame = require("internal/async_context_frame");
const {
  validateObject,
  validateNumber,
  validateFunction,
  validateString,
  validateAbortSignal,
  validateUint32,
} = require("internal/validators");

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;
type Mode = "skip" | "todo" | "expectFailure";
type Done = (error?: unknown) => void;
type Register = (name: string, fn: (done: Done) => void | Promise<unknown>, options?: object) => void;
type RegisterSuite = (name: string, fn: () => unknown, options?: object) => void;

/** What this module uses of `bun:test`. */
interface BunTest {
  test: Register & { todo: Register; skip: Register };
  describe: RegisterSuite & { todo: RegisterSuite; skip: RegisterSuite };
  beforeAll(fn: (done: Done) => void): void;
  afterAll(fn: (done: Done) => void | Promise<void>): void;
}

const kDefaultName = "<anonymous>";
const kRootName = "<root>";
const kDefaultFunction = () => {};
// The runner's own timers must keep working while `mock.timers` replaces the
// globals, so capture them at module load like Node's runner does.
const realSetTimeout = setTimeout;
const realClearTimeout = clearTimeout;
const realNow: () => number = $bindgen("Timer.bind.ts", "monotonicNowMs");
const kDefaultOptions = kEmptyObject;
// Matches Node's internal/timers TIMEOUT_MAX.
const kTimeoutMax = 2 ** 31 - 1;
// Matches bun:test's default per-test timeout.
const kBunTestDefaultTimeoutMs = 5_000;
const kJoinSeparator = " > ";

// -----------------------------------------------------------------------------
// MockTracker
// -----------------------------------------------------------------------------

type MockTracker = InstanceType<$BunModules["internal/test_runner/mock/mock"]["MockTracker"]>;

function createMockTracker(): MockTracker {
  return new (require("internal/test_runner/mock/mock").MockTracker)();
}

let fileMockTracker: MockTracker | undefined;

// The module-level tracker is reset at each test-file boundary (see getRootNode), matching Node's per-process module
// state. That has to happen before a new file's mock.method() takes what the previous file installed for the original.
function createFileMockTracker() {
  fileMockTracker = createMockTracker();
  return new Proxy(fileMockTracker, {
    // @ts-ignore
    __proto__: null,
    get(target, key) {
      getRootNode();
      const value = target[key];
      return $isCallable(value) && key !== "constructor" ? value.bind(target) : value;
    },
  });
}

// -----------------------------------------------------------------------------
// Assertions (t.assert + custom assertion registry)
// -----------------------------------------------------------------------------

const nodeAssert = require("node:assert");
const { innerOk } = require("internal/assert/utils");

function registerCustomAssertion(name: string, fn: Function) {
  // Run the file-boundary reset first so a registration made at module scope,
  // before the file's first test, is not wiped by that test's registration.
  getRootNode();
  require("internal/test_runner/assert").register(name, fn);
}

function getAssertionMap(): Map<string, Function> {
  const map = require("internal/test_runner/assert").getAssertionMap();
  if (!map.has("snapshot") || !map.has("fileSnapshot")) {
    // `node --test --test-update-snapshots` writes them.
    const snapshots = new (require("internal/test_runner/snapshot").SnapshotManager)(false);
    if (!map.has("snapshot")) map.set("snapshot", snapshots.createAssert());
    if (!map.has("fileSnapshot")) map.set("fileSnapshot", snapshots.createFileAssert());
  }
  return map;
}

function buildContextAssert(node: TestNode, ctx: TestContext) {
  // Per-context assert namespace, prototype-less like Node's: node:assert
  // methods (minus the uncopied ones), snapshot/fileSnapshot, and custom
  // assertions; each call counts the plan and binds the TestContext.
  const result: Record<string, Function> = { __proto__: null } as unknown as Record<string, Function>;
  // Node captures `plan` once at first `t.assert` access and closes over it,
  // so `t.assert; t.plan(2); t.assert.ok(1)` counts 0 (nodejs/node
  // lib/internal/test_runner/test.js:331). Match that.
  const { plan } = node;
  getAssertionMap().forEach((method, name) => {
    const wrapper = function (...args: unknown[]) {
      plan?.count();
      return (method as AnyFunction).$apply(ctx, args);
    };
    // @ts-ignore
    Object.defineProperty(wrapper, "name", { __proto__: null, value: name, configurable: true });
    result[name] = wrapper;
  });
  // `ok` is its own stackStartFn so the trace starts at the caller instead of a
  // node:test wrapper frame; a registered `ok` still wins (nodejs/node@028c5864).
  if (result.ok === undefined) {
    result.ok = function ok(...args: unknown[]) {
      plan?.count();
      innerOk(ok, ...args);
    };
  }
  return result;
}

// -----------------------------------------------------------------------------
// Test plan
// -----------------------------------------------------------------------------

function makeTestFailure(message: string, failureType?: string) {
  const error = new Error(message);
  (error as { code?: string }).code = "ERR_TEST_FAILURE";
  if (failureType !== undefined) (error as { failureType?: string }).failureType = failureType;
  return error;
}

class TestPlan {
  expected: number;
  actual = 0;
  wait: boolean | number;
  #pending:
    { resolve: () => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> | undefined } | undefined;

  constructor(count: number, options: { wait?: boolean | number } = kEmptyObject) {
    validateUint32(count, "count");
    validateObject(options, "options");
    const { wait = false } = options;
    if (typeof wait === "number") {
      validateNumber(wait, "options.wait", 0, kTimeoutMax);
    } else if (typeof wait !== "boolean" && wait !== undefined) {
      throw $ERR_INVALID_ARG_TYPE("options.wait", ["boolean", "number"], wait);
    }
    this.expected = count;
    this.wait = wait ?? false;
  }

  count() {
    this.actual++;
    if (this.#pending !== undefined && this.actual >= this.expected) {
      const pending = this.#pending;
      this.#pending = undefined;
      const { timer } = pending;
      if (timer !== undefined) realClearTimeout(timer);
      pending.resolve();
    }
  }

  check(): undefined | Promise<void> {
    const { actual, expected, wait } = this;
    if (actual === expected) {
      return;
    }
    if (wait === false || wait === undefined || actual > expected) {
      throw makeTestFailure(`plan expected ${expected} assertions but received ${actual}`);
    }
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (typeof wait === "number") {
        timer = realSetTimeout(() => {
          this.#pending = undefined;
          reject(
            makeTestFailure(`plan timed out after ${wait}ms with ${this.actual} assertions when expecting ${expected}`),
          );
        }, wait);
        // Not unref'd: count()/cancel()/the timer callback always clear it, and
        // on Windows an unref'd timer alone under bun:test busy-spins (8664279d).
      }
      this.#pending = { resolve, reject, timer };
    });
  }

  // Mirrors count()'s cleanup for the stop-wins-race path: if the test-level
  // timeout fires before a numeric {wait: K} is fulfilled, the ref'd plan
  // timer must not stay armed for K - N more ms after the test reported.
  cancel() {
    const pending = this.#pending;
    if (pending === undefined) return;
    this.#pending = undefined;
    const { timer } = pending;
    if (timer !== undefined) realClearTimeout(timer);
  }
}

// t.test() counts against the parent's plan; only t.assert.* uses the
// captured-at-first-access snapshot (Node reads this.#test.plan fresh here).
function planCount(node: TestNode) {
  node.plan?.count();
}

// -----------------------------------------------------------------------------
// Tags
// -----------------------------------------------------------------------------

const kEmptyTags: readonly string[] = Object.freeze([]);

// -----------------------------------------------------------------------------
// Async context tracking for getTestContext()
// -----------------------------------------------------------------------------

let asyncLocalStorage: { getStore(): TestNode | undefined; run<T>(store: TestNode, fn: () => T): T } | undefined;

function getAsyncLocalStorage() {
  if (asyncLocalStorage === undefined) {
    const { AsyncLocalStorage } = require("node:async_hooks");
    asyncLocalStorage = new AsyncLocalStorage();
  }
  return asyncLocalStorage;
}

function currentNode(): TestNode | undefined {
  return asyncLocalStorage?.getStore();
}

function runWithNode<T>(node: TestNode, fn: () => T): T {
  return getAsyncLocalStorage().run(node, fn);
}

function getTestContext(): TestContext | SuiteContext | undefined {
  const node = currentNode();
  if (node === undefined) return undefined;
  // The root has isSuite=true but parent=undefined; Node's root is a Test,
  // so match hookArgFor() and give it a TestContext.
  return node.isSuite && node.parent !== undefined ? node.getSuiteCtx() : node.getCtx();
}

// -----------------------------------------------------------------------------
// TestNode: internal runner state shared by TestContext/SuiteContext
// -----------------------------------------------------------------------------

// `timeout`/`signal` are snapshotted at creation (Node validates and stores them
// on the TestHook). `result` memoizes a before hook's one run, like Node's
// runOnce(): every replay observes the same outcome, including the failure.
// `frame` is the async context that the hook was declared in, and runs in.
type Hook = {
  fn: Function;
  timeout: number | undefined;
  signal: AbortSignal | undefined;
  frame: unknown;
  result?: Promise<void>;
};
type HookSets = { before: Hook[]; after: Hook[]; beforeEach: Hook[]; afterEach: Hook[] };

class TestNode {
  name: string;
  parent: TestNode | undefined;
  isSuite: boolean;
  // "collection" nodes register with bun:test; "execution" nodes run inline as subtests.
  isExecutionPhase: boolean;
  filePath: string | undefined;
  options: TestOptions;
  ownTags: string[] | undefined;
  hooks: HookSets = { before: [], after: [], beforeEach: [], afterEach: [] };
  plan: TestPlan | null = null;
  mockTracker: MockTracker | null = null;
  skipped = false;
  todoFlag = false;
  expectFailure: ExpectFailure = false;
  started = false;
  finished = false;
  passed = false;
  error: unknown = null;
  // Inline subtests are serialized through this chain. `concurrency` is
  // validated for Node-compat error codes but subtests always run serially.
  subtestChain: Promise<unknown> = Promise.resolve();
  failedSubtests = 0;
  // A subtest that is neither todo nor skipped failed. This counts even if this test is itself todo or skipped.
  hasNonTodoFailure = false;
  firstSubtestError: unknown = undefined;
  // First failure from a before hook created while this test was running.
  hookFailure: unknown = undefined;
  // From tracing:node.test:start to tracing:node.test:end.
  trace: Trace | undefined = undefined;
  tracedSuites: TestNode[] | undefined = undefined;
  // What this collection-phase suite has registered with bun:test's afterAll() and has not run yet.
  pendingAfterAll = 0;
  timeout: number | undefined;
  // When the first test of this suite started.
  startedAt: number | undefined = undefined;
  #ctx: TestContext | undefined;
  #suiteCtx: SuiteContext | undefined;
  #tags: readonly string[] | undefined;

  constructor(
    name: string,
    parent: TestNode | undefined,
    options: TestOptions,
    isSuite: boolean,
    isExecutionPhase: boolean,
  ) {
    this.name = name;
    this.parent = parent;
    this.options = options;
    this.isSuite = isSuite;
    this.isExecutionPhase = isExecutionPhase;
    // Direct children of the root capture the entry file at declaration time
    // (under `bun test` with multiple files, Bun.main is the file currently
    // being collected); nested tests inherit their parent's file.
    this.filePath = parent !== undefined && parent.parent !== undefined ? parent.filePath : Bun.main;
    const { skip, todo } = options;
    this.timeout = options.timeout ?? parent?.timeout;
    this.skipped = !!skip;
    this.todoFlag = !!todo || (parent?.todoFlag ?? false);
    this.expectFailure = parseExpectFailure(options.expectFailure) || parent?.expectFailure || false;
  }

  get tags(): readonly string[] {
    if (this.#tags === undefined) {
      const parentTags = this.parent?.tags ?? kEmptyTags;
      const own = this.ownTags ?? kEmptyTags;
      if (parentTags.length === 0 && own.length === 0) {
        this.#tags = kEmptyTags;
      } else {
        const merged = new Set<string>(parentTags);
        for (const tag of own) merged.add(tag);
        this.#tags = Object.freeze(Array.from(merged));
      }
    }
    return this.#tags;
  }

  get fullName(): string {
    const names: string[] = [];
    let node: TestNode | undefined = this;
    while (node !== undefined && node.parent !== undefined) {
      names.unshift(node.name);
      node = node.parent;
    }
    if (names.length === 0) {
      return this.name;
    }
    return names.join(kJoinSeparator);
  }

  getCtx(): TestContext {
    this.#ctx ??= new TestContext(this);
    return this.#ctx;
  }

  getSuiteCtx(): SuiteContext {
    this.#suiteCtx ??= new SuiteContext(this);
    return this.#suiteCtx;
  }

  // True while user code reached from this node should treat new tests as
  // inline subtests instead of bun:test registrations.
  isRunning(): boolean {
    return (this.started && !this.finished) || this.isExecutionPhase;
  }
}

// Bumped by the runner's enter_file. Bound privately rather than read off the
// bun:test module object, which is public API.
const fileGeneration: () => number = $bindgen("jest.bind.ts", "fileGeneration");
// Overrides the running bun:test sequence result: `false` → skip, `true` → todo.
// `done` binds the intended sequence so a late call after the bun:test watchdog
// moved on cannot write onto the currently-running test.
const markCurrentResult: (todo: boolean, done: Done) => void = $bindgen("jest.bind.ts", "nodeTestMarkResult");

let rootNode: TestNode | undefined;
let rootGeneration = -1;

function getRootNode(): TestNode {
  // Fresh root on each runner enter_file (per file AND per --rerun-each
  // iteration) so file-level hooks/state never leak between them; Bun.main
  // alone can't detect a rerun of the same file.
  const generation = fileGeneration();
  if (rootNode === undefined || rootGeneration !== generation) {
    const oldRoot = rootNode;
    rootGeneration = generation;
    // Publish the new root before resetting so re-entrant calls (user code run
    // by a mock's restore) see an up-to-date root and don't reset again.
    rootNode = new TestNode(kRootName, undefined, kDefaultOptions, true, false);
    if (oldRoot !== undefined) {
      // Node also scopes these per process: drop the previous file's
      // module-level mocks and assert.register() additions with its root.
      // The root's own mockTracker (reachable via a file-level before hook's
      // `t.mock`) is distinct from the module-level `mock` export.
      oldRoot.mockTracker?.reset();
      fileMockTracker?.reset();
      require("internal/test_runner/assert").resetAssertionMap();
    }
  }
  return rootNode;
}

// -----------------------------------------------------------------------------
// Contexts
// -----------------------------------------------------------------------------

/**
 * @link https://nodejs.org/api/test.html#class-testcontext
 */
class TestContext {
  #node: TestNode;
  #abortController?: AbortController;
  #assert: Record<string, Function> | undefined;

  constructor(node: TestNode) {
    this.#node = node;
  }

  get signal(): AbortSignal {
    if (this.#abortController === undefined) {
      this.#abortController = new AbortController();
    }
    return this.#abortController.signal;
  }

  get name(): string {
    return this.#node.name;
  }

  get fullName(): string {
    return this.#node.fullName;
  }

  get filePath(): string {
    return this.#node.filePath!;
  }

  get error(): unknown {
    return this.#node.error;
  }

  get passed(): boolean {
    return this.#node.passed;
  }

  get attempt(): number {
    return 0;
  }

  get workerId(): number | undefined {
    return Number(process.env.NODE_TEST_WORKER_ID) || undefined;
  }

  get tags(): readonly string[] {
    return this.#node.tags;
  }

  diagnostic(message: string) {
    console.log(message);
  }

  log(message: string) {
    validateString(message, "message");
    console.log(message);
  }

  plan(count: number, options: { wait?: boolean | number } = kEmptyObject) {
    const node = this.#node;
    if (node.plan !== null) {
      throw makeTestFailure("cannot set plan more than once");
    }
    node.plan = new TestPlan(count, options);
  }

  get assert() {
    this.#assert ??= buildContextAssert(this.#node, this);
    return this.#assert;
  }

  get mock(): MockTracker {
    const node = this.#node;
    node.mockTracker ??= createMockTracker();
    return node.mockTracker;
  }

  runOnly(_value?: boolean) {
    throwNotImplemented("runOnly()", 5090, "Use `bun:test` in the interim.");
  }

  skip() {
    this.#node.skipped = true;
  }

  todo() {
    this.#node.todoFlag = true;
  }

  before(arg0: unknown, arg1: unknown) {
    const hook = createHook(arg0, arg1);
    const node = this.#node;
    node.hooks.before.push(hook);
    if (node.started && !node.finished) {
      // Node runs before hooks created on an already-started test immediately.
      scheduleImmediateBeforeHook(node, hook, this);
    }
  }

  after(arg0: unknown, arg1: unknown) {
    this.#node.hooks.after.push(createHook(arg0, arg1));
  }

  beforeEach(arg0: unknown, arg1: unknown) {
    this.#node.hooks.beforeEach.push(createHook(arg0, arg1));
  }

  afterEach(arg0: unknown, arg1: unknown) {
    this.#node.hooks.afterEach.push(createHook(arg0, arg1));
  }

  waitFor(condition: unknown, options: { interval?: number; timeout?: number } = kEmptyObject) {
    validateFunction(condition, "condition");
    validateObject(options, "options");
    const { interval = 50, timeout = 1000 } = options;
    validateNumber(interval, "options.interval", 0, kTimeoutMax);
    validateNumber(timeout, "options.timeout", 0, kTimeoutMax);

    return new Promise((resolve, reject) => {
      let cause: unknown;
      let hasCause = false;
      let timedOut = false;
      let retry: ReturnType<typeof realSetTimeout> | undefined;
      const timer = realSetTimeout(() => {
        timedOut = true;
        // Cancel a pending retry so condition() is not invoked again after
        // reject (Node clears its pollerId in done()).
        if (retry !== undefined) realClearTimeout(retry);
        const error = new Error("waitFor() timed out");
        if (hasCause) {
          (error as { cause?: unknown }).cause = cause;
        }
        reject(error);
      }, timeout);

      const poll = async () => {
        try {
          const result = await (condition as () => unknown)();
          if (timedOut) return;
          realClearTimeout(timer);
          resolve(result);
        } catch (err) {
          if (timedOut) return;
          cause = err;
          hasCause = true;
          retry = realSetTimeout(poll, interval);
        }
      };
      poll();
    });
  }

  test(arg0: unknown, arg1: unknown, arg2: unknown) {
    const node = this.#node;
    planCount(node);
    return addTest(arg0, arg1, arg2, node);
  }

  describe(arg0: unknown, arg1: unknown, arg2: unknown) {
    return addSuite(arg0, arg1, arg2, this.#node);
  }
}

/**
 * @link https://nodejs.org/api/test.html#class-suitecontext
 */
class SuiteContext {
  #node: TestNode;
  #abortController?: AbortController;

  constructor(node: TestNode) {
    this.#node = node;
  }

  get signal(): AbortSignal {
    if (this.#abortController === undefined) {
      this.#abortController = new AbortController();
    }
    return this.#abortController.signal;
  }

  get name(): string {
    return this.#node.name;
  }

  get fullName(): string {
    return this.#node.fullName;
  }

  get filePath(): string {
    return this.#node.filePath!;
  }

  get passed(): boolean {
    return this.#node.passed;
  }

  get attempt(): number {
    return 0;
  }

  diagnostic(message: string) {
    console.log(message);
  }

  log(message: string) {
    validateString(message, "message");
    console.log(message);
  }
}

// -----------------------------------------------------------------------------
// Option parsing & validation
// -----------------------------------------------------------------------------

type TestFn = (ctx: TestContext | SuiteContext) => unknown | Promise<unknown>;
type HookFn = (ctx?: unknown) => unknown | Promise<unknown>;

type TestOptions = {
  concurrency?: number | boolean | null;
  only?: boolean;
  signal?: AbortSignal;
  skip?: boolean | string;
  todo?: boolean | string;
  timeout?: number;
  plan?: number;
  tags?: string[];
  expectFailure?: unknown;
};

type HookOptions = {
  signal?: AbortSignal;
  timeout?: number;
};

function parseTestArgs(name: any, options: any, fn: any): { name: string; options: TestOptions; fn: TestFn } {
  if (typeof name === "function") {
    fn = name;
  } else if (name !== null && typeof name === "object") {
    fn = options;
    options = name;
  } else if (typeof options === "function") {
    fn = options;
  }
  if (options === null || typeof options !== "object") options = kDefaultOptions;
  ({ name, fn } = { name, fn, ...options });
  if (typeof fn !== "function") fn = kDefaultFunction;
  if (typeof name !== "string" || name === "") name = (fn !== kDefaultFunction && fn.name) || kDefaultName;
  return { name, options, fn };
}

// Shared by test and hook options: Node validates both the same way.
function validateTimeoutAndSignal(options: TestOptions | HookOptions) {
  const { timeout, signal } = options;
  if (signal !== undefined) {
    validateAbortSignal(signal, "options.signal");
  }
  if (timeout != null && timeout !== Infinity) {
    validateNumber(timeout, "options.timeout", 0, kTimeoutMax);
  }
}

// Port of Node's parseExpectFailure (test.js:528). A string is a label, a
// function or RegExp validates the error, an object may carry both, and any
// other object is itself the validation.
type ExpectFailure = false | { label?: string; match?: import("node:assert").AssertPredicate };

function parseExpectFailure(expectFailure: unknown): ExpectFailure {
  if (expectFailure === undefined || expectFailure === false) return false;
  if (typeof expectFailure === "string") return { __proto__: null, label: expectFailure, match: undefined } as any;
  if (typeof expectFailure === "function" || $isRegExpObject(expectFailure)) {
    return { __proto__: null, label: undefined, match: expectFailure } as any;
  }
  if (typeof expectFailure !== "object") {
    return { __proto__: null, label: undefined, match: undefined } as any;
  }
  // `null` reaches Object.keys and throws, exactly as it does in node.
  const keys = Object.keys(expectFailure as object);
  if (keys.length === 0) {
    throw $ERR_INVALID_ARG_VALUE("options.expectFailure", expectFailure, "must not be an empty object");
  }
  if (keys.every(k => k === "match" || k === "label")) {
    return {
      __proto__: null,
      label: (expectFailure as { label?: string }).label,
      match: (expectFailure as { match?: unknown }).match,
    } as any;
  }
  return { __proto__: null, label: undefined, match: expectFailure } as any;
}

// Node inverts the verdict of an expectFailure test: a failure is the expected
// outcome, and passing is itself a failure (test.js:1120-1184).
function applyExpectFailure(node: TestNode, failure: unknown): unknown {
  const expectation = node.expectFailure;
  if (!expectation || node.hasNonTodoFailure) return failure;

  if (failure !== undefined) {
    const validation = expectation.match;
    if (validation !== undefined) {
      // Only a wrapped test-code failure has an inner cause to validate; a bare
      // ERR_TEST_FAILURE (a timeout, a plan mismatch) has none and is itself
      // the error to check.
      const wrapped = failure as { code?: string; failureType?: string; cause?: unknown };
      const unwrap =
        wrapped?.code === "ERR_TEST_FAILURE" &&
        wrapped.failureType === "testCodeFailure" &&
        wrapped.cause !== undefined;
      const errorToCheck = unwrap ? wrapped.cause : failure;
      try {
        nodeAssert.throws(() => {
          throw errorToCheck;
        }, validation);
      } catch (e) {
        const error = makeTestFailure(
          "The test failed, but the error did not match the expected validation",
          "testCodeFailure",
        );
        (error as { cause?: unknown }).cause = e;
        return error;
      }
    }
    return undefined;
  }

  if (node.skipped) return undefined;
  return makeTestFailure("test was expected to fail but passed", "expectedFailure");
}

function validateTestOptions(options: TestOptions): { ownTags: string[] | undefined } {
  const { concurrency, tags, plan } = options;

  // concurrency is validated for Node's error contract but not yet enforced
  // (subtests always run serially).
  validateTimeoutAndSignal(options);
  if (concurrency != null && typeof concurrency !== "boolean") {
    if (typeof concurrency === "number") {
      validateUint32(concurrency, "options.concurrency", true);
    } else {
      throw $ERR_INVALID_ARG_TYPE("options.concurrency", ["boolean", "number"], concurrency);
    }
  }
  if (plan !== undefined) {
    validateUint32(plan, "options.plan");
  }

  let ownTags: string[] | undefined;
  if (tags !== undefined) {
    ownTags = require("internal/test_runner/tag_filter").validateAndCanonicalizeTagValues(tags, "options.tags");
  }

  return { ownTags };
}

function parseHookArgs(arg0: unknown, arg1: unknown) {
  let fn: HookFn;
  let options: HookOptions;

  if (typeof arg0 === "function") {
    fn = arg0 as HookFn;
  } else {
    fn = kDefaultFunction;
  }

  if (typeof arg1 === "object" && arg1 !== null) {
    options = arg1 as HookOptions;
  } else {
    options = kDefaultOptions;
  }

  return { fn, options };
}

function createHook(arg0: unknown, arg1: unknown): Hook {
  const { fn, options } = parseHookArgs(arg0, arg1);
  // Node validates hook options in the TestHook constructor and snapshots them.
  validateTimeoutAndSignal(options);
  const { signal, timeout } = options;
  return { fn, timeout, signal, frame: AsyncContextFrame.current(), result: undefined };
}

// -----------------------------------------------------------------------------
// The "node.test" tracing channel
// -----------------------------------------------------------------------------

const traceStartChannel = builtinChannel("tracing:node.test:start");
const traceEndChannel = builtinChannel("tracing:node.test:end");
const traceErrorChannel = builtinChannel("tracing:node.test:error");

// `frame` is the async context with the stores that are bound to `start`.
type Trace = { context: object | undefined; frame: unknown; failed: boolean };

function isTraced() {
  return traceStartChannel.hasSubscribers || traceEndChannel.hasSubscribers || traceErrorChannel.hasSubscribers;
}

// node's top-level tests are nesting 0, so the root node itself doesn't count.
function nestingOf(node: TestNode) {
  let depth = 0;
  for (let cur = node.parent; cur !== undefined && cur.parent !== undefined; cur = cur.parent) depth++;
  return depth;
}

function contextOf(node: TestNode, trace: Trace) {
  return (trace.context ??= {
    __proto__: null,
    name: node.name,
    nesting: nestingOf(node),
    file: node.filePath,
    type: node.isSuite && node.parent !== undefined ? "suite" : "test",
  });
}

function startTrace(node: TestNode) {
  const trace: Trace = (node.trace = { context: undefined, frame: undefined, failed: false });
  const { channel } = traceStartChannel;
  if (channel !== undefined) publishTraceStart(channel, node, trace);
}

function publishTraceStart(channel: { withStoreScope(message: unknown): Disposable }, node: TestNode, trace: Trace) {
  runWithNode(node, () => {
    const scope = channel.withStoreScope(contextOf(node, trace));
    trace.frame = AsyncContextFrame.current();
    scope[Symbol.dispose]();
  });
}

function runInTrace<T>(node: TestNode, fn: () => T): T {
  const frame = node.trace?.frame;
  return frame === undefined ? runWithNode(node, fn) : AsyncContextFrame.run(frame, fn);
}

function traceError(node: TestNode, error: unknown) {
  const { trace } = node;
  if (trace === undefined || trace.failed) return;
  trace.failed = true;
  if (!traceErrorChannel.hasSubscribers) return;
  runInTrace(node, () => traceErrorChannel.publish({ __proto__: null, ...contextOf(node, trace), error }));
}

function traceHookError(node: TestNode, hook: keyof HookSets, cause: unknown) {
  const error = makeTestFailure(`failed running ${hook} hook`, "hookFailed");
  error.cause = cause;
  traceError(node, error);
}

function endTrace(node: TestNode) {
  const { trace } = node;
  if (trace === undefined) return;
  endTracesOfSuites(node);
  if (traceEndChannel.hasSubscribers) publishTraceEnd(node, trace);
  node.trace = undefined;
}

function publishTraceEnd(node: TestNode, trace: Trace) {
  runInTrace(node, () => traceEndChannel.publish(contextOf(node, trace)));
}

// bun:test runs no afterAll() of a suite without tests to run, and none behind a hook that times out.
function endTracesOfSuites(parent: TestNode) {
  const suites = parent.tracedSuites;
  parent.tracedSuites = undefined;
  suites?.forEach(endTrace);
}

function traceSkipped(node: TestNode) {
  startTrace(node);
  endTrace(node);
}

// A collection-phase suite ends with the last thing it has registered here.
function registerAfterAll(owner: TestNode, hook?: Hook) {
  bunTest().afterAll((done: (error?: unknown) => void) => {
    const finish = (error?: unknown) => {
      if (--owner.pendingAfterAll === 0) endTrace(owner);
      done(error);
    };
    endTracesOfSuites(owner);
    // Node runs the root test when the others are over.
    if (owner.parent === undefined && owner.trace === undefined) startTrace(owner);
    if (hook === undefined) return finish();
    Promise.resolve(runHook(hook, owner, hookArgFor(owner))).then(
      () => finish(),
      err => {
        traceHookError(owner, "after", err);
        finish(err ?? new Error("after hook failed"));
      },
    );
  });
  owner.pendingAfterAll++;
}

function traceRootOf(node: TestNode) {
  const { parent } = node;
  if (parent!.parent === undefined && parent!.pendingAfterAll === 0 && isTraced()) registerAfterAll(parent!);
}

function collectTracedSuite(suite: TestNode, fn: TestFn) {
  (suite.parent!.tracedSuites ??= []).push(suite);
  registerAfterAll(suite);
  // bun:test runs nothing of a suite whose callback fails.
  const fail = (error: unknown) => {
    traceError(suite, error);
    endTrace(suite);
  };
  let build: unknown;
  try {
    startTrace(suite);
    build = runInTrace(suite, () => fn(suite.getSuiteCtx()));
  } catch (error) {
    fail(error);
    throw error;
  }
  if ($isPromise(build)) build.$then(undefined, fail);
  return build;
}

// -----------------------------------------------------------------------------
// Execution engine
// -----------------------------------------------------------------------------

function ancestorChain(node: TestNode): TestNode[] {
  // Returns [root, ..., parent] (outermost first), excluding `node` itself.
  const chain: TestNode[] = [];
  let current = node.parent;
  while (current !== undefined) {
    chain.unshift(current);
    current = current.parent;
  }
  return chain;
}

function invokeWithDoneCallback(fn: Function, arg: unknown) {
  return new Promise<void>((resolve, reject) => {
    let returned = false;
    let returnedPromise = false;
    let doneCalled = false;
    let doneError: unknown;
    const done = (err?: unknown) => {
      if (doneCalled) {
        // Node throws into the caller when the callback is invoked again.
        throw makeTestFailure("callback invoked multiple times");
      }
      doneCalled = true;
      // A done() call made before the function returned is deferred, and one
      // made after a promise was returned is ignored: returning a promise from
      // a callback function always fails, like Node.
      if (!returned) {
        doneError = err;
        return;
      }
      if (returnedPromise) {
        return;
      }
      if (err) reject(err);
      else resolve();
    };
    const result = (fn as (arg: unknown, done: Done) => unknown)(arg, done);
    returned = true;
    if ($isPromise(result)) {
      // Node fails the test but still awaits the returned promise, so hooks
      // and later tests never race a still-running body.
      returnedPromise = true;
      const fail = () => reject(makeTestFailure("passed a callback but also returned a Promise"));
      (result as Promise<unknown>).then(fail, fail);
      return;
    }
    if (doneCalled) {
      if (doneError) reject(doneError);
      else resolve();
    }
  });
}

// Node passes a `done` callback when a test or hook function declares exactly
// two parameters; completion is then done()'s call, not the returned value.
function invokeTestFn(fn: Function, arg: unknown) {
  if (fn.length === 2) {
    return invokeWithDoneCallback(fn, arg);
  }
  return (fn as (arg: unknown) => unknown)(arg);
}

// A single stop armed once per test and raced against both the body and
// plan.check(), matching Node's stopTest()/stopPromise. `promise` never
// resolves; it only rejects, with the timeout or the reason of a signal, of the
// test or of what encloses it. Callers must dispose().
function createStopController(node: TestNode) {
  let { timeout } = node;
  let remaining = timeout ?? Infinity;
  let timeoutSuite: TestNode | undefined;
  const signals: AbortSignal[] = [];
  const now = realNow();
  for (let owner: TestNode | undefined = node; owner !== undefined; owner = owner.parent) {
    const { signal } = owner.options;
    if (signal !== undefined) signals.push(signal);
    if (!owner.isSuite) continue;
    const left = (owner.startedAt ??= now) + (owner.timeout ?? Infinity) - now;
    if (left <= remaining) {
      remaining = left;
      timeout = owner.timeout;
      timeoutSuite = owner;
    }
  }
  if (remaining === Infinity && signals.length === 0) {
    return undefined;
  }
  const { promise, reject } = Promise.withResolvers<never>();
  // Swallow the rejection when nothing is racing it anymore.
  promise.catch(() => {});
  const timedOut = () => makeTestFailure(`test timed out after ${timeout}ms`);
  const onTimeout = () => {
    // Whatever the clock says, which the timer can be ahead of.
    if (timeoutSuite !== undefined) timeoutSuite.startedAt = -Infinity;
    reject(timedOut());
  };
  // Not unref'd: dispose() always clears it, and on Windows an unref'd timer
  // alone under bun:test leaves the uws loop inactive so auto_tick busy-spins.
  const timer = remaining === Infinity ? undefined : realSetTimeout(onTimeout, Math.max(remaining, 0));
  addAbortListener ??= require("internal/abort_listener").addAbortListener;
  const listeners = signals.map(signal => addAbortListener!(signal, () => reject(signal.reason)));
  return {
    promise,
    throwIfStopped() {
      for (const signal of signals) signal.throwIfAborted();
      if (remaining < 0) throw timedOut();
    },
    dispose() {
      realClearTimeout(timer);
      for (const listener of listeners) listener[Symbol.dispose]();
    },
  };
}

// Runs `run` racing Node's test timeout; the timer starts before the body so a
// long synchronous prefix counts against the timeout, like Node.
function awaitWithTimeout(run: () => unknown, timeout: number | undefined) {
  if (typeof timeout !== "number" || !Number.isFinite(timeout)) {
    return run();
  }
  return raceWithTimeoutAndSignal(run, timeout, undefined);
}

let addAbortListener: $BunModules["internal/abort_listener"]["addAbortListener"] | undefined;

async function raceWithTimeoutAndSignal(
  run: () => unknown,
  timeout: number | undefined,
  signal: AbortSignal | undefined,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortListener: Disposable | undefined;
  try {
    const racers: unknown[] = [];
    if (typeof timeout === "number" && Number.isFinite(timeout)) {
      racers.push(
        new Promise<never>((_, reject) => {
          timer = realSetTimeout(() => reject(makeTestFailure(`test timed out after ${timeout}ms`)), timeout);
        }),
      );
    }
    if (signal !== undefined) {
      if (signal.aborted) {
        throw signal.reason;
      }
      addAbortListener ??= require("internal/abort_listener").addAbortListener;
      racers.push(
        new Promise<never>((_, reject) => {
          abortListener = addAbortListener!(signal, () => reject(signal.reason));
        }),
      );
    }
    racers.push(run());
    await Promise.race(racers);
  } finally {
    // If run() settled first the loser promises stay pending forever, which is
    // harmless; only the timer and the abort listener need to be released.
    if (timer !== undefined) realClearTimeout(timer);
    abortListener?.[Symbol.dispose]();
  }
}

async function runHook(hook: Hook, owner: TestNode, arg: unknown) {
  const { timeout, signal } = hook;
  const run = () =>
    AsyncContextFrame.run(hook.frame, runWithNode, undefined, owner, () => invokeTestFn(hook.fn as Function, arg));
  try {
    if (signal === undefined) {
      await awaitWithTimeout(run, timeout);
    } else {
      await raceWithTimeoutAndSignal(run, timeout, signal);
    }
  } catch (err) {
    // A hook that throws a nullish value must still fail the owning test.
    throw err ?? makeTestFailure("hook failed");
  }
}

// Node runs each before hook at most once (runOnce) and memoizes the outcome:
// after a failure, every later subtest observes the same rejection.
function runBeforeHookOnce(hook: Hook, owner: TestNode, arg: unknown): Promise<void> {
  return (hook.result ??= runHook(hook, owner, arg));
}

// Failures fail the owning test (Node: hook.error -> test.fail) instead of
// poisoning the subtest chain, so they are reported even when nothing awaits.
function scheduleImmediateBeforeHook(node: TestNode, hook: Hook, arg: unknown) {
  node.subtestChain = node.subtestChain.then(async () => {
    try {
      await runBeforeHookOnce(hook, node, arg);
    } catch (err) {
      node.hookFailure ??= err;
    }
  });
}

async function runOwnBeforeHooks(node: TestNode) {
  // Node runs suites strictly sequentially, so a subtest is gated on the before
  // hooks of every enclosing inline suite and the owning test, outermost first;
  // runBeforeHookOnce memoizes each, so the racing siblings share one result.
  const owners: TestNode[] = [];
  for (let owner: TestNode | undefined = node; owner !== undefined; owner = owner.parent) {
    owners.unshift(owner);
    // Stop at the owning collection-phase test/suite: hooks above it were
    // registered through bun:test's own beforeAll and are not run by the shim.
    if (!owner.isExecutionPhase) break;
  }
  for (const owner of owners) {
    const { before } = owner.hooks;
    if (before.length === 0) continue;
    const arg = owner.isSuite ? owner.getSuiteCtx() : owner.getCtx();
    for (const hook of before) {
      await runBeforeHookOnce(hook, owner, arg);
    }
  }
}

async function executeTestNode(node: TestNode, fn: TestFn): Promise<unknown> {
  // Runs a single test (top-level or subtest): inherited beforeEach hooks, the
  // body, pending subtests, the plan check, inherited afterEach hooks, and the
  // test's own after hooks. Returns the failure (if any) instead of throwing.
  node.started = true;
  const ctx = node.getCtx();
  const ancestors = ancestorChain(node);
  let failure: unknown;

  // Node applies the plan option before the beforeEach hooks run, and only for a
  // truthy count, so `{ plan: 0 }` installs no plan at all (test.js:1313-1315).
  // `t.assert` snapshots the plan at first access, so hooks must see it already.
  const { plan: planOption } = node.options;
  if (planOption && node.plan === null) {
    node.plan = new TestPlan(planOption);
  }

  try {
    // In front of the hooks, as Node documents it. It publishes behind them, so not at all when one fails.
    if (node.trace === undefined) startTrace(node);
    for (const ancestor of ancestors) {
      for (const hook of ancestor.hooks.beforeEach) {
        await runHook(hook, ancestor, ctx);
      }
    }
  } catch (err) {
    failure = err;
    traceHookError(node, "beforeEach", err);
  }

  if (failure === undefined) {
    // Node arms one stopPromise (timeout + signal) and races both the body
    // AND the plan wait against it. Arm timeout once here so plan({wait:true})
    // is bounded by the same test timeout, not left unbounded.
    const stop = createStopController(node);
    try {
      const runBody = async () => {
        stop?.throwIfStopped();
        await runInTrace(node, () => invokeTestFn(fn, ctx));
        // Wait for inline subtests created during the body (awaited or not),
        // including ones scheduled while earlier subtests were running.
        await drainSubtestChain(node);
      };

      try {
        await (stop === undefined ? runBody() : Promise.race([stop.promise, runBody()]));
      } catch (err) {
        // A body that throws or rejects with a nullish value must still fail.
        failure = err ?? makeTestFailure("test failed");
        traceError(node, err);
      }

      // A before hook created while the test was running failed (Node fails the
      // test with the hook's error).
      const { hookFailure, plan } = node;
      failure ??= hookFailure;
      if (hookFailure !== undefined) traceHookError(node, "before", hookFailure);

      if (failure === undefined && plan !== null) {
        try {
          const pending = plan.check();
          if (pending !== undefined) {
            // Defuse: if stop wins the race, plan's own wait-timeout may still
            // reject `pending` afterward with no one listening.
            pending.catch(() => {});
            await (stop === undefined ? pending : Promise.race([stop.promise, pending]));
            // A t.test() that fulfilled the plan from an async callback was
            // scheduled onto subtestChain during the wait; drain again so its
            // failure reaches failedSubtests below (Node fails the parent).
            const drain = drainSubtestChain(node);
            await (stop === undefined ? drain : Promise.race([stop.promise, drain]));
          }
        } catch (err) {
          failure = err;
          traceError(node, err);
        }
      }
    } finally {
      stop?.dispose();
      node.plan?.cancel();
    }

    const { failedSubtests, firstSubtestError } = node;
    if (failure === undefined && failedSubtests > 0) {
      const error = makeTestFailure(
        `${failedSubtests} subtest${failedSubtests > 1 ? "s" : ""} failed`,
        "subtestsFailed",
      );
      if (firstSubtestError !== undefined) {
        (error as { cause?: unknown }).cause = firstSubtestError;
      }
      failure = error;
    }
  }

  const bodyFailure = failure;
  failure = applyExpectFailure(node, failure);
  const acceptedXfail = bodyFailure !== undefined && failure === undefined;

  // Node sets passed/error before running afterEach/after so hooks can
  // introspect the outcome (nodejs/node lib/internal/test_runner/test.js
  // pass()/fail() precede afterEach).
  node.passed = failure === undefined;
  node.error = failure ?? (acceptedXfail ? bodyFailure : null);
  // Mark finished before hooks so a late t.test() from an after/afterEach
  // hook hits addTest()'s parentAlreadyFinished path (Node cancels these).
  node.finished = true;

  for (let i = ancestors.length - 1; i >= 0; i--) {
    const ancestor = ancestors[i];
    for (const hook of ancestor.hooks.afterEach) {
      try {
        await runHook(hook, ancestor, ctx);
      } catch (err) {
        if (!acceptedXfail) failure ??= err;
        traceHookError(node, "afterEach", err);
      }
    }
  }

  for (const hook of node.hooks.after) {
    try {
      await runHook(hook, node, ctx);
    } catch (err) {
      if (!acceptedXfail) failure ??= err;
      traceHookError(node, "after", err);
    }
  }

  try {
    node.mockTracker?.reset();
  } catch (err) {
    if (!acceptedXfail) failure ??= err;
  }

  node.passed = failure === undefined;
  node.error = failure ?? (acceptedXfail ? bodyFailure : null);
  endTrace(node);
  return failure;
}

function scheduleSubtest(parent: TestNode, child: TestNode, fn: TestFn, ownTodo: boolean): Promise<undefined> {
  const todoBefore = child.todoFlag;
  const run = async () => {
    if (child.options.skip) {
      child.finished = true;
      child.passed = true;
      return;
    }
    let failure: unknown;
    try {
      startTrace(child);
      await runOwnBeforeHooks(parent);
      failure = await executeTestNode(child, fn);
    } catch (err) {
      failure = err;
      traceHookError(child, "before", err);
      endTrace(child);
    }
    // Check the child's own todo (options.todo, test.todo(...) or t.todo()),
    // not the inherited todoFlag: a subtest that threw must still fail a
    // {todo:true} parent so bun:test under --todo reports Todo (failure rolls up).
    const isSkippedOrTodo = child.skipped || ownTodo || (child.todoFlag && !todoBefore);
    const { hasNonTodoFailure } = child;
    if (failure !== undefined && (!isSkippedOrTodo || hasNonTodoFailure)) {
      parent.hasNonTodoFailure ||= hasNonTodoFailure || !child.todoFlag;
      parent.failedSubtests++;
      parent.firstSubtestError ??= failure;
    }
  };
  const result = (parent.subtestChain = parent.subtestChain.then(run));
  return result.then(() => undefined);
}

function recordSuiteFailure(suite: TestNode, err: unknown) {
  suite.failedSubtests++;
  suite.firstSubtestError ??= err ?? makeTestFailure("suite failed");
}

// Awaits a node's subtest chain, including links appended while waiting.
async function drainSubtestChain(node: TestNode) {
  let chain;
  do {
    chain = node.subtestChain;
    try {
      await chain;
    } catch {
      // Failures are tracked through failedSubtests.
    }
  } while (chain !== node.subtestChain);
}

function scheduleSuiteSubtest(parent: TestNode, suite: TestNode, build: unknown, ownTodo: boolean): Promise<undefined> {
  // A describe()/suite() created while a test is running becomes a suite
  // subtest: its children were collected eagerly when the callback ran and are
  // already chained on the suite's own subtestChain; failures roll up here.
  const run = async () => {
    if (build !== undefined) {
      try {
        // An async describe() callback that rejects fails the suite (Node
        // awaits the suite build).
        await build;
      } catch (err) {
        recordSuiteFailure(suite, err);
        traceError(suite, err);
      }
    }
    try {
      await runOwnBeforeHooks(suite);
    } catch (err) {
      // A failing suite-level before hook fails the suite, like Node, which does not publish it.
      recordSuiteFailure(suite, err);
      traceHookError(suite, "before", err);
    }
    // Wait for children created during the callback and any they schedule.
    await drainSubtestChain(suite);
    for (const hook of suite.hooks.after) {
      try {
        await runHook(hook, suite, suite.getSuiteCtx());
      } catch (err) {
        recordSuiteFailure(suite, err);
        traceHookError(suite, "after", err);
      }
    }
    endTrace(suite);
    suite.finished = true;
    suite.passed = suite.failedSubtests === 0;
    // A todo suite's failures do not fail the owning test (Node).
    if (suite.failedSubtests > 0 && !ownTodo) {
      parent.hasNonTodoFailure ||= !suite.todoFlag;
      parent.failedSubtests++;
      parent.firstSubtestError ??= suite.firstSubtestError;
    }
  };
  const result = (parent.subtestChain = parent.subtestChain.then(run));
  return result.then(() => undefined);
}

// -----------------------------------------------------------------------------
// Registration with bun:test
// -----------------------------------------------------------------------------

function bunTest(): BunTest {
  return jest(Bun.main);
}

function bunTestOptions({ timeout }: TestNode) {
  // The node-style timeout is enforced by executeTestNode itself so that a
  // tiny timeout (e.g. 1ms) with a synchronous body still passes like in Node.
  // bun:test's own watchdog measures the whole wrapper, so it is only told
  // about timeouts that extend past its 5s default.
  if (timeout === Infinity) {
    // Node's "no timeout" must override bun:test's default (bun saturates it).
    return { timeout };
  }
  if (typeof timeout === "number" && Number.isFinite(timeout)) {
    // Keep bun:test's watchdog at or above both the node-style timeout and
    // bun's default so a lower `--timeout` cannot cut a node timeout short.
    return { timeout: Math.max(timeout, kBunTestDefaultTimeoutMs) };
  }
  return undefined;
}

function currentCollectionParent(): TestNode {
  const node = currentNode();
  if (node !== undefined && !node.isExecutionPhase && node.isSuite) {
    return node;
  }
  return getRootNode();
}

function createTopLevelTestRunner(declared: TestNode, fn: TestFn, declaredTodo = false) {
  // bun:test invokes this with a `done` callback because the function declares
  // one parameter.
  return (done: (error?: unknown) => void) => {
    // bun:test retries a test by calling it again.
    const node = new TestNode(declared.name, declared.parent, declared.options, false, false);
    node.ownTags = declared.ownTags;
    node.filePath = declared.filePath;
    // Under plain bun:test a describe.todo scope already handles its children's
    // todo verdict (FailBecauseTodoPassed under --todo), so don't override when
    // the flag was only inherited.
    const todoBefore = node.todoFlag;
    executeTestNode(node, fn).then(
      failure => {
        // A runtime t.skip()/t.todo() overrides bun:test's pass/fail accounting
        // (Node counts these as skip/todo even when the body threw); a declared
        // todo body's failure must reach bun:test's own todo accounting instead.
        if (node.hasNonTodoFailure) {
          done(failure);
          return;
        } else if (node.skipped) {
          markCurrentResult(false, done);
        } else if (node.todoFlag && !declaredTodo && !todoBefore) {
          markCurrentResult(true, done);
        } else {
          done(failure);
          return;
        }
        done(undefined);
      },
      err => done(err),
    );
  };
}

// t.test() escaped its parent. Node fails the late subtest and resolves the promise. Here it has no result of its own
// in the report, so it runs outside of the tree and a failure is an uncaught error.
async function addLateSubtest(add: typeof addTest, arg0: unknown, arg1: unknown, arg2: unknown, mode?: Mode) {
  const owner = new TestNode(kRootName, undefined, kDefaultOptions, false, true);
  const failure = await executeTestNode(owner, () => add(arg0, arg1, arg2, owner, mode));
  if (failure !== undefined) reportUncaughtException(owner.firstSubtestError ?? failure);
  return undefined;
}

function addTest(
  arg0: unknown,
  arg1: unknown,
  arg2: unknown,
  executionParent: TestNode | undefined,
  mode?: Mode,
): Promise<undefined> {
  let { name, options, fn } = parseTestArgs(arg0, arg1, arg2);
  if (mode === "expectFailure") options = { ...options, expectFailure: true };
  const { ownTags } = validateTestOptions(options);

  const runningNode = executionParent ?? currentNode();
  if (runningNode !== undefined) {
    if (runningNode.finished) {
      return addLateSubtest(addTest, arg0, arg1, arg2, mode);
    }
    if (runningNode.isRunning()) {
      // Subtest of a running test (or of an inline suite created inside one).
      const child = new TestNode(name, runningNode, options, false, true);
      child.ownTags = ownTags;
      if (mode === "skip" || options.skip) {
        // Chain onto subtestChain so the directive lands after earlier siblings.
        const chained = (runningNode.subtestChain = runningNode.subtestChain.then(() => {
          traceSkipped(child);
        }));
        return chained.then(() => undefined);
      }
      const ownTodo = mode === "todo" || !!options.todo;
      if (ownTodo) child.todoFlag = true;
      return scheduleSubtest(runningNode, child, fn, ownTodo);
    }
  }

  // Collection phase: register with bun:test.
  const parent = currentCollectionParent();
  const node = new TestNode(name, parent, options, false, false);
  node.ownTags = ownTags;
  traceRootOf(node);

  const { test } = bunTest();
  const passOptions = bunTestOptions(node);

  // Node merges .todo()/.skip() into the options and checks skip first, so
  // test.todo(name, { skip: true }, fn) is a skip.
  const effectiveMode = mode === "skip" || options.skip ? "skip" : mode === "todo" || options.todo ? "todo" : undefined;

  if (effectiveMode === "todo" || effectiveMode === "skip") {
    const register = effectiveMode === "todo" ? test.todo : test.skip;
    // Node runs todo bodies; bun:test only does so under --todo.
    const body = effectiveMode === "todo" ? createTopLevelTestRunner(node, fn, true) : kDefaultFunction;
    if (passOptions !== undefined) {
      register(name, body, passOptions);
    } else {
      register(name, body);
    }
    if (effectiveMode === "skip") traceSkipped(node);
    return Promise.resolve(undefined);
  }

  // Node's `only` (the option and the test.only()/describe.only() spellings)
  // is a no-op unless --test-only is passed, so it registers an ordinary
  // test/suite; bun:test's only() would skip siblings and is rejected in CI.
  const runner = createTopLevelTestRunner(node, fn);
  if (passOptions !== undefined) {
    test(name, runner, passOptions);
  } else {
    test(name, runner);
  }

  // Resolved eagerly rather than when the runner settles: bun:test never invokes
  // the runner for a test `--test-name-pattern` filters out, so a deferred tied
  // to it would hang an awaiting caller forever. Node resolves those too, and
  // the timing is unobservable under bun:test's collect-then-execute model.
  return Promise.resolve(undefined);
}

function addSuite(
  arg0: unknown,
  arg1: unknown,
  arg2: unknown,
  executionParent?: TestNode,
  mode?: Mode,
): Promise<undefined> {
  let { name, options, fn } = parseTestArgs(arg0, arg1, arg2);
  if (mode === "expectFailure") options = { ...options, expectFailure: true };
  const { ownTags } = validateTestOptions(options);

  const runningNode = executionParent ?? currentNode();
  if (runningNode !== undefined && runningNode.finished) {
    return addLateSubtest(addSuite, arg0, arg1, arg2, mode);
  }
  if (runningNode !== undefined && runningNode.isRunning()) {
    const suite = new TestNode(name, runningNode, options, true, true);
    suite.ownTags = ownTags;
    if (mode === "skip" || options.skip) {
      // Chain onto subtestChain so the directive lands after earlier siblings.
      const chained = (runningNode.subtestChain = runningNode.subtestChain.then(() => {
        traceSkipped(suite);
      }));
      return chained.then(() => undefined);
    }
    const ownTodo = mode === "todo" || !!options.todo;
    if (ownTodo) suite.todoFlag = true;
    // The suite's children must run after the parent's previously scheduled
    // subtests AND after the describe callback's own returned promise settles
    // (Node's Suite.run awaits buildPromise before iterating subtests). The
    // callback has not returned yet so its promise does not exist; seed the
    // chain through a gate the callback's settlement opens.
    const gate = Promise.withResolvers<void>();
    suite.subtestChain = runningNode.subtestChain.then(() => gate.promise);
    // Build the suite eagerly (Node also runs describe callbacks immediately),
    // collecting children onto the suite's own subtest chain.
    let build: unknown;
    try {
      startTrace(suite);
      build = runInTrace(suite, () => fn(suite.getSuiteCtx()));
    } catch (err) {
      // The callback threw after possibly registering children: fail the suite
      // but still schedule it so those children are awaited and rolled up.
      recordSuiteFailure(suite, err);
      traceError(suite, err);
    }
    if (build != null && typeof (build as PromiseLike<unknown>).then === "function") {
      // Attach a handler now: the real await happens when the suite's turn
      // comes, which can be many ticks later (no unhandled rejection).
      (build as Promise<void>).then(gate.resolve, gate.resolve);
    } else {
      gate.resolve();
      build = undefined;
    }
    return scheduleSuiteSubtest(runningNode, suite, build, ownTodo);
  }

  const parent = currentCollectionParent();
  const suiteNode = new TestNode(name, parent, options, true, false);
  suiteNode.ownTags = ownTags;
  traceRootOf(suiteNode);

  const { describe } = bunTest();

  // Node merges .todo()/.skip() into the options and checks skip first, so
  // describe.todo(name, { skip: true }, fn) is a skip.
  const effectiveMode = mode === "skip" || options.skip ? "skip" : mode === "todo" || options.todo ? "todo" : undefined;

  // Node never invokes a skipped suite's callback (it does run a todo one), so
  // the children are never declared and side effects in the body never happen.
  const body = effectiveMode === "skip" ? kDefaultFunction : fn;
  const wrapped = () =>
    isTraced() ? collectTracedSuite(suiteNode, body) : runWithNode(suiteNode, () => body(suiteNode.getSuiteCtx()));

  const passOptions = bunTestOptions(suiteNode);

  let register: RegisterSuite = describe;
  if (effectiveMode === "skip") register = describe.skip;
  else if (effectiveMode === "todo") {
    suiteNode.todoFlag = true;
    register = describe.todo;
  }

  if (passOptions !== undefined) {
    register(name, wrapped, passOptions);
  } else {
    register(name, wrapped);
  }
  return Promise.resolve(undefined);
}

// -----------------------------------------------------------------------------
// Public API
// -----------------------------------------------------------------------------

function test(arg0: unknown, arg1: unknown, arg2: unknown) {
  return addTest(arg0, arg1, arg2, undefined);
}

test.skip = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addTest(arg0, arg1, arg2, undefined, "skip");
};

test.todo = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addTest(arg0, arg1, arg2, undefined, "todo");
};

test.only = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addTest(arg0, arg1, arg2, undefined);
};

test.expectFailure = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addTest(arg0, arg1, arg2, undefined, "expectFailure");
};

function describe(arg0: unknown, arg1: unknown, arg2: unknown) {
  return addSuite(arg0, arg1, arg2, undefined);
}

describe.skip = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addSuite(arg0, arg1, arg2, undefined, "skip");
};

describe.todo = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addSuite(arg0, arg1, arg2, undefined, "todo");
};

describe.only = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addSuite(arg0, arg1, arg2, undefined);
};

describe.expectFailure = function (arg0: unknown, arg1: unknown, arg2: unknown) {
  return addSuite(arg0, arg1, arg2, undefined, "expectFailure");
};

function hookOwner(): TestNode {
  const node = currentNode();
  if (node !== undefined) {
    return node;
  }
  return getRootNode();
}

function hookArgFor(node: TestNode) {
  return node.isSuite && node.parent !== undefined ? node.getSuiteCtx() : node.getCtx();
}

function before(arg0: unknown, arg1: unknown) {
  const hook = createHook(arg0, arg1);
  const owner = hookOwner();
  if (owner.isRunning()) {
    owner.hooks.before.push(hook);
    if (owner.started && !owner.finished) {
      scheduleImmediateBeforeHook(owner, hook, hookArgFor(owner));
    }
    return;
  }
  const { beforeAll, afterAll } = bunTest();
  if (owner.parent === undefined) {
    // What the hook adds with t.after().
    afterAll(async () => {
      for (const added of owner.hooks.after.splice(0)) await runHook(added, owner, owner.getCtx());
    });
  }
  beforeAll((done: (error?: unknown) => void) => {
    Promise.resolve(runHook(hook, owner, hookArgFor(owner))).then(
      () => done(),
      err => {
        traceHookError(owner, "before", err);
        done(err ?? new Error("before hook failed"));
      },
    );
  });
}

function after(arg0: unknown, arg1: unknown) {
  const hook = createHook(arg0, arg1);
  const owner = hookOwner();
  if (owner.isRunning()) {
    owner.hooks.after.push(hook);
    return;
  }
  registerAfterAll(owner, hook);
}

function beforeEach(arg0: unknown, arg1: unknown) {
  hookOwner().hooks.beforeEach.push(createHook(arg0, arg1));
}

function afterEach(arg0: unknown, arg1: unknown) {
  hookOwner().hooks.afterEach.push(createHook(arg0, arg1));
}

const isBunTest: () => boolean = $bindgen("jest.bind.ts", "isBunTest");

function defineLazyProperty(target: object, name: string, load: () => unknown) {
  let value: unknown;
  Object.defineProperty(target, name, {
    __proto__: null,
    configurable: true,
    enumerable: true,
    get() {
      return (value ??= load());
    },
  });
}

// Ported from Node.js v26.12.1 lib/test.js
const inBunTest = isBunTest();
const runner = inBunTest
  ? { test, suite: describe, before, after, beforeEach, afterEach, getTestContext }
  : require("internal/test_runner/harness");
const exported = runner.test;

Object.assign(exported, {
  after: runner.after,
  afterEach: runner.afterEach,
  before: runner.before,
  beforeEach: runner.beforeEach,
  describe: runner.suite,
  getTestContext: runner.getTestContext,
  it: exported,
  run: function run(options?: object) {
    return require("internal/test_runner/runner").run(options);
  },
  suite: runner.suite,
  test: exported,
});

defineLazyProperty(exported, "mock", inBunTest ? createFileMockTracker : createMockTracker);
defineLazyProperty(exported, "snapshot", () => {
  const { setDefaultSnapshotSerializers, setResolveSnapshotPath } = require("internal/test_runner/snapshot");
  return { __proto__: null, setDefaultSnapshotSerializers, setResolveSnapshotPath };
});
defineLazyProperty(exported, "assert", () => ({
  __proto__: null,
  register: inBunTest ? registerCustomAssertion : require("internal/test_runner/assert").register,
}));

export default exported;
