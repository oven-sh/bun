// Bun's module loader, for a program that src/modules has linked. The program gets the declarations that it needs.
// Modules are known by number, and only the computed loads see their values, so that types do not mix here.
// The names in capitals are constants of src/modules/link.ts.

var __modules = [];
/** `make` runs a file that is no ES module, `link` checks the imports, and `run` is the body. Each is dropped after its use. */
function __addModule(path, imports, awaits, make, link, run) {
  __modules.push({
    path,
    imports,
    awaits,
    make,
    link,
    run,
    status: NEW,
    hasFailed: false,
    // A synchronous load makes the module object of a CommonJS file at once. It is gone if the file then throws for a `require`.
    isPrepared: false,
    isGone: false,
    isEmpty: false,
    hasRun: false,
    isAskedFor: false,
    error: undefined,
    walk: 0,
    index: 0,
    ancestor: 0,
    root: __modules.length,
    order: 0,
    pending: 0,
    parents: [],
    waiters: [],
    steps: NESTS && { fetch: __newStep(), record: __newStep(), load: undefined, loaded: [], hasThrown: false },
  });
}
/** The compiler knows the body of a module by this name. */
var __esm = body => body;

// Loading goes by breadth, and runs the CommonJS files before any ES module.
// Except for a `require`, each of them waits for those that are imported ahead of it, as in src/jsc/import_order.rs.

function __startLoad(n, isSync) {
  const load = { queue: [], at: 0, done: 0, seen: [], turns: undefined, failed: -1, isSync };
  __request(load, n);
  if (!isSync && __modules[n].status < LOADED) (__addTurns(n, (load.turns = []), ++__walks), __takeTurns(load));
  return load;
}
var __walks = 0;
function __addTurns(n, turns, walk) {
  const m = __modules[n];
  if (m.status >= LOADED || m.walk === walk) return;
  m.walk = walk;
  if (m.make) turns.push(n);
  for (const k of m.imports) __addTurns(k, turns, walk);
}
function __takeTurns({ turns, seen, queue }) {
  while (turns.length && (__modules[turns[0]].status >= LOADED || seen.includes(turns[0]))) queue.push(turns.shift());
}
function __request(load, n) {
  if (load.seen.includes(n)) return;
  load.seen.push(n);
  if (FORMS) __importedForm(n);
  const m = __modules[n];
  if (m.status === NEW) ((m.status = FETCHING), (m.isPrepared = load.isSync), (m.isGone = false));
  else if (m.status === FETCHING && load.isSync) (__make(m), __made(m));
  if (m.status < LOADED && (load.isSync || !m.make)) load.queue.push(n);
  // Another load has come this far.
  if (m.status === FETCHED) for (const k of m.imports) __request(load, k);
}
function __make(m) {
  const { make } = m;
  try {
    if (make && !m.hasFailed) make((m.isEmpty = m.isPrepared && m.isGone));
  } catch (error) {
    if (m.status === FETCHING) ((m.hasFailed = true), (m.error = error));
  }
}
function __made(m) {
  m.make = undefined;
  if (m.status === FETCHING) m.status = FETCHED;
}
function __nextLevel(load) {
  const level = load.queue.slice(load.done, (load.done = load.at));
  for (const n of level) __made(__modules[n]);
  for (const n of level) {
    if (__modules[n].hasFailed && load.failed < 0) load.failed = n;
    for (const k of __modules[n].imports) __request(load, k);
  }
  if (load.turns) __takeTurns(load);
}
/** Up to the next file that runs. The build can stop between two of these. */
function __loadNext(load) {
  for (let hasRun = false; !hasRun && load.at < load.queue.length;) {
    const m = __modules[load.queue[load.at++]];
    hasRun = m.make !== undefined;
    __make(m);
    if (load.at === load.queue.length) __nextLevel(load);
  }
}
function __finishLoad(load) {
  while (load.at < load.queue.length) __loadNext(load);
  if (load.failed >= 0) throw __modules[load.failed].error;
  for (const n of load.queue) if (__modules[n].status < LOADED) __modules[n].status = LOADED;
  __linkGraph(load.seen[0]);
}
function __linkGraph(root) {
  const linked = [];
  __link(root, linked);
  for (const n of linked) {
    const m = __modules[n];
    m.link = undefined;
    m.status = m.run ? LINKED : EVALUATED;
  }
}
function __link(n, linked) {
  const { status, imports, link } = __modules[n];
  if (status >= LINKED || linked.includes(n)) return;
  linked.push(n);
  for (const k of imports) __link(k, linked);
  if (link) link();
}
/** Of the numbers of two bindings that stars bring, where 0 is none and -1 is an ambiguous one. */
var __either = (a, b) => (!a ? b : !b || a === b ? a : -1);
function __refuseLink(message) {
  throw new SyntaxError(message);
}

// Where a file that is being imported requires a module, one load runs inside another and may finish that one too.
// The order then depends on every promise of JSModuleLoader.cpp, so such a program has a step for each.

/** Of the innermost load that does not wait for jobs. */
var __tasks;
var __isSync = false;
var __newStep = () => ({ isDone: false, failed: -1, reactions: [] });
/** Other threads read the files of an asynchronous load, which arrive one at a time. */
var __fetches = [];
var __turns = [];
function __nextFetch() {
  while (__turns.length && __modules[__turns[0]].steps.fetch.isDone) __turns.shift();
  const at = __fetches.findIndex(n => !__modules[n].make || n === __turns[0]);
  return __modules[__fetches.splice(Math.max(at, 0), 1)[0]].steps.fetch;
}
var __queuedTasks = 0;
function __enqueue(task) {
  const counts = +!__isSync;
  const run = () => {
    task();
    __queuedTasks -= counts;
    while (counts && !__queuedTasks && __fetches.length) __finish(__nextFetch(), -1);
  };
  __queuedTasks += counts;
  __tasks ? __tasks.push(run) : Promise.resolve().then(run);
}
var __after = (step, task) => void (step.isDone ? __enqueue(task) : step.reactions.push(task));
/** `failed` is the module that has the error, or -1. */
function __finish(step, failed) {
  if (step.isDone) return;
  [step.isDone, step.failed] = [true, failed];
  for (const task of step.reactions.splice(0)) __enqueue(task);
}
var __filesMade = 0;
var __beingMade = [];
var __leadsToRunningFile = (n, seen) =>
  !seen.includes(n) &&
  (seen.push(n), __beingMade.includes(n) || __modules[n].imports.some(k => __leadsToRunningFile(k, seen)));
/** Until the result is called, another load may make the file again. */
function __makeRecord(n) {
  const m = __modules[n];
  let [fails, error] = [false, undefined];
  __beingMade.push(n);
  try {
    if (m.make) (__filesMade++, m.make((m.isEmpty = (m.isPrepared || m.steps.hasThrown) && m.isGone)));
  } catch (thrown) {
    [fails, error, m.steps.hasThrown] = [true, thrown, true];
  }
  __beingMade.pop();
  return () => {
    if (m.steps.record.isDone) return;
    [m.hasFailed, m.error] = [fails, error];
    (__made(m), __finish(m.steps.record, fails ? n : -1));
  };
}
function __startFetch(n) {
  const m = __modules[n];
  if (FORMS) __importedForm(n);
  [m.status, m.isPrepared, m.isGone] = [FETCHING, __isSync, false];
  __after(m.steps.fetch, () => m.steps.record.isDone || __enqueue(__makeRecord(n)));
}
/** As hostLoadImportedModule. */
function __loadImported(n, onLoad) {
  const m = __modules[n];
  const [{ fetch, record }, result] = [m.steps, __newStep()];
  const follow = step => __after(step, () => (step.failed < 0 && onLoad(), __finish(result, step.failed)));
  if (m.status === NEW) (__startFetch(n), __isSync ? __enqueue(() => __finish(fetch, -1)) : __fetches.push(n));
  else if (__isSync && !record.isDone) fetch.isDone ? __makeRecord(n)() : __finish(fetch, -1);
  const { load } = m.steps;
  if (load) return record.isDone && record.failed < 0 ? (onLoad(), load) : (follow(load), result);
  __after(record, () => (record.failed < 0 ? follow(__loadRequested(n)) : __finish(result, n)));
  return (m.steps.load = result);
}
/** As innerModuleLoading. */
function __loadRequested(root) {
  const [result, visited, work] = [__newStep(), new Set(), []];
  let [pending, isDraining] = [1, false];
  function request({ loaded }, k) {
    if (loaded.includes(k)) return visit(k);
    const step = __loadImported(k, () => (loaded.push(k), visit(k)));
    if (!loaded.includes(k)) __after(step, () => step.failed < 0 || __finish(result, step.failed));
  }
  function visit(first) {
    if ((work.push(first), isDraining)) return;
    for (isDraining = true; work.length; pending--) {
      const m = __modules[work.pop()];
      if (m.status >= LOADED || visited.has(m)) continue;
      (visited.add(m), (pending += m.imports.length));
      for (const k of m.imports) request(m.steps, k);
    }
    if (((isDraining = false), pending)) return;
    for (const m of visited) if (m.status < LOADED) m.status = LOADED;
    __finish(result, -1);
  }
  return (visit(root), result);
}
/** `action` is called in whichever load finishes this one. */
function __loadRoot(n, action, isEntry = false) {
  const [m, outcome] = [__modules[n], { step: __newStep(), fails: false, error: undefined }];
  const finish = ({ failed }) => {
    try {
      if (failed >= 0) throw __modules[failed].error;
      (__linkGraph(n), action());
    } catch (error) {
      [outcome.fails, outcome.error] = [true, error];
    }
    __finish(outcome.step, -1);
  };
  if (!__isSync) __addTurns(n, __turns, ++__walks);
  else if (m.status === FETCHING) __finish(m.steps.fetch, -1);
  __enqueue(() => {
    if (m.status === NEW) (__startFetch(n), __finish(m.steps.fetch, -1));
    const step = __loadImported(n, () => void __loadRequested(n));
    // The load of the entry takes one step more than that of a require inside it.
    __after(step, () => (isEntry && __isSync ? __enqueue(() => finish(step)) : finish(step)));
  });
  return outcome;
}
var __outcomeOf = outcome => void (outcome.fails && __throw(outcome.error));
var __whenLoaded = ({ step }) => new Promise(resolve => __after(step, () => resolve()));
function __startEntry(usesJobs) {
  if (!usesJobs) __tasks = [];
  return __loadRoot(0, () => CYCLES && __isSync && __evaluate(0, []), true);
}
/** As `__loadNext`. */
function __stepEntry() {
  for (const before = __filesMade; __tasks.length && before === __filesMade;) __tasks.shift()();
}
function __finishEntry(outcome) {
  while (__tasks?.length) __stepEntry();
  __tasks = undefined;
  __outcomeOf(outcome);
}
function __loadInside(n) {
  const [m, outer, wasSync] = [__modules[n], __tasks, __isSync];
  const load = () => {
    const outcome = __loadRoot(n, () => __evaluateNow(n));
    while (__tasks.length) __tasks.shift()();
    return (__outcomeOf(outcome), outcome.step.isDone || m.status >= EVALUATING);
  };
  [__tasks, __isSync] = [[], true];
  try {
    // What it waits for is in the queue of another load.
    if (!load() && (__leadsToRunningFile(n, []) || ((m.steps.load = undefined), !load()))) __refuseAsync(m);
  } finally {
    [__tasks, __isSync] = [outer, wasSync];
  }
}
async function __loadInSteps(n, gated, own) {
  if (__tasks && !__isSync) await 0;
  const outcome = __loadRoot(n, () => __isSync && __evaluate(n, gated));
  await __whenLoaded(outcome);
  __outcomeOf(outcome);
  if (LEADS && __isInDoubt(own)) for (let job = 0; job < 256; job++) await 0;
  LEADS ? __evaluateFor(own) : __evaluate(n, gated);
  await (AWAITS ? __completion(n) : 0);
  for (let job = 0; job < 2; job++) await 0;
}

// Evaluation follows the specification.

var __visits = 0;
/** It does not wait for the `gated` modules that have begun, which may be waiting for it. */
function __evaluate(n, gated) {
  const stack = [];
  try {
    __visit(__modules[n].root, stack, AWAITS ? gated.filter(k => __modules[k].order) : gated);
  } catch (error) {
    for (const k of stack) __reject(__modules[k], error);
    throw error;
  }
}
function __visit(n, stack, gated) {
  const m = __modules[n];
  if (m.hasFailed) throw m.error;
  if (m.status >= EVALUATING) return;
  m.status = EVALUATING;
  m.index = m.ancestor = ++__visits;
  stack.push(n);
  for (const k of DEFERS ? __prerequisites(n) : m.imports) {
    __visit(k, stack, gated);
    const other = __modules[__modules[k].root];
    if (other.hasFailed) throw other.error;
    if (other.ancestor < m.ancestor && stack.includes(k)) m.ancestor = other.ancestor;
    if (AWAITS && other.order && !gated.includes(k) && !(LEADS && gated.includes(other.root)))
      (m.pending++, other.parents.push(n));
  }
  if (AWAITS && (m.pending || m.awaits)) m.order = ++__visits;
  if (!m.pending) __run(m);
  for (let k = -1; m.ancestor === m.index && k !== n;) {
    k = stack.pop();
    __modules[k].status = EVALUATED;
    __modules[k].root = n;
  }
}
function __run(m) {
  const { run } = m;
  m.run = undefined;
  if (run) run();
}
/** The modules that have begun to await, by the promises of their bodies. */
var __bodies = new Map();
var __noteBody = (m, promise) => (__bodies.set(promise, __modules.indexOf(m)), promise);
var __isUnderWay = n => __modules[n].order > 0 && !__modules[n].pending;
/** How many import()s have been called, and the number of the latest that got to its modules. */
var __asked = 0;
var __arrived = 0;
/** The referrer is listed first, and then the modules that seem to wait for the import(). */
function __newRequest(n, listed) {
  const referrer = listed.length > 0 && __modules[listed[0]].order > 0 ? listed[0] : -1;
  return {
    n,
    referrer,
    guessed: listed.slice(1),
    number: ++__asked,
    promise: undefined,
    since: 0,
    end: 0,
    races: false,
  };
}
function __waitingFor({ promise, guessed }, watches) {
  const [leads, found] = [__later.leadsOf?.(promise, watches), []];
  if (watches) __patience -= (leads?.length ?? 0) + 8;
  if (leads) for (const lead of leads) if (__bodies.has(lead)) found.push(__bodies.get(lead));
  if (!leads || leads.includes(promise)) for (const n of guessed) if (__isUnderWay(n)) found.push(n);
  return found;
}
function __withParents(modules) {
  const found = new Set(modules);
  for (const n of found) for (const k of __modules[n].parents) found.add(k);
  return found;
}
/** An import() waits neither for a referrer that was pending, nor for the modules that wait for it. */
function __gatedBy(own) {
  const gated = __withParents(__waitingFor(own, false));
  return own.referrer >= 0 && __modules[own.referrer].root === own.referrer ? gated.add(own.referrer) : gated;
}
/** Whether it would wait for a module that only seems to wait for it. Bun reads files meanwhile, so that one gets some more jobs. */
function __isInDoubt(own) {
  if (__modules[own.n].status >= EVALUATING || !own.guessed.some(__isUnderWay)) return false;
  const [gated, reached] = [__gatedBy(own), new Set([own.n])];
  for (const k of reached) {
    const m = __modules[k];
    if (gated.has(k) || gated.has(m.root)) continue;
    if (m.order && own.guessed.includes(k)) return true;
    if (m.status < EVALUATING || __modules[m.root].order) for (const next of m.imports) reached.add(next);
  }
  return false;
}

// In Bun, it depends on the time that files take whether a module awaits an import() early enough. Here it is never too late.

/** The import()s that wait for their modules, and how much work may go into looking at them again. */
var __watched = new Set();
var __patience = 0;
var __isWatching = false;
function __evaluateFor(own) {
  own.races = __asked > own.number || __arrived + 1 !== own.number;
  __arrived = Math.max(__arrived, own.number);
  own.since = __visits;
  __evaluate(own.n, __modules[own.n].status < EVALUATING ? [...__gatedBy(own)] : []);
  own.end = __visits;
  const root = __modules[__modules[own.n].root];
  if (!root.order) return;
  // A guess is not enough to undo what another import() has decided.
  if (own.end === own.since) own.guessed = [];
  // Of a crowd that asks for the same modules, most are only looked at once.
  if (own.end > own.since || __watched.size < 256) {
    __patience = __watched.size ? __patience + 1024 : 1 << 18;
    __watched.add(own);
    root.waiters.push(() => void __watched.delete(own));
  }
  if (!__isWatching) __followLeads();
  __untie(own);
}
async function __followLeads() {
  __isWatching = true;
  for (let next; (next = __later.nextLead?.());) {
    await next;
    for (const own of __watched) {
      if (__patience <= 0) break;
      __untie(own);
    }
  }
}
/** Whether Bun might have begun the one module before an import() came to the other. */
function __mightSkip(k, parent, isWaiting) {
  for (const { since, end, races } of __watched)
    if (parent.order > since && parent.order <= end) return __modules[k].order <= since || (races && isWaiting);
  return false;
}
function __untie(own) {
  const [waiting, freed] = [__waitingFor(own, true), []];
  if (!waiting.length) return;
  const [above, below] = [__withParents(waiting), new Set([__modules[own.n].root])];
  for (const n of below) {
    __patience -= above.size;
    for (const k of above) {
      const { parents } = __modules[k];
      if (!parents.includes(n)) continue;
      if (!__mightSkip(k, __modules[n], waiting.includes(k))) below.add(k);
      else while (parents.includes(n)) (parents.splice(parents.indexOf(n), 1), freed.push(n));
    }
  }
  __release(freed);
}
/** The body of a module that awaits. */
var __awaiting = (n, body) => () =>
  void (LEADS ? __noteBody(__modules[n], body()) : body()).then(
    () => __fulfill(__modules[n]),
    error => __reject(__modules[n], error),
  );
/** What a `require` runs before it returns, ahead of all jobs. */
var __resumed = [];
var __soon = job => void (__requiring ? __resumed.push(job) : Promise.resolve().then(job));
/** A body that yields what it awaits. Under a `require`, Bun does not wait for a promise that has settled. */
var __stepping = (n, body) => () => __goOn(__modules[n], body(), false, undefined);
var __goOn = (m, steps, throws, value) =>
  LEADS ? __noteBody(m, __step(m, steps, throws, value)) : __step(m, steps, throws, value);
async function __step(m, steps, throws, value) {
  for (;;) {
    try {
      const result = throws ? steps.throw(value) : steps.next(value);
      if (result.done) return __soon(() => __fulfill(m));
      value = result.value;
    } catch (error) {
      return __soon(() => __reject(m, error));
    }
    const status =
      __requiring && value instanceof Promise && value.constructor === Promise ? Bun.peek.status(value) : "pending";
    if (status === "rejected") value.catch(() => {});
    if (status !== "pending") return __soon(() => __goOn(m, steps, status === "rejected", Bun.peek(value)));
    try {
      ((value = await value), (throws = false));
    } catch (error) {
      ((value = error), (throws = true));
    }
  }
}
function __resumeFrom(first) {
  while (__resumed.length > first) __resumed.splice(first, 1)[0]();
}
function __settle(m) {
  m.order = 0;
  for (const waiter of m.waiters) waiter();
}
function __reject(m, error) {
  if (m.hasFailed) return;
  m.status = EVALUATED;
  m.hasFailed = true;
  m.error = error;
  if (AWAITS) __settle(m);
  if (AWAITS) for (const k of m.parents) __reject(__modules[k], error);
}
function __fulfill(m) {
  if (m.hasFailed) return;
  __settle(m);
  __release(m.parents);
}
function __release(parents) {
  const ready = [];
  __gather(parents, ready);
  for (const next of ready.sort((a, b) => a.order - b.order))
    try {
      if (next.hasFailed) continue;
      __run(next);
      if (!next.awaits) __settle(next);
    } catch (error) {
      __reject(next, error);
    }
}
function __gather(parents, ready) {
  for (const k of parents) {
    const parent = __modules[k];
    if (parent.hasFailed || __modules[parent.root].hasFailed || --parent.pending) continue;
    ready.push(parent);
    if (!parent.awaits) __gather(parent.parents, ready);
  }
}
function __completion(n) {
  const m = __modules[__modules[n].root];
  return new Promise((resolve, reject) => {
    const answer = () => (m.hasFailed ? reject(m.error) : resolve());
    m.order ? m.waiters.push(answer) : answer();
  });
}

// A deferred module is loaded and linked like any other. It runs when its namespace is first used, except for what awaits.

/** The imports of a module that defers some, with the complements of those. */
var __phases = new Map();
function __prerequisites(n) {
  if (!__phases.has(n)) return __modules[n].imports;
  const found = [];
  for (const k of __phases.get(n)) k < 0 ? __findAwaiting(~k, found, ++__walks) : found.includes(k) || found.push(k);
  return found;
}
var __hasFinished = m => m.status === EVALUATED && !__modules[m.root].order;
function __findAwaiting(n, found, walk) {
  const m = __modules[n];
  if (m.walk === walk || m.status === EVALUATING || __hasFinished(m)) return;
  m.walk = walk;
  if (!m.awaits) for (const k of m.imports) __findAwaiting(k, found, walk);
  else if (!found.includes(n)) found.push(n);
}
function __canRunNow(n, walk) {
  const m = __modules[n];
  if (m.walk === walk || __hasFinished(m)) return true;
  m.walk = walk;
  return m.status === LINKED && !m.awaits && m.imports.every(k => __canRunNow(k, walk));
}
function __evaluateDeferred(n) {
  if (__hasFinished(__modules[n]) && !__modules[n].hasFailed) return;
  if (!__canRunNow(n, ++__walks)) throw new TypeError("Unable to synchronously evaluate deferred module");
  __evaluate(n, []);
}
function __importDeferred(n, namespace) {
  const own = LEADS && __newRequest(n, []);
  const promise = __loadDeferred(n, namespace, own);
  if (LEADS) own.promise = promise;
  return promise;
}
async function __loadDeferred(n, namespace, own) {
  for (let job = 0; job < 8; job++) await 0;
  if (NESTS) {
    const outcome = __loadRoot(n, () => {});
    (await __whenLoaded(outcome), __outcomeOf(outcome));
  } else __finishLoad(__startLoad(n, false));
  if (__modules[n].hasFailed) throw __modules[n].error;
  const awaiting = [];
  __findAwaiting(n, awaiting, ++__walks);
  await Promise.all(awaiting.map(k => (LEADS ? __evaluateFor({ ...own, n: k }) : __evaluate(k, []), __completion(k))));
  return __deferred(n, namespace);
}
var __deferredNamespaces = new Map();
function __deferred(n, namespace) {
  if (__deferredNamespaces.has(n)) return __deferredNamespaces.get(n);
  const members = Object.create(null);
  for (const name of Object.getOwnPropertyNames(namespace()))
    if (name !== "then") Object.defineProperty(members, name, { get: () => namespace()[name], enumerable: true });
  const [target, traps] = __exoticParts(members, "Deferred Module");
  for (const name of ["get", "has", "ownKeys", "getOwnPropertyDescriptor", "defineProperty", "deleteProperty"]) {
    const trap = traps[name] ?? Reflect[name];
    traps[name] = (_, key, more) => (
      typeof key === "symbol" || key === "then" || __evaluateDeferred(n),
      trap(target, key, more)
    );
  }
  return __deferredNamespaces.set(n, new Proxy(target, traps)).get(n);
}

/** The one that has run one of its imports and has yet to evaluate. The others wait, so that the files of two graphs do not mix. */
var __leadingLoad;
/** How many ES modules are being required. */
var __requiring = 0;
function __loadLater(n, gated) {
  const outer = CONTEXTS && __later.swapContext?.(undefined);
  const own = LEADS && __newRequest(n, gated);
  if (NESTS) __modules[n].isAskedFor ||= __requiring > 0;
  const promise = NESTS ? __loadInSteps(n, gated, own) : __loadInLevels(n, gated, own);
  if (LEADS) own.promise = promise;
  if (CONTEXTS) __later.swapContext?.(outer);
  return promise;
}
/** This takes as many jobs as it does in an executable of AOT. */
async function __loadInLevels(n, gated, own) {
  const load = __startLoad(n, false);
  const isUnderRequire = __requiring > 0;
  let jobs = 4;
  while (load.at < load.queue.length) {
    for (let job = 0; job < 2; job++) await 0;
    // Bun has fetched it by the end of that `require`.
    if (isUnderRequire && !load.at && __modules[n].status >= LINKED) {
      jobs = 2;
      break;
    }
    while (load.at < load.queue.length) {
      const m = __modules[load.queue[load.at++]];
      while (m.make && __leadingLoad && __leadingLoad !== load) await 0;
      if (m.make && load.at > 1) __leadingLoad = load;
      __make(m);
    }
    for (let job = 0; job < 2; job++) await 0;
    __nextLevel(load);
  }
  while (jobs--) await 0;
  while (__leadingLoad && __leadingLoad !== load) await 0;
  __leadingLoad = undefined;
  __finishLoad(load);
  if (LEADS && __isInDoubt(own)) for (let job = 0; job < 256; job++) await 0;
  LEADS ? __evaluateFor(own) : __evaluate(n, gated);
  await (AWAITS ? __completion(n) : 0);
  for (let job = 0; job < 2; job++) await 0;
}
/** `copy` takes the members that the program may replace. */
async function __importBuiltin(copy) {
  await 0;
  copy();
}
function __loadNow(n) {
  if (__modules[n].status < LINKED) NESTS ? __loadInside(n) : __finishLoad(__startLoad(n, true));
  __evaluateNow(n);
}
function __evaluateNow(n) {
  const m = __modules[n];
  const first = STEPS ? __resumed.length : 0;
  __requiring++;
  try {
    __evaluate(n, []);
  } finally {
    if (STEPS) __resumeFrom(first);
    __requiring--;
  }
  if (STEPS && m.hasFailed) throw m.error;
  if (AWAITS && m.order) __refuseAsync(m);
}
function __refuseAsync(m) {
  const error = new TypeError(`require() async module "${m.path}" is unsupported. use "await import()" instead.`);
  error.code = "ERR_REQUIRE_ASYNC_MODULE";
  throw error;
}
function __notFound(name, from, isImport) {
  const what = isImport && name[0] !== "." && name[0] !== "/" ? "package" : "module";
  const error = new Error(
    `Cannot find ${what} '${name}'${isImport ? " imported from " : "\nRequire stack:\n- "}${from}`,
  );
  error.name = "ResolveMessage";
  error.code = isImport ? "ERR_MODULE_NOT_FOUND" : "MODULE_NOT_FOUND";
  error.specifier = name;
  error.referrer = from;
  return error;
}
function __throw(error) {
  throw error;
}

// Bindings and namespaces

function __tooEarly(name) {
  throw new ReferenceError(`Cannot access '${name}' before initialization.`);
}
/** In the place of an import that is assigned. */
var __readOnly = Object.freeze({ value: undefined });
var __isObject = value => (typeof value === "object" && value !== null) || typeof value === "function";
/** A function with such a name sees what the program has put in the place of a built-in. */
var __copyForCaller = (to, from, key) => (to[key] = from[key]);
/** What an import finds in the exports of a CommonJS file. */
function __exportsOf(exports, heedsMark) {
  const found = Object.create(null);
  found.default = exports;
  if (!__isObject(exports)) return found;
  const isMarked =
    heedsMark &&
    !Object.getOwnPropertyDescriptor(exports, "__esModule")?.get &&
    exports.__esModule &&
    !(MARKS && __marked.includes(exports));
  const keys = Object.getOwnPropertyNames(exports);
  const isPlain = typeof exports === "object" && keys.every(key => !Object.getOwnPropertyDescriptor(exports, key)?.get);
  for (const key of keys) {
    const member = Object.getOwnPropertyDescriptor(exports, key);
    if (!member || key === (isMarked ? "__esModule" : "default")) continue;
    if (!isPlain && (key === "constructor" || (!member.enumerable && (isMarked || member.get)))) continue;
    try {
      __copyForCaller(found, exports, key);
    } catch {
      found[key] = undefined;
    }
  }
  return found;
}
/** The namespaces that have been required, or that the program has marked. An import does not see that. */
var __marked = [];
var __mark = namespace => (__marked.includes(namespace) || __marked.push(namespace), namespace);
function __setMark(value) {
  if (value) __mark(this);
  else if (__marked.includes(this)) __marked.splice(__marked.indexOf(this), 1);
}
var __aboveNamespaces = Object.create(null, {
  __esModule: {
    get() {
      return (MARKS && __marked.includes(this)) || undefined;
    },
    set: SETS_MARKS ? __setMark : undefined,
  },
  [Symbol.for("nodejs.util.inspect.custom")]: {
    value() {
      const copy = Object.assign(
        Object.create(Object.create(null)),
        ((REFLECTS || DEFERS) && __membersOf.get(this)) || this,
      );
      return Object.defineProperty(copy, Symbol.toStringTag, { value: "Module" });
    },
  },
});
/** The members are getters, or values that never change. */
function __namespace(members) {
  if (REFLECTS) return __exotic(Object.setPrototypeOf(members, null));
  // As "withoutFrost" of src/loader.ts.
  if (ASKS_IF_FROZEN && Object.keys(members).length)
    return Object.seal(Object.defineProperty(members, Symbol.toStringTag, { value: "Module", writable: true }));
  return Object.freeze(Object.defineProperty(members, Symbol.toStringTag, { value: "Module" }));
}
/** See src/namespaces.ts. A statement of its own would keep all that follows from being prebuilt. */
function __withRules(rules, namespace) {
  __later.markNamespace?.(namespace, rules);
  return namespace;
}
/** For a built-in module that may have more members than the build knows of. */
function __grownNamespace(known, module) {
  const added = Object.create(null);
  for (const name of Object.keys(module)) if (!(name in known)) added[name] = module[name];
  return __mergedNamespace(known, [added]);
}
/** A name that two of the `copies` have is ambiguous. Each of `known` says whether it is there, and reads it. */
function __mergedNamespace(known, copies) {
  const [members, names] = [Object.create(__aboveNamespaces), new Set(Object.keys(known))];
  for (const copy of copies) for (const name in copy) if (name !== "default") names.add(name);
  for (const name of [...names].sort()) {
    const holders = copies.filter(copy => name in copy);
    if (name in known ? known[name][0] : holders.length === 1)
      Object.defineProperty(members, name, { get: known[name]?.[1] ?? (() => holders[0][name]), enumerable: true });
  }
  return __namespace(members);
}
function __copiedNamespace(copy) {
  const members = Object.create(__aboveNamespaces);
  for (const name of Object.keys(copy).sort())
    Object.defineProperty(members, name, { value: copy[name], enumerable: true });
  return __namespace(members);
}
/** By target, which is what printers see. */
var __membersOf = new Map();
/** For a program that looks closely. */
function __exotic(members) {
  const [target, traps] = __exoticParts(members, "Module");
  return new Proxy(target, traps);
}
function __exoticParts(members, tag) {
  const target = Object.create(__aboveNamespaces, { [Symbol.toStringTag]: { value: tag } });
  const names = Object.keys(members).sort();
  for (const name of names) Object.defineProperty(target, name, { writable: true, enumerable: true });
  const refresh = key => void (key in members && (target[key] = members[key]));
  __membersOf.set(target, members);
  const traps = {
    get: (_, key, self) => (key in members ? members[key] : Reflect.get(target, key, self)),
    set: (_, key, value, self) =>
      SETS_MARKS && key === "__esModule" && !(key in members) && (__setMark.call(self, value), true),
    ownKeys: () => [...names, Symbol.toStringTag],
    getOwnPropertyDescriptor: (_, key) => (refresh(key), Reflect.getOwnPropertyDescriptor(target, key)),
    defineProperty(_, key, wanted) {
      refresh(key);
      const changes = wanted.writable === false || ("value" in wanted && !Object.is(wanted.value, target[key]));
      return !(key in members && changes) && Reflect.defineProperty(target, key, wanted);
    },
  };
  return [Object.preventExtensions(target), traps];
}

// CommonJS

var __mainModule;
/** The program may change that of `process`. */
var __processMain;
var __cachedModules = 0;
var __directoryOf = path => path.slice(0, Math.max(path.lastIndexOf("/"), 0)) || "/";
function __pathsFor(filename) {
  const paths = [];
  for (let path = __directoryOf(filename); path !== "/"; path = __directoryOf(path))
    if (!path.endsWith("/node_modules")) paths.push(path + "/node_modules");
  return (paths.push("/node_modules"), paths);
}
/** As in Bun, its own keys are only "exports" and "require". A bundle has this class too. */
var __Module = class Module {
  #id;
  #filename;
  #path;
  #paths;
  #loaded;
  #parent;
  #children;
  constructor(filename = "", parent = undefined, isLoaded = false) {
    if (FORWARDS) parent = __parentFor(filename, parent);
    this.exports = {};
    this.#id = parent === null ? "." : filename;
    this.#filename = filename;
    this.#loaded = isLoaded;
    this.#parent = parent;
    if (COMPUTES) this.require = __loaderOf(this);
    else if (LENDS) this.require = name => __loadFor(name, this);
    if (isLoaded && parent === null && filename === MAIN) __mainModule = __processMain = this;
    if (RELATIVES && isLoaded && parent === null) __cachedModules++;
  }
  get children() {
    return #filename in this ? (this.#children ??= []) : undefined;
  }
  set children(value) {
    if (#filename in this) this.#children = value;
  }
  get filename() {
    return #filename in this ? this.#filename : undefined;
  }
  set filename(value) {
    if (#filename in this) ((this.#path = this.path), (this.#filename = `${value}`));
  }
  get id() {
    return #filename in this ? this.#id : undefined;
  }
  set id(value) {
    if (#filename in this) this.#id = `${value}`;
  }
  get loaded() {
    return #filename in this ? this.#loaded : undefined;
  }
  set loaded(value) {
    if (#filename in this) this.#loaded = !!value;
  }
  get parent() {
    return #filename in this ? this.#parent : undefined;
  }
  set parent(value) {
    if (#filename in this) this.#parent = value instanceof Module ? value : this.#id === "." ? null : undefined;
  }
  get path() {
    return #filename in this ? (this.#path ??= __directoryOf(this.#filename)) : undefined;
  }
  set path(value) {
    if (#filename in this) this.#path = `${value}`;
  }
  get paths() {
    return #filename in this ? (this.#paths ??= __pathsFor(this.#filename)) : undefined;
  }
  set paths(value) {
    if (#filename in this) this.#paths = value;
  }
};
function __withMain(load) {
  const isLoader = typeof load === "function" && (load === __module || (!("main" in load) && load.resolve));
  return isLoader ? { main: __mainModule } : load;
}
function __withMainModule(holder) {
  return holder === globalThis.process ? { mainModule: __processMain } : holder;
}
/** For a program that prints a module object, or lists its keys. */
function __showMembers() {
  const [copies, Copy] = [new WeakMap(), class Module {}];
  for (const key of ["filename", "id", "loaded", "path", "paths"])
    Object.defineProperty(__Module.prototype, key, { enumerable: true });
  Object.defineProperty(__Module.prototype, Symbol.for("nodejs.util.inspect.custom"), {
    value() {
      const { children, filename, id, loaded, parent, path, paths } = this;
      if (!copies.has(this)) copies.set(this, new Copy());
      return Object.assign(copies.get(this), this, { children, filename, id, loaded, parent, path, paths });
    },
  });
}
/** The key of a name in the table that src/modules/relatives.ts writes. */
function __placeOf(name, parent) {
  if (typeof name !== "string") return "";
  const directory = __directoryOf(parent?.filename ?? MAIN);
  if (name[0] !== "." && name[0] !== "/") return directory + " " + name;
  const [steps, parts] = [(name[0] === "." ? directory + "/" + name : name).split("/"), []];
  for (const step of steps) step === ".." ? parts.pop() : step && step !== "." && parts.push(step);
  return (name[0] === "." ? "./" : "/") + parts.join("/") + (["", ".", ".."].includes(steps.pop()) ? "/" : "");
}
function __loadOutside(name, parent) {
  if (typeof name === "string" && name[0] === ".") throw __notFound(name, parent.filename, false);
  return import.meta.require(name);
}
function __adopt(parent, child) {
  const children = parent?.children;
  if (children && children.indexOf(child) === -1) children.push(child);
}
/** A file that has thrown runs again, unless it did so for an import. */
var __commonJS = RELATIVES
  ? (body, n, isModule, cached) => {
      if (CACHE) __cells[n] = { body, get: () => cached, set: value => void (cached = value) };
      return parent => {
        let module = cached;
        if (!module) {
          const m = __modules[n];
          if (m.hasFailed && m.status > FETCHING) throw m.error;
          // The first file that is imported takes itself for the entry.
          const isImported = m.status === FETCHING && !isModule && (!parent || (m.isPrepared && !m.isGone));
          cached = module = new __Module(m.path, isImported ? (__cachedModules ? undefined : null) : parent, true);
          if (module.parent !== null) __cachedModules++;
          try {
            m.isGone = false;
            if (PLUGINS) m.hasRun = true;
            HOOKS && !isImported && parent && __names.has(m.path)
              ? __loadByExtension(module)
              : body(module.exports, module, module);
          } catch (error) {
            [cached, m.isGone] = [undefined, true];
            __cachedModules--;
            throw error;
          }
          if (isModule) return module.exports;
        }
        __adopt(parent, module);
        return module.exports;
      };
    }
  : (body, n, isModule, cached) => () => {
      if (!cached)
        try {
          if (SHARES && __modules[n].hasFailed && __modules[n].status > FETCHING) throw __modules[n].error;
          if (SHARES || TWINS) __modules[n].isGone = false;
          if (PLUGINS && SHARES) __modules[n].hasRun = true;
          body((cached = { exports: {} }).exports, cached);
        } catch (error) {
          if (SHARES || TWINS) __modules[n].isGone = true;
          cached = undefined;
          throw error;
        }
      return cached.exports;
    };

// A file has a form for each type that it is asked for with. Bun keeps the first in each of three slots:
// for no type, for "json", and for all others.

var __forms = new Map();
function __addForms(numbers, slots) {
  const group = { first: [-1, -1, -1], required: undefined };
  numbers.forEach((n, at) => __forms.set(n, { group, slot: slots[at] }));
}
function __importedForm(n) {
  if (!__forms.has(n)) return n;
  const {
    group: { first },
    slot,
  } = __forms.get(n);
  if (first[slot] < 0 || __modules[first[slot]].hasFailed) first[slot] = n;
  return first[slot];
}
/** A .cjs file n without the marks of CommonJS is an ES module for an import. It keeps the form in which it first runs, unless it throws for a `require`. */
var __firstForms = new Map();
function __runsAs(n, form) {
  if (!__firstForms.has(n) || (__firstForms.get(n) === n && __modules[n].isGone)) __firstForms.set(n, form);
  return __firstForms.get(n) === form;
}
/** `gated` is null for `import.defer`. */
function __importForm(n, gated) {
  if (FORMS) n = __importedForm(n);
  if (DEFERS && !gated) return __importDeferred(n, __namespaces.get(n));
  return __loadLater(n, gated).then(__namespaces.get(n));
}
/** The value of the data that an import of that form gets. */
var __values = new Map();
var __valueOfForm = n => (__values.get(__importedForm(n)) ?? __values.get(n))();
function __loadForm(n, parent) {
  const group = FORMS && __forms.get(n)?.group;
  if (!group) return __requirers.get(n)(parent);
  const k = group.first.find(
    k =>
      k >= 0 && __modules[k].status >= FETCHED && !__modules[k].hasFailed && (__values.has(n) || k === group.first[0]),
  );
  const isCommonJS = k === n && !__values.has(n);
  const load =
    group.required ??
    (k === undefined || isCommonJS ? __requirers.get(n) : () => (__loadNow(k), __mark(__namespaces.get(k)())));
  const exports = load(parent);
  group.required = load;
  return exports;
}

// Computed names

/** By path, and by the kind of request and the name of a package. */
var __names = new Map();
var __requirers = new Map();
var __namespaces = new Map();
/** Data that is read from the disk under its full path. */
var __inputs = [];
var __endings = ["", ".tsx", ".jsx", ".mts", ".ts", ".mjs", ".js", ".cts", ".cjs", ".json"];
var __endingsOfRequire = ["", ".tsx", ".ts", ".jsx", ".cts", ".cjs", ".js", ".mjs", ".mts", ".json"];
var __endingsInPackages = ["", ".jsx", ".cjs", ".js", ".mjs", ".mts", ".tsx", ".ts", ".cts", ".json"];
function __pathOf(name, from) {
  if (name.startsWith("file:")) name = decodeURI(name.slice(5));
  else if (name[0] === ".") name = __directoryOf(from) + "/" + name;
  if (name[0] !== "/") return name;
  const parts = [];
  for (const part of name.split("/")) part === ".." ? parts.pop() : part && part !== "." && parts.push(part);
  return "/" + parts.join("/");
}
function __find(name, from, kind) {
  const path = __pathOf(name, from);
  if (name[0] !== "." && __inputs.includes(path)) return;
  const last = name.slice(name.lastIndexOf("/") + 1);
  const isDirectory = path[0] === "/" && (last === "" || last === "." || last === "..");
  const known = __names.get(`${kind} ${from} ${name}`) ?? __names.get(`${kind} ${path}${isDirectory ? "/" : ""}`);
  if (known === ABSENT) return;
  if (known !== undefined || path[0] !== "/") return known;
  let endings = __endings;
  if (kind === "require")
    endings = name[0] === "." && path.includes("/node_modules/") ? __endingsInPackages : __endingsOfRequire;
  const bases = isDirectory ? [] : [path, path.split("?")[0]];
  if (!__names.has(`main ${path}`)) bases.push(path + "/index");
  for (const base of bases)
    for (const ending of endings) if (__names.has(base + ending)) return __names.get(base + ending);
  if (last.endsWith("js")) return __names.get(path.slice(0, -2) + "ts");
}
var __isOnDisk = path => !path.startsWith("/$bunfs/");
var __isMissing = (name, from) =>
  !READS_DISK && !__elsewhere.has(from) && (name.startsWith("./") || name.startsWith("../"));
var __require = import.meta.require;
/** The places on the disk that `createRequire` was given. */
var __elsewhere = new Map();
/** The engine's `require` for one of them. Making it starts the engine. */
var __requireAt = from => __elsewhere.get(from)();
function __findForm(name, from, kind, type = "") {
  const n = __find(name, from, kind);
  // What is asked for as data never runs.
  const isRefused = __names.has(`code ${n}`) && !["", "js", "jsx", "ts", "tsx"].includes(type);
  return __names.get(`${kind} ${type} ${n}`) ?? (isRefused ? undefined : n);
}
/** As in AOT, plugins see the names that are computed. The kinds are import(), require() and require.resolve(). */
var __resolvedByPlugins = (name, from, kind) => import.meta.__askPlugins(name, from, kind) ?? name;
/** The key under which the engine gets the module from a plugin, if it does. */
function __keyOfPlugins(name, n) {
  if (name[0] !== "." && (n === undefined || name[0] !== "/") && import.meta.__askPlugins(name)) return name;
  const path = n !== undefined && __modules[n].status === NEW && !__modules[n].hasRun && __modules[n].path;
  if (!path || !import.meta.__askPlugins(path)) return;
  // The resolver has no such file, but takes a plugin's word for it.
  const setup = build => void build.onResolve({ filter: /./, namespace: "bun-static" }, ({ path }) => ({ path }));
  if (!__vouchedFor.has(path)) (__vouchedFor.add(path), Bun.plugin({ name: "bun-static", setup }));
  return "bun-static:" + path;
}
var __vouchedFor = new Set();
function __loadName(name, parent, options) {
  if (typeof name !== "string") return __require(name);
  const from = parent?.filename ?? __modules[0].path;
  if (HOOKS) name = __Module._resolveFilename(name, parent, false, options);
  if (PLUGINS && !HOOKS) name = __resolvedByPlugins(name, from, 1);
  const n = __findForm(name, from, "require", options?.type);
  const key = PLUGINS && __keyOfPlugins(name, n);
  if (PLUGINS && key) return __require(key);
  if (__requirers.has(n)) return __loadForm(n, parent);
  if (HOOKS && (name === "module" || name === "node:module")) return __Module;
  if (CACHE && name[0] !== "." && __strangers.has(name)) return __strangers.get(name).exports;
  if (__isMissing(name, from)) throw __notFound(name, from, false);
  if (HOOKS && name[0] === "/") __shareHooks();
  const mayBeThere = name[0] !== "/" && (READS_DISK || name[0] === "." || name.endsWith(".json"));
  const other = mayBeThere && __elsewhere.has(from) && __requireAt(from);
  const exports = other ? other(name, options) : options ? __require(name, options) : __require(name);
  if (CACHE && (name[0] === "/" || name[0] === "."))
    __noteLoaded(other ? other.resolve(name) : __require.resolve(name));
  return exports;
}
/** The files that the engine has loaded from the disk. It keeps them too. */
var __ofEngine = new Set();
function __noteLoaded(path) {
  const module = __require.cache[path];
  if (module) (__ofEngine.add(path), __strangers.set(path, module));
}
/** The files that the program only asks the path of. */
var __resolved = new Map();
function __resolveName(name, from, options) {
  const paths = options?.paths ?? undefined;
  if (
    typeof name !== "string" ||
    !(paths === undefined || (Array.isArray(paths) && paths.every(path => typeof path === "string")))
  )
    return __require.resolve(name, options);
  const answer = PLUGINS && __resolvedByPlugins(name, from, 2);
  if (PLUGINS && answer !== name && (name = answer)[0] !== ".") return name;
  for (const base of paths?.map(path => path + "/") ?? [from]) {
    const n = __find(name, base, "require");
    if (n !== undefined) return __modules[n].path;
  }
  const path = !paths && __resolved.get(name[0] === "." ? __pathOf(name, from) : name);
  if (path) return path;
  if (__isMissing(name, from) && !paths?.some(__isOnDisk)) throw __notFound(name, from, false);
  if (HOOKS) __shareHooks();
  if (__elsewhere.has(from)) return __requireAt(from).resolve(name, options);
  return __require.resolve(name, options);
}
function __loaderOf(module) {
  const load = (name, options = undefined) =>
    HOOKS
      ? __Module.prototype.require.call(module, name, options)
      : LENDS
        ? __loadFor(name, module, options)
        : __loadName(name, module, options);
  load.resolve = (name, options) =>
    HOOKS
      ? __Module._resolveFilename(name, module, false, options ?? {})
      : __resolveName(name, module.filename, options);
  if (LOOKS_AT_REQUIRE) {
    load.resolve.paths = name => (name[0] === "." ? [module.path] : __require.resolve.paths(name) && module.paths);
    Object.setPrototypeOf(load, __aboveLoaders);
  }
  return load;
}
var __setOnLoader = (load, key, value) =>
  Object.defineProperty(load, key, { value, writable: true, enumerable: true, configurable: true });
var __aboveLoaders = {
  __proto__: Function.prototype,
  get cache() {
    return CACHE ? __cache() : __require.cache;
  },
  set cache(value) {
    __setOnLoader(this, "cache", value);
  },
  get extensions() {
    return HOOKS ? __Module._extensions : __require.extensions;
  },
  set extensions(value) {
    __setOnLoader(this, "extensions", value);
  },
  get main() {
    return __mainModule;
  },
};
function __createLoader(url) {
  const path = String(url);
  if (path[0] !== "/" && !path.startsWith("file:")) return __module("module").createRequire(url);
  const from = __pathOf(path.endsWith("/") ? path + "noop.js" : path, "");
  // Naming the module in `__requireAt` would give the system library to any program with a computed `require`.
  let made;
  if (__isOnDisk(from)) __elsewhere.set(from, () => (made ??= __module("module").createRequire(from)));
  return new __Module(from).require;
}
function __importName(from, gated, name, options) {
  try {
    name = `${name}`;
    if (PLUGINS) name = __resolvedByPlugins(name, from, 0);
  } catch (error) {
    return Promise.reject(error);
  }
  const n = __findForm(name, from, "import", options?.with?.type);
  const key = PLUGINS && __keyOfPlugins(name, n);
  if (PLUGINS && key) return import(key, options);
  if (__namespaces.has(n)) return __importForm(n, gated);
  return __isMissing(name, from) ? Promise.reject(__notFound(name, from, true)) : import(name, options);
}
function __resolveURL(name, from) {
  const path = name[0] === "." ? __pathOf(name, from) : __modules[__find(name, from, "import")]?.path;
  return path ? "file://" + encodeURI(path) + (name.endsWith("/") ? "/" : "") : import.meta.resolve(name);
}

var __cells = {};
/** What the program has put into the cache under other names. */
var __strangers = new Map();
function __cached(key) {
  const n = __names.get(key);
  if (!__cells[n] || __ofEngine.has(key)) return __strangers.get(key);
  return __cells[n].get();
}
function __store(key, value) {
  if (__ofEngine.delete(key)) (delete __require.cache[key], __strangers.delete(key));
  const cell = __cells[__names.get(key)];
  if (FORMS && !value)
    Object.assign(__forms.get(__names.get(key))?.group ?? {}, { first: [-1, -1, -1], required: undefined });
  if (cell && !value) __firstForms.delete(__names.get(key));
  if (cell && !value && !__modules[__names.get(key)].index) __modules[__names.get(key)].hasFailed = false;
  cell ? cell.set(value) : value ? __strangers.set(key, value) : __strangers.delete(key);
  return true;
}
var __madeCache;
/** A proxy would end the build's run. */
var __cache = () =>
  (__madeCache ??= new Proxy(Object.create(null), {
    get: (_, key) => __cached(key),
    has: (_, key) => !!__cached(key),
    set: (_, key, value) => __store(key, value),
    deleteProperty: (_, key) => __store(key, undefined),
    ownKeys: () => [...new Set([...__modules.map(m => m.path), ...__strangers.keys()])].filter(__cached),
    getOwnPropertyDescriptor: (_, key) => __cached(key) && { configurable: true, enumerable: true },
  }));

// A program that hooks the loader gets this one for node:module.

function __loadByExtension(module) {
  const { filename } = module;
  const load = __Module._extensions[filename.slice(filename.lastIndexOf("."))] ?? __Module._extensions[".js"];
  module.loaded = false;
  load(module, filename);
}
/** By extension: the hooks that the program starts with, and those of the engine that have made way for the program's. */
var __usualHooks = new Map();
var __hooksOfEngine = new Map();
var __modulesOfEngine = new WeakSet();
/** The engine loads the files of the disk, so its rules say which of them a hook gets, and its cache has them all. */
function __shareHooks() {
  for (const [extension, hook] of Object.entries(__Module._extensions))
    if (hook !== __usualHooks.get(extension)) __shareHook(extension);
  // With one of the usual hooks replaced, the engine asks for those of all extensions.
  if (RUNS_DISK && __hooksOfEngine.size) __shareHook(".cts");
}
function __shareHook(extension) {
  if (__hooksOfEngine.has(extension)) return;
  const hooks = __module("module")._extensions;
  __hooksOfEngine.set(extension, hooks[extension]);
  hooks[extension] = (module, path) => {
    __modulesOfEngine.add(module);
    (__Module._extensions[extension] ?? __usualHooks.get(".js"))(module, path);
  };
}
function __installHooks(keys) {
  const real = () => __module("module");
  const define = (key, value) =>
    Object.defineProperty(__Module, key, { value, writable: true, enumerable: true, configurable: true });
  for (const key of keys)
    Object.defineProperty(__Module, key, {
      get: () => real()[key],
      set: value => define(key, value),
      enumerable: true,
      configurable: true,
    });
  const started = new WeakSet();
  let hasWarned = false;
  const loaderFor = extension => (module, filename) => {
    const load = other => (__hooksOfEngine.get(extension) ?? real()._extensions[extension])(other, filename);
    if (__modulesOfEngine.has(module)) return load(module);
    const cell = __cells[__names.get(filename)];
    module.loaded = true;
    const wantsSource = Object.hasOwn(module, "_compile") && extension !== ".json" && extension !== ".node";
    if (cell && wantsSource && !hasWarned && (hasWarned = true))
      console.error(`warning: module._compile is not called for "${filename}" or any other module that is compiled in`);
    if (cell && !started.has(module)) (started.add(module), cell.body(module.exports, module, module));
    else if (!cell)
      inEngine(module, other => {
        if (wantsSource)
          other._compile = (text, path) => void (module._compile(text, path), (other.exports = module.exports));
        load(other);
      });
  };
  function inEngine(module, load) {
    const other = Object.assign(new (real())(module.id), { filename: module.filename, exports: module.exports });
    const result = load(other);
    module.exports = other.exports;
    return result;
  }
  const extensions = [".js", ".json", ".node", ".ts", ".cts", ".mjs", ".mts"];
  define("Module", __Module);
  define("createRequire", __createLoader);
  define("_cache", __cache());
  for (const extension of extensions) __usualHooks.set(extension, loaderFor(extension));
  define("_extensions", Object.fromEntries(__usualHooks));
  define("_resolveFilename", (name, parent, isMain, options) =>
    real().isBuiltin(name) ? name : __resolveName(name, parent?.filename ?? __modules[0].path, options),
  );
  Object.assign(__Module.prototype, {
    require(name, options = undefined) {
      return __loadName(name, this, options);
    },
    _compile(text, filename) {
      return inEngine(this, other => other._compile(text, filename));
    },
  });
}

/** Returns a promise if it awaits. */
function __runAsWorker(n) {
  __finishLoad(__startLoad(n, false));
  __evaluate(n, []);
  if (AWAITS && __modules[__modules[n].root].order) return __completion(n);
}
