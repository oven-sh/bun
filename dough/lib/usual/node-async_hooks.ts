import { $Context, $context, $enterContext, $within } from "./context.ts";

let lastId = 0;

function without(owner: int, context: $Context | null): $Context | null {
  return context === null ? null : context.owner === owner ? context.outer : new $Context(context.owner, context.value, without(owner, context.outer));
}

function bound<F extends Copy, S extends Copy>(context: $Context | null, f: F, self?: S): (...args: unknown[]) => unknown {
  if (self !== undefined) return (...args) => $within(context, (): unknown => $calledWith(f, args.at(0), (i: int) => args.at(i), args.length, self));
  return (...args) => $within(context, (): unknown => $calledWith(f, args.at(0), (i: int) => args.at(i), args.length));
}

class RunScope {
  constructor(private leave: (() => void) | null) {}

  dispose(): void {
    const { leave } = this;
    this.leave = null;
    leave?.();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

export class AsyncLocalStorage<T = unknown> {
  private readonly id: int = ++lastId;
  private readonly otherwise: $Shared<T> | undefined;
  readonly name: string;

  constructor(options?) {
    this.otherwise = options !== undefined && "defaultValue" in options ? options.defaultValue : undefined;
    this.name = options !== undefined && "name" in options ? options.name : "";
  }

  static bind<F extends Copy>(f: F): (...args: unknown[]) => unknown {
    return bound($context(), f);
  }

  static snapshot(): (f: Own<unknown>, ...args: unknown[]) => unknown {
    const context = $context();
    return (f, ...args) => $within(context, (): unknown => f(...args));
  }

  private holding(value: $Shared<T> | undefined): $Context {
    let outer = without(this.id, $context());
    for (const id of $context()?.masked ?? []) outer = without(id, outer);
    return new $Context(this.id, value, outer);
  }

  getStore(): $Shared<T> | undefined {
    if ($context()?.masked.includes(this.id) === true) return this.otherwise;
    for (let at = $context(); at !== null; at = at.outer) if (at.owner === this.id) return at.value as $Shared<T> | undefined;
    return this.otherwise;
  }

  run<A>(value: $Shared<T>, f, ...args: A) {
    return $within(this.holding(value), () => $calledLoosely(f, args));
  }

  exit<A>(f, ...args: A) {
    return $within(this.holding(undefined), () => $calledLoosely(f, args));
  }

  enterWith(value: $Shared<T>): void {
    $enterContext(this.holding(value));
  }

  withScope(value: $Shared<T>): RunScope {
    const before = this.getStore();
    this.enterWith(value);
    return new RunScope(() => $enterContext(this.holding(before)));
  }

  disable(): void {
    $context()?.masked.push(this.id);
  }

  private $hasMore(): void {}
}

export class AsyncResource {
  private readonly context: $Context | null = $context();

  constructor(type: string, options?) {}

  runInAsyncScope<S, A>(f, self?: S, ...args: A) {
    return $within(this.context, () => $calledLoosely(f, args, self));
  }

  static bind<F extends Copy, S extends Copy>(f: F, type?: string, self?: S): (...args: unknown[]) => unknown {
    return bound($context(), f, self);
  }

  bind<F extends Copy, S extends Copy>(f: F, self?: S): (...args: unknown[]) => unknown {
    return bound(this.context, f, self);
  }

  emitDestroy(): this {
    return this;
  }

  private $hasMore(): void {}
}
