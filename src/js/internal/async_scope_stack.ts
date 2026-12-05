// The enter()/exit() stack of node:domain and cls-hooked. In Node it is one global stack, and async_hooks pushes the value that was
// on top when a callback was scheduled around the callback. Here the top rides the async context instead.
const { AsyncLocalStorage } = require("node:async_hooks");
const AsyncContextFrame = require("internal/async_context_frame");
const { getStore, enterWith, run } = AsyncLocalStorage.prototype;

class Scope<T> {
  readonly value: T | null;
  // Cut when the scope is left: a callback scheduled inside finds this scope alone.
  parent: Scope<T> | undefined;
  // Entered from outside any scheduled scope: until it is left, code that was scheduled in none sees it too.
  isShared: boolean;
  isAssigned = false;
  constructor(value: T | null, parent: Scope<T> | undefined, isShared: boolean) {
    this.value = value;
    this.parent = parent;
    this.isShared = isShared;
  }
}

function unlink<T>(from: Scope<T> | undefined, scope: Scope<T>) {
  while (from !== undefined && from.parent !== scope) from = from.parent;
  if (from !== undefined) from.parent = scope.parent;
}

// An empty stack, whatever is shared.
const nothing = new Scope<any>(null, undefined, true);
// The callback left the scope it was scheduled in. What it enters now still ends with it.
const vacated = Symbol("vacated");

class AsyncScopeStack<T> {
  // Constructing one turns async context tracking on.
  #storage: InstanceType<typeof AsyncLocalStorage> | undefined = undefined;
  #shared: Scope<T> | undefined = undefined;

  top(): Scope<T> | undefined {
    const storage = this.#storage;
    if (storage === undefined) return undefined;
    const stored = getStore.$call(storage);
    return stored === undefined || stored === vacated ? this.#shared : stored;
  }

  below(scope: Scope<T>): Scope<T> | undefined {
    return scope.parent ?? (scope.isShared ? undefined : this.#shared);
  }

  active(): T | null {
    return this.top()?.value ?? null;
  }

  find(value: T): Scope<T> | undefined {
    let scope = value === null ? undefined : this.top();
    while (scope !== undefined && scope.value !== value) scope = this.below(scope);
    return scope;
  }

  includes(wanted: Scope<T>): boolean {
    let scope = this.top();
    while (scope !== undefined && scope !== wanted) scope = this.below(scope);
    return scope !== undefined;
  }

  /** Outermost first. A null hides what is below it. */
  values(): T[] {
    const innermostFirst: T[] = [];
    for (let scope = this.top(); scope !== undefined && scope.value !== null; scope = this.below(scope)) {
      $arrayPush(innermostFirst, scope.value);
    }
    const values: T[] = [];
    for (let i = innermostFirst.length - 1; i >= 0; i--) $arrayPush(values, innermostFirst[i]);
    return values;
  }

  push(value: T | null): Scope<T> {
    const storage = (this.#storage ??= new AsyncLocalStorage());
    const top = getStore.$call(storage) ?? this.#shared;
    const isShared = top === this.#shared && AsyncContextFrame.currentGraph() === undefined;
    const scope = new Scope(value, top === vacated ? undefined : top, isShared);
    if (isShared) this.#shared = scope;
    enterWith.$call(storage, scope);
    return scope;
  }

  /** Replaces the assignment before it: `process.domain = null; schedule(); process.domain = previous`. */
  assign(value: T | null | undefined) {
    const top = this.top();
    if (top?.isAssigned) this.remove(top);
    if ((value ??= null) !== this.active()) this.push(value).isAssigned = true;
  }

  /** `scope` is on the stack. What was entered after it stays. */
  remove(scope: Scope<T>) {
    const { parent } = scope;
    let top = this.top()!;
    if (top.isAssigned && top.parent === scope) {
      this.remove(top);
      top = scope;
    }
    if (top === scope) enterWith.$call(this.#storage, parent ?? (scope.isShared ? undefined : vacated));
    else unlink(top, scope);
    if (scope.isShared) {
      if (this.#shared === scope) this.#shared = parent;
      else unlink(this.#shared, scope);
    }
    scope.parent = undefined;
    scope.isShared = false;
  }

  /** `scope` is on the stack. What was entered after it goes too. */
  popThrough(scope: Scope<T>) {
    for (let top = this.top()!; top !== scope; top = this.top()!) this.remove(top);
    if (scope.isShared) this.#unshareAbove(scope);
    this.remove(scope);
  }

  #unshareAbove(last: Scope<T> | undefined) {
    for (let scope = this.#shared; scope !== last; scope = this.#shared) {
      this.#shared = scope!.parent;
      scope!.parent = undefined;
      scope!.isShared = false;
    }
  }

  unshare() {
    this.#unshareAbove(undefined);
  }

  /** For the rest of the running callback. */
  hide() {
    if (this.top() !== undefined) enterWith.$call(this.#storage, nothing);
  }

  /** Calls `fn` on an empty stack and puts this one back. */
  runHidden(fn: () => void) {
    if (this.#storage === undefined) fn();
    else run.$call(this.#storage, nothing, fn);
  }
}

export default { AsyncScopeStack };
