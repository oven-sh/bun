"use dough";
import { braces, escape, Script } from "node:bun/shell/script";

function lazyBufferToHumanReadableString() {
  return this.toString();
}

class ShellError extends Error {
  #output;
  info;
  exitCode;
  stdout;
  stderr;

  constructor(output) {
    super("");
    if (output === undefined) return;
    this.message = `Failed with exit code ${output.exitCode}`;
    this.#output = output;
    this.name = "ShellError";
    Object.defineProperty(this, "info", { value: { exitCode: output.exitCode, stderr: output.stderr, stdout: output.stdout }, writable: true, enumerable: false, configurable: true });
    for (const it of [output.stdout, output.stderr]) Object.defineProperty(it, "toJSON", { value: lazyBufferToHumanReadableString, writable: true, enumerable: true, configurable: true });
    this.stdout = output.stdout;
    this.stderr = output.stderr;
    this.exitCode = output.exitCode;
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
  constructor(stdout, stderr, exitCode) {
    this.stdout = stdout;
    this.stderr = stderr;
    this.exitCode = exitCode;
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

const placeFor = path => (path === "." || path === "" || path === "./" ? process.cwd() : path);

class ShellPromise extends Promise {
  #script;
  #hasRun = false;
  #throws;
  #resolve;
  #reject;

  constructor(script, throws) {
    let resolve, reject;
    super((res, rej) => void ((resolve = res), (reject = rej)));
    this.#script = script;
    this.#throws = throws;
    this.#resolve = resolve;
    this.#reject = reject;
  }

  #unstarted() {
    if (this.#hasRun) throw new Error("Shell is already running");
    return this.#script;
  }

  #end(code, stdout, stderr) {
    const output = new ShellOutput(stdout, stderr, code);
    if (this.#throws && code !== 0) this.#reject(new ShellError(output));
    else this.#resolve(output);
  }

  cwd(path) {
    this.#unstarted().setCwd(placeFor(path === undefined ? "" : path));
    return this;
  }

  env(given) {
    this.#unstarted().setEnv(given === undefined ? process.env : given);
    return this;
  }

  quiet(isQuiet) {
    this.#unstarted().isQuiet = !!(isQuiet ?? true);
    return this;
  }

  nothrow() {
    this.#throws = false;
    return this;
  }

  throws(doThrow) {
    this.#throws = !!doThrow;
    return this;
  }

  async text(encoding) {
    return (await this.quiet()).stdout.toString(encoding);
  }

  async json() {
    return JSON.parse((await this.quiet()).stdout.toString());
  }

  async *lines() {
    yield* (await this.quiet()).stdout.toString().split("\n");
  }

  async arrayBuffer() {
    return (await this.quiet()).stdout.buffer;
  }

  async bytes() {
    return this.arrayBuffer().then(all => new Uint8Array(all));
  }

  async blob() {
    return new Blob([(await this.quiet()).stdout]);
  }

  run() {
    if (this.#hasRun) return this;
    this.#hasRun = true;
    try {
      this.#script.run((code, stdout, stderr) => this.#end(code, stdout, stderr), this.#reject);
    } catch (e) {
      this.#reject(e);
    }
    return this;
  }

  then(onFulfilled, onRejected) {
    this.run();
    return super.then(onFulfilled, onRejected);
  }

  static get [Symbol.species]() {
    return Promise;
  }
}

const cwdSymbol = Symbol("cwd"), envSymbol = Symbol("env"), throwsSymbol = Symbol("throws");

class ShellPrototype {
  env(given) {
    if (given === undefined || given === process.env) this[envSymbol] = process.env;
    else if (given) this[envSymbol] = Object.assign({}, given);
    else throw new TypeError("env must be an object or undefined");
    return this;
  }

  cwd(path) {
    if (path !== undefined && typeof path !== "string") throw new TypeError("cwd must be a string or undefined");
    this[cwdSymbol] = placeFor(path);
    return this;
  }

  nothrow() {
    this[throwsSymbol] = false;
    return this;
  }

  throws(doThrow) {
    this[throwsSymbol] = !!doThrow;
    return this;
  }
}

function start(shell, first, rest) {
  if (first?.raw === undefined) throw new Error("Please use '$' as a tagged template function: $`cmd arg1 arg2`");
  const script = new Script();
  script.read(first.raw, rest);
  if (shell[cwdSymbol]) script.setCwd(shell[cwdSymbol]);
  if (shell[envSymbol]) script.setEnv(shell[envSymbol]);
  return new ShellPromise(script, shell[throwsSymbol]);
}

function equip(shell, prototype) {
  Object.setPrototypeOf(shell, prototype);
  shell[cwdSymbol] = undefined;
  shell[envSymbol] = process.env;
  shell[throwsSymbol] = true;
  return shell;
}

function Shell() {
  if (!new.target) throw new TypeError("Class constructor Shell cannot be invoked without 'new'");
  const made = function Shell(first, ...rest) {
    return start(made, first, rest);
  };
  return Object.defineProperty(equip(made, new.target.prototype), "name", { value: "Shell", configurable: true, enumerable: true });
}
Shell.prototype = ShellPrototype.prototype;
Object.setPrototypeOf(Shell, ShellPrototype);

function BunShell(first, ...rest) {
  return start(BunShell, first, rest);
}
equip(BunShell, ShellPrototype.prototype);
Object.defineProperties(BunShell, { Shell: { value: Shell, enumerable: true }, ShellPromise: { value: ShellPromise, enumerable: true }, ShellError: { value: ShellError, enumerable: true } });
BunShell.braces = function braces_(pattern, options) {
  $$check(options === undefined);
  return braces(pattern);
};
BunShell.escape = escape;

export { BunShell as $ };
