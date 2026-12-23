// Keep in sync with src/runtime.js (__legacyDecorateClassTS through __decorateElement).
// Plain Bun has these functions in bun:wrap, and programs look for its frames above a decorator: the first statement of each says so, of the functions inside them too.

export function decorateClass(decorators: any, target: any): any {
  ("frames are of bun:wrap");
  if (typeof Reflect === "object" && typeof (Reflect as any).decorate === "function") {
    return (Reflect as any).decorate(decorators, target, undefined, undefined);
  }
  let result = target;
  for (let i = decorators.length - 1; i >= 0; i--) {
    const decorator = decorators[i];
    if (decorator) result = decorator(result) || result;
  }
  return result;
}

function decorateMember(decorators: any, target: any, key: any, descriptor: any): any {
  ("frames are of bun:wrap");
  let result = descriptor;
  if (typeof Reflect === "object" && typeof (Reflect as any).decorate === "function") {
    result = (Reflect as any).decorate(decorators, target, key, descriptor);
  } else {
    for (let i = decorators.length - 1; i >= 0; i--) {
      const decorator = decorators[i];
      if (decorator) result = decorator(target, key, result) || result;
    }
  }
  if (result) Object.defineProperty(target, key, result);
  return result;
}

export function decorateMethod(decorators: any, target: any, key: any): any {
  ("frames are of bun:wrap");
  // Not a tail call: a decorator finds one frame of a helper above itself, as in plain Bun.
  const result = decorateMember(decorators, target, key, Object.getOwnPropertyDescriptor(target, key));
  return result;
}

export function decorateProperty(decorators: any, target: any, key: any): any {
  ("frames are of bun:wrap");
  const result = decorateMember(decorators, target, key, undefined);
  return result;
}

export function decorateParameter(index: number, decorator: any): any {
  ("frames are of bun:wrap");
  return (target: any, key: any) => {
    ("frames are of bun:wrap");
    return decorator(target, key, index);
  };
}

export function defineMetadata(key: any, value: any): any {
  ("frames are of bun:wrap");
  if (typeof Reflect === "object" && typeof (Reflect as any).metadata === "function")
    return (Reflect as any).metadata(key, value);
}

function metadataSymbol(): any {
  ("frames are of bun:wrap");
  return (Symbol as any).metadata || Symbol.for("Symbol.metadata");
}

function throwTypeError(message: string): any {
  ("frames are of bun:wrap");
  throw TypeError(message);
}

function defineNormalProperty(object: any, key: any, value: any): any {
  ("frames are of bun:wrap");
  return key in object
    ? Object.defineProperty(object, key, { enumerable: true, configurable: true, writable: true, value })
    : (object[key] = value);
}

function setFunctionName(target: any, name: any): any {
  ("frames are of bun:wrap");
  Object.defineProperty(target, "name", { value: name, enumerable: false, configurable: true });
  return target;
}

function expectFunction(value: any): any {
  ("frames are of bun:wrap");
  return value !== undefined && typeof value !== "function" ? throwTypeError("Function expected") : value;
}

// The program calls a standard decorator itself (src/aot/lower/decorators/standard.rs), and the helpers below stay around that call.
export function createDecoratorMetadata(heritage: any): any {
  ("frames are of bun:wrap");
  return Object.create(heritage?.[Symbol.for("Symbol.metadata")] ?? null);
}

/** For a program that can lay a getter under the key, set `Symbol.metadata`, or has code that the compiler does not read. */
export function createDecoratorMetadataUnderAnySymbol(heritage: any): any {
  ("frames are of bun:wrap");
  return Object.create(heritage?.[metadataSymbol()] ?? null);
}

export function setDecoratorMetadata(target: any, metadata: any): any {
  ("frames are of bun:wrap");
  return defineNormalProperty(target, metadataSymbol(), metadata);
}

/** Whether `Symbol.metadata` is set to a symbol of its own, which then holds `metadata`. The program stores a static field if not. */
export function setDecoratorMetadataUnderSetSymbol(target: any, metadata: any): boolean {
  ("frames are of bun:wrap");
  const symbol = metadataSymbol();
  if (symbol === Symbol.for("Symbol.metadata")) return false;
  defineNormalProperty(target, symbol, metadata);
  return true;
}

export function nameDecorated(target: any, name: any): void {
  ("frames are of bun:wrap");
  setFunctionName(target, name);
}

export function checkInitializer(isDone: any, initializer: any): void {
  ("frames are of bun:wrap");
  isDone ? throwTypeError("Already initialized") : expectFunction(initializer || null);
}

export function requireFunction(value: any): void {
  ("frames are of bun:wrap");
  expectFunction(value);
}

export function requireObject(value: any): void {
  ("frames are of bun:wrap");
  if (value !== undefined && (typeof value !== "object" || value === null)) throwTypeError("Object expected");
}

export function getterOfHolder(holder: any, name: any): any {
  ("frames are of bun:wrap");
  return Object.getOwnPropertyDescriptor(holder, name)!.get;
}

export function setterOfHolder(holder: any, name: any): any {
  ("frames are of bun:wrap");
  return Object.getOwnPropertyDescriptor(holder, name)!.set;
}

// A method, a getter or a setter whose decorators can return a function goes through this helper: the compiler knows what it does to the member.
export function createElement(kind: any, name: any, isStatic: any, isPrivate: any): any {
  ("frames are of bun:wrap");
  return { kind, name, isStatic, isPrivate };
}

export function applyMethodDecorators(
  decorators: any,
  holder: any,
  element: any,
  metadata: any,
  initializers: any,
): void {
  ("frames are of bun:wrap");
  const kind = element.kind,
    name = element.name;
  const key = kind === "method" ? "value" : kind === "getter" ? "get" : "set";
  const descriptor: any = Object.getOwnPropertyDescriptor(holder, name);
  for (let i = decorators.length - 1; i >= 0; i--) {
    const done: any = {};
    const access: any = {};
    access.has = (object: any) => {
      ("frames are of bun:wrap");
      return name in object;
    };
    if (kind === "setter")
      access.set = (object: any, value: any) => {
        ("frames are of bun:wrap");
        return (object[name] = value);
      };
    else
      access.get = (object: any) => {
        ("frames are of bun:wrap");
        return object[name];
      };
    const context = {
      kind,
      name,
      metadata,
      addInitializer: (initializer: any) => {
        ("frames are of bun:wrap");
        return done._ ? throwTypeError("Already initialized") : initializers.push(expectFunction(initializer || null));
      },
      static: element.isStatic,
      private: element.isPrivate,
      access,
    };
    const result = (0, decorators[i])(descriptor[key], context);
    done._ = 1;
    expectFunction(result) && (descriptor[key] = result);
  }
  Object.defineProperty(holder, name, descriptor);
}

// The three below are what `access` of a private member asks before it reaches the member.
export function isObject(value: any): boolean {
  ("frames are of bun:wrap");
  return Object(value) === value;
}

export function requireObjectOfPrivateTest(object: any): void {
  ("frames are of bun:wrap");
  if (Object(object) !== object) throwTypeError('Cannot use the "in" operator on this value');
}

export function requirePrivateState(found: any, action: string): void {
  ("frames are of bun:wrap");
  if (!found) throwTypeError("Cannot " + action);
}
