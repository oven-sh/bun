// DisposableStack and AsyncDisposableStack.

function stackClass(name, isAsync) {
  const joined = (failure, error) => ({ error: failure ? new SuppressedError(error, failure.error) : error });
  let take;
  class Stack {
    #steps = [];
    constructor() {
      if (Object.getPrototypeOf(this) === Object.prototype && !$isObject(new.target.prototype))
        Object.setPrototypeOf(this, Stack.prototype);
    }
    #pending(method) {
      if (this.#steps) return this.#steps;
      throw new ReferenceError(`${name}.prototype.${method} requires that |this| be a pending ${name} object`);
    }
    #add(method, f, ...args) {
      const steps = this.#pending(method);
      if (typeof f !== "function")
        throw new TypeError(`${name}.prototype.${method} requires that onDispose be a callable`);
      steps.push(() => f(...args));
    }
    static {
      take = stack => ([, stack.#steps] = [stack.#steps ?? []])[0].reverse();
    }
    get disposed() {
      return !this.#steps;
    }
    use(value) {
      const steps = this.#pending("use");
      if (value == null) return (steps.push(undefined), value);
      const waiting = isAsync && $isObject(value) ? value[Symbol.asyncDispose] : undefined;
      const method = waiting ?? ($isObject(value) && value[Symbol.dispose]);
      if (typeof method !== "function")
        throw new TypeError(`@@${isAsync ? "asyncDispose" : "dispose"} must be callable`);
      steps.push(isAsync && !waiting ? async () => void method.call(value) : () => method.call(value));
      return value;
    }
    adopt(value, f) {
      return (this.#add("adopt", f, value), value);
    }
    defer(f) {
      this.#add("defer", f);
    }
    move() {
      const moved = new Stack();
      [moved.#steps, this.#steps] = [this.#pending("move")];
      return moved;
    }
  }
  const { [isAsync ? "disposeAsync" : "dispose"]: value } = {
    dispose() {
      let failure;
      for (const step of take(this))
        try {
          step?.();
        } catch (error) {
          failure = joined(failure, error);
        }
      if (failure) throw failure.error;
    },
    async disposeAsync() {
      const steps = take(this);
      let failure;
      for (const step of steps)
        try {
          if (step) await step();
        } catch (error) {
          failure = joined(failure, error);
        }
      if (steps.length && !steps.some(Boolean)) await undefined;
      if (failure) throw failure.error;
    },
  };
  Object.defineProperties(Stack.prototype, {
    [value.name]: { value, writable: true, configurable: true },
    [isAsync ? Symbol.asyncDispose : Symbol.dispose]: { value, writable: true, configurable: true },
    [Symbol.toStringTag]: { value: name, configurable: true },
  });
  return $standsFor(Object.defineProperty(Stack, "name", { value: name }), name);
}
$provideLazily("DisposableStack", () => stackClass("DisposableStack", false));
$provideLazily("AsyncDisposableStack", () => stackClass("AsyncDisposableStack", true));
