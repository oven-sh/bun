// From Bun's src/js/builtins/shell by tools/port-node.ts
"use strict";
const { $isObject } = require("internal/node-natives");
var { Blob } = require("buffer");
function createBunShellTemplateFunction(createShellInterpreter_, createParsedShellScript_) {
  let createShellInterpreter = createShellInterpreter_, createParsedShellScript = createParsedShellScript_;
  function lazyBufferToHumanReadableString() {
    return this.toString();
  }

  class ShellError extends Error {
    #output = void 0;
    info;
    exitCode;
    stdout;
    stderr;
    constructor() {
      super("");
    }
    initialize(output, code) {
      this.message = `Failed with exit code ${code}`, this.#output = output, this.name = "ShellError", Object.defineProperty(this, "info", {
        value: {
          exitCode: code,
          stderr: output.stderr,
          stdout: output.stdout
        },
        writable: !0,
        enumerable: !1,
        configurable: !0
      }), this.info.stdout.toJSON = lazyBufferToHumanReadableString, this.info.stderr.toJSON = lazyBufferToHumanReadableString, this.stdout = output.stdout, this.stderr = output.stderr, this.exitCode = code;
    }
    text(encoding) {
      return this.#output.text(encoding);
    }
    json() {
      return this.#output.json();
    }
    arrayBuffer() {
      return this.#output.arrayBuffer();
    }
    bytes() {
      return this.#output.bytes();
    }
    blob() {
      return this.#output.blob();
    }
  }

  class ShellOutput {
    stdout;
    stderr;
    exitCode;
    constructor(stdout, stderr, exitCode) {
      this.stdout = stdout, this.stderr = stderr, this.exitCode = exitCode;
    }
    text(encoding) {
      return this.stdout.toString(encoding);
    }
    json() {
      return JSON.parse(this.stdout.toString());
    }
    arrayBuffer() {
      return this.stdout.buffer;
    }
    bytes() {
      return new Uint8Array(this.arrayBuffer());
    }
    blob() {
      return new Blob([this.stdout]);
    }
  }

  class ShellPromise extends Promise {
    #args = void 0;
    #hasRun = !1;
    #throws = !0;
    #resolve;
    #reject;
    constructor(args, throws) {
      let potentialError = new ShellError, resolve, reject;
      super((res, rej) => {
        resolve = (code, stdout, stderr) => {
          let out = new ShellOutput(stdout, stderr, code);
          if (this.#throws && code !== 0)
            potentialError.initialize(out, code), rej(potentialError);
          else
            potentialError = void 0, res(out);
        }, reject = (error) => {
          potentialError = void 0, rej(error);
        };
      });
      this.#throws = throws, this.#args = args, this.#hasRun = !1, this.#resolve = resolve, this.#reject = reject;
    }
    cwd(newCwd) {
      if (this.#throwIfRunning(), typeof newCwd > "u" || newCwd === "." || newCwd === "" || newCwd === "./")
        newCwd = defaultCwd ?? process.cwd();
      return this.#args.setCwd(newCwd), this;
    }
    env(newEnv) {
      if (this.#throwIfRunning(), typeof newEnv > "u")
        newEnv = defaultEnv;
      return this.#args.setEnv(newEnv), this;
    }
    #run() {
      if (!this.#hasRun) {
        this.#hasRun = !0;
        try {
          let interp = createShellInterpreter(this.#resolve, this.#reject, this.#args);
          this.#args = void 0, interp.run();
        } catch (e) {
          this.#args = void 0, this.#reject(e);
        }
      }
    }
    #quiet(isQuiet = !0) {
      return this.#throwIfRunning(), this.#args.setQuiet(isQuiet), this;
    }
    quiet(isQuiet) {
      return this.#quiet(isQuiet ?? !0);
    }
    nothrow() {
      return this.#throws = !1, this;
    }
    throws(doThrow) {
      return this.#throws = !!doThrow, this;
    }
    async text(encoding) {
      let { stdout } = await this.#quiet(!0);
      return stdout.toString(encoding);
    }
    async json() {
      let { stdout } = await this.#quiet(!0);
      return JSON.parse(stdout.toString());
    }
    async* lines() {
      let { stdout } = await this.#quiet(!0);
      yield* stdout.toString().split(`
`);
    }
    async arrayBuffer() {
      let { stdout } = await this.#quiet(!0);
      return stdout.buffer;
    }
    async bytes() {
      return this.arrayBuffer().then((x) => new Uint8Array(x));
    }
    async blob() {
      let { stdout } = await this.#quiet(!0);
      return new Blob([stdout]);
    }
    #throwIfRunning() {
      if (this.#hasRun)
        throw Error("Shell is already running");
    }
    run() {
      return this.#run(), this;
    }
    then(onfulfilled, onrejected) {
      return this.#run(), super.then(onfulfilled, onrejected);
    }
    static get [Symbol.species]() {
      return Promise;
    }
  }
  var defaultEnv = process.env || {};
  let originalDefaultEnv = defaultEnv;
  var defaultCwd = void 0;
  let cwdSymbol = Symbol("cwd"), envSymbol = Symbol("env"), throwsSymbol = Symbol("throws");

  class ShellPrototype {
    [cwdSymbol];
    [envSymbol];
    [throwsSymbol] = !0;
    env(newEnv) {
      if (typeof newEnv > "u" || newEnv === originalDefaultEnv)
        this[envSymbol] = originalDefaultEnv;
      else if (newEnv)
        this[envSymbol] = Object.assign({}, newEnv);
      else
        throw TypeError("env must be an object or undefined");
      return this;
    }
    cwd(newCwd) {
      if (typeof newCwd > "u" || typeof newCwd === "string") {
        if (newCwd === "." || newCwd === "" || newCwd === "./")
          newCwd = defaultCwd ?? process.cwd();
        this[cwdSymbol] = newCwd;
      } else
        throw TypeError("cwd must be a string or undefined");
      return this;
    }
    nothrow() {
      return this[throwsSymbol] = !1, this;
    }
    throws(doThrow) {
      return this[throwsSymbol] = !!doThrow, this;
    }
  }
  var BunShell = function BunShell(first, ...rest) {
    if (first?.raw === void 0)
      throw Error("Please use '$' as a tagged template function: $`cmd arg1 arg2`");
    let parsed_shell_script = createParsedShellScript(first.raw, rest), cwd = BunShell[cwdSymbol], env = BunShell[envSymbol], throws = BunShell[throwsSymbol];
    if (cwd)
      parsed_shell_script.setCwd(cwd);
    if (env)
      parsed_shell_script.setEnv(env);
    return new ShellPromise(parsed_shell_script, throws);
  };
  function Shell() {
    if (!new.target)
      throw TypeError("Class constructor Shell cannot be invoked without 'new'");
    var Shell = function Shell(first, ...rest) {
      if (first?.raw === void 0)
        throw Error("Please use '$' as a tagged template function: $`cmd arg1 arg2`");
      let parsed_shell_script = createParsedShellScript(first.raw, rest), cwd = Shell[cwdSymbol], env = Shell[envSymbol], throws = Shell[throwsSymbol];
      if (cwd)
        parsed_shell_script.setCwd(cwd);
      if (env)
        parsed_shell_script.setEnv(env);
      return new ShellPromise(parsed_shell_script, throws);
    };
    let prototype = new.target.prototype;
    return Object.setPrototypeOf(Shell, $isObject(prototype) ? prototype : ShellPrototype.prototype), Object.defineProperty(Shell, "name", { value: "Shell", configurable: !0, enumerable: !0 }), Shell[cwdSymbol] = defaultCwd, Shell[envSymbol] = defaultEnv, Shell[throwsSymbol] = !0, Shell;
  }
  return Shell.prototype = ShellPrototype.prototype, Object.setPrototypeOf(Shell, ShellPrototype), Object.setPrototypeOf(BunShell, ShellPrototype.prototype), BunShell[cwdSymbol] = defaultCwd, BunShell[envSymbol] = defaultEnv, BunShell[throwsSymbol] = !0, Object.defineProperties(BunShell, {
    Shell: {
      value: Shell,
      enumerable: !0
    },
    ShellPromise: {
      value: ShellPromise,
      enumerable: !0
    },
    ShellError: {
      value: ShellError,
      enumerable: !0
    }
  }), BunShell;
}
module.exports = {
  createBunShellTemplateFunction
};
