// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/errors.js#L282-L406
const ObjectDefineProperty = Object.defineProperty;
const kIsNodeError = Symbol("kIsNodeError");

interface SystemErrorContext {
  code: string;
  message: string;
  syscall: string;
  errno?: number;
  path?: string | Buffer;
  dest?: string | Buffer;
}

function definePath(error: Error, context: SystemErrorContext, name: "path" | "dest") {
  if (context[name] === undefined) return;
  ObjectDefineProperty(error, name, {
    __proto__: null,
    get() {
      return context[name] != null ? context[name].toString() : context[name];
    },
    set(value) {
      context[name] = value ? Buffer.from(value.toString()) : undefined;
    },
    enumerable: true,
    configurable: true,
  });
}

function defineField(error: Error, context: SystemErrorContext, name: "errno" | "syscall") {
  ObjectDefineProperty(error, name, {
    __proto__: null,
    get() {
      return context[name];
    },
    set(value) {
      (context as any)[name] = value;
    },
    enumerable: true,
    configurable: true,
  });
}

class SystemError extends Error {
  constructor(key: string, prefix: string, context: SystemErrorContext) {
    super();
    let message = `${prefix}: ${context.syscall} returned ${context.code} (${context.message})`;
    const { path, dest } = context;
    if (path !== undefined) message += ` ${path}`;
    if (dest !== undefined) message += ` => ${dest}`;

    this.code = key;

    const hidden = { enumerable: false, writable: true, configurable: true };
    ObjectDefineProperty(this, kIsNodeError, { __proto__: null, ...hidden, value: true, writable: false });
    ObjectDefineProperty(this, "name", { __proto__: null, ...hidden, value: "SystemError" });
    ObjectDefineProperty(this, "message", { __proto__: null, ...hidden, value: message });
    ObjectDefineProperty(this, "info", {
      __proto__: null,
      ...hidden,
      value: context,
      enumerable: true,
      writable: false,
    });
    defineField(this, context, "errno");
    defineField(this, context, "syscall");
    definePath(this, context, "path");
    definePath(this, context, "dest");

    const { stack } = this;
    if (typeof stack === "string") {
      const frames = stack.indexOf("\n    at ");
      this.stack = `${this.toString()}${frames === -1 ? "" : stack.slice(frames)}`;
    }
  }

  toString() {
    return `${this.name} [${this.code}]: ${this.message}`;
  }

  [Symbol.for("nodejs.util.inspect.custom")](_recurseTimes, ctx) {
    return require("internal/util/inspect").inspect(this, {
      ...ctx,
      getters: true,
      customInspect: false,
    });
  }
}

export default { SystemError, kIsNodeError };
