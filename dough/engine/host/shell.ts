"use dough";
// What `Bun.$` needs of bun/shell.
import { getenv, latin1, utf8Length, withLatin1, withUtf8 } from "dough";
import { bytesOf as bytesOfRaw, display, isAllAscii, Vec8 } from "../../bun/rust/bytes.ts";
import type { Bytes } from "../../bun/rust/bytes.ts";
import { Err, Panic } from "../../bun/rust/core.ts";
import { isAsciiWithoutNull } from "../../bun/rust/search.ts";
import type { Script } from "../../bun/shell/ast.ts";
import { astToJson, tokensToJson } from "../../bun/shell/brace-tokens.ts";
import { calculateExpandedAmount, expand, Parser, ParserError, tokenize } from "../../bun/shell/braces.ts";
import { escape8bit } from "../../bun/shell/chars.ts";
import { Variables } from "../../bun/shell/run/env.ts";
import { hearCtrlC, Host, Interpreter } from "../../bun/shell/run/interpreter.ts";
import { Foreign, ForeignKind } from "../../bun/shell/run/io.ts";
import { Failure } from "../../bun/shell/run/paths.ts";
import { needsEscape, Source } from "../../bun/shell/script.ts";
import { messageOf } from "../../bun/sys/messages.ts";
import * as E from "../index.ts";
import { Args, JSObject, Loose } from "../index.ts";
import type { JS } from "../index.ts";
import { BlobObject } from "./net/blob.ts";
import { ResponseObject } from "./net/response.ts";
import { copyOf, Handler, isBinary, Native, newNodeBuffer, refuse, systemError, typeErrorWith, utf8, variable } from "./net/shared.ts";
import { handleSignal, lookForSignals } from "./signals.ts";
import { bytesOf, errorWithCode, expose, misplaced, newError, optionOf } from "./system.ts";
import { ReadableObject } from "./streams/readable.ts";

const MAX_BRACE_EXPANSIONS = 65536;
const MAX_ARRAY_DEPTH = 100;

function fail(message: string): never {
  throw newError(message);
}

function braces(args: Args): JS {
  const text = E.toStr(args.at(0));
  const options = args.at(1);
  if (options != null && !(options instanceof JSObject)) refuse("BracesOptions must be an object");
  const wants = (name: Atom): boolean => options instanceof JSObject && E.toBoolean(optionOf(options, name));
  const wantsTokens = wants("tokenize");
  const wantsTree = wants("parse");
  const bytes: Bytes = new TextEncoder().encode(text);
  const lexed = tokenize(bytes);
  const count = calculateExpandedAmount(lexed.tokens);
  if (wantsTokens) return display(tokensToJson(lexed.tokens).view());
  if (wantsTree) {
    const root = Parser.init(lexed.tokens).parse();
    if (root instanceof Err)
      fail((root.error === ParserError.TooManyBraces ? "TooManyBraces" : "UnexpectedToken") + " failed to parse braces");
    return display(astToJson(root).view());
  }
  if (count === 0) return E.arrayOf([text]);
  if (count > MAX_BRACE_EXPANSIONS) fail("Too many brace expansions (" + count + " > " + MAX_BRACE_EXPANSIONS + ")");
  const out: Vec8[] = [];
  for (let i = 0; i < count; i++) out.push(new Vec8());
  const failed = expand(lexed.tokens, out, lexed.containsNested);
  if (failed !== undefined)
    fail(failed.error === ParserError.TooManyBraces ? "Too many braces in brace expansion" : "Unexpected token while expanding braces");
  return E.arrayOf(out.map<JS>(each => display(each.view())));
}

const escaped = new Vec8();

function escape(text: string): string {
  if (!needsEscape(text)) return text;
  return text.length <= 1024 ? escapeIn(escaped, text) : escapeIn(new Vec8(), text);
}

function escapeIn(out: Vec8, text: string): string {
  out.truncate(0);
  withUtf8(text, bytes => escape8bit(true, false, bytes, out));
  return isAllAscii(out.view()) ? latin1(out.view()) : display(out.view());
}

function textOf(v: JS): string {
  const text = E.toStr(v);
  if (text.includes("\0")) {
    throw errorWithCode(
      E.realm.typeErrorProto,
      "ERR_INVALID_ARG_VALUE",
      'The shell argument must be a string without null bytes. Received "' + text + '"',
    );
  }
  if (!text.isWellFormed()) fail("Shell script string contains invalid UTF-16");
  return text;
}

function addValue(source: Source, v: JS, objects: JS[], depth: int): void {
  if (!(v instanceof JSObject) || v instanceof E.StringObject) return source.addValue(textOf(v));
  const path = v instanceof BlobObject ? (v.file?.path ?? "") : "";
  if (path !== "") return source.addValue(textOf(path));
  if (isBinary(v) || v instanceof BlobObject || v instanceof ResponseObject) {
    objects.push(v);
    return source.addObject();
  }
  if (v instanceof ReadableObject) {
    fail(
      "ReadableStream is not supported as a shell redirect yet. Buffer it first, e.g. `< ${await new Response(stream).blob()}`, " +
        "or use Bun.spawn({ stdin: stream })",
    );
  }
  if (E.isArray(v)) {
    if (depth >= MAX_ARRAY_DEPTH) fail("Shell script template arrays cannot be nested more than " + MAX_ARRAY_DEPTH + " levels deep");
    const all = E.listFrom(v);
    for (let i = 0; i < all.length; i++) {
      addValue(source, all[i], objects, depth + 1);
      if (i + 1 < all.length) source.add(" ");
    }
    return;
  }
  const raw = v.hasOwn("raw") ? v.getProp("raw") : undefined;
  if (raw != null && raw !== "") return source.add(textOf(raw));
  if (E.isCallable(v.getProp("toString"))) return source.addValue(textOf(v));
  fail("Invalid JS object used in shell: [object Object], you might need to call `.toString()` on it");
}

/** Of the strings of a template and its values */
function sourceOf(args: Args, objects: JS[]): Source {
  const source = new Source();
  const strings = E.listFrom(args.at(0));
  const values = E.listFrom(args.at(1));
  for (let i = 0; i < strings.length; i++) {
    source.add(textOf(strings[i]));
    if (i + 1 === strings.length) break;
    if (i >= values.length) fail("Shell script template has fewer values than placeholders");
    addValue(source, values[i], objects, 0);
  }
  return source;
}

function unlessPanicked<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    throw e instanceof Panic ? newError("Failed to parse the shell script") : e;
  }
}

/** Each code unit is a byte. */
const raw = (text: string): string => (utf8Length(text) === text.length ? text : latin1(utf8(text)));

class Redirected extends Foreign {
  constructor(
    kind: ForeignKind,
    private value: JS,
    fd: i32 = -1,
    path: string = "",
  ) {
    super(kind, fd, path);
    this.pin(1);
  }

  private pin(more: int): void {
    if (this.value instanceof E.BufferView || this.value instanceof E.BufferObject) this.value.block.pins += more;
  }

  release(): void {
    this.pin(-1);
    this.value = undefined;
  }

  static ofBlob(kind: ForeignKind, blob: BlobObject): Redirected {
    return new Redirected(kind, blob, blob.file?.fd ?? -1, raw(blob.file?.path ?? ""));
  }

  contents(): Bytes {
    if (this.value instanceof BlobObject) return this.value.view();
    return copyOf(bytesOf(this.value, "data"));
  }

  store(at: usize, bytes: Uint8Array): usize {
    if (this.value === undefined) return 0;
    const room = bytesOf(this.value, "data").subarray(at);
    const n = Math.min(room.length, bytes.length);
    room.set(bytes.subarray(0, n));
    return n;
  }
}

function errorOf(reason: unknown): JS {
  if (!(reason instanceof Failure)) return E.asThrown(reason);
  const error = systemError(0 - reason.errno, reason.call, display(bytesOfRaw(reason.path)));
  error.setProp("message", messageOf(reason.errno) || "unknown error");
  return error;
}

let hasAllBuiltins: boolean | null = null;

abstract class ProcessHost extends Host {
  constructor() {
    super((hasAllBuiltins ??= ["1", "true"].includes(getenv("BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS") ?? "")));
  }

  executable(): string {
    return raw(E.toStr(E.getV(E.realm.global.getProp("process"), "execPath")));
  }

  path(): string {
    return raw(variable("PATH")) || "/usr/bin:/bin";
  }

  error(message: string): unknown {
    return newError(message);
  }

  invalidArgument(message: string): unknown {
    return typeErrorWith("ERR_INVALID_ARG_TYPE", message);
  }
}

class ScriptHost extends ProcessHost {
  constructor(
    private readonly objects: JS[],
    private readonly onEnd: Handler,
    private readonly onFailure: Handler,
    private readonly onProcess: JS,
  ) {
    super();
  }

  noteProcess(pid: i32, isRunning: boolean): void {
    if (this.onProcess !== undefined) E.attempt<JS>(() => E.call2(this.onProcess, undefined, pid, isRunning), () => undefined);
  }

  argument(n: u8): string {
    const word = E.getV(E.getV(E.realm.global.getProp("Bun"), "argv"), n);
    return typeof word === "string" ? raw(word) : "";
  }

  object(index: u32): Foreign {
    const v = this.objects.at(index) ?? fail("Invalid JS object reference in shell");
    if (v instanceof BlobObject) return Redirected.ofBlob(ForeignKind.Blob, v.copy());
    if (v instanceof ResponseObject) return Redirected.ofBlob(ForeignKind.Response, v.takeInMemory() ?? (v.giveAway(), new BlobObject(null)));
    return new Redirected(ForeignKind.Buffer, v);
  }

  resolve(code: int, stdout: Own<Uint8Array>, stderr: Own<Uint8Array>): void {
    this.objects.length = 0;
    this.onEnd.call(undefined, code, newNodeBuffer(stdout), newNodeBuffer(stderr), 3, thrown => void E.host.uncaught(thrown));
  }

  reject(reason: unknown): void {
    this.onFailure.call(undefined, errorOf(reason), undefined, undefined, 1, thrown => void E.host.uncaught(thrown));
  }
}

/** For a script that is all there is */
class CommandLineHost extends ProcessHost {
  constructor(
    private readonly words: string[],
    private readonly end: (code: int) => void,
  ) {
    super();
  }

  noteProcess(pid: i32, isRunning: boolean): void {
    lookForSignals();
  }

  argument(n: u8): string {
    return raw(this.words.at(n) ?? "");
  }

  object(): Foreign {
    throw "Invalid JS object reference in shell";
  }

  resolve(code: int): void {
    this.end(code);
  }

  reject(reason: unknown): void {
    const text = reason instanceof Failure ? "bunsh: " + messageOf(reason.errno) + ": " + display(bytesOfRaw(reason.path)) : String(reason);
    console.error("error: " + text);
    process.exit(1);
  }
}

/** `words`: `$0` and so on */
export function runShellScript(
  text: string,
  name: string,
  words: Own<string[]>,
  env: Variables = variablesOf(E.getV(E.realm.global.getProp("process"), "env")),
  cwd: string | null = null,
  end: Own<(code: int) => void> = code => process.exit(code & 255),
): void {
  "use gate";
  const source = new Source();
  source.add(text);
  const script = source.tree(message => {
    console.error("error: Failed to run " + name + ": " + message);
    process.exit(1);
  });
  handleSignal(2, hearCtrlC);
  new Interpreter(new CommandLineHost(words, end), script, env, cwd, false).run(false);
}

class ParsedScript extends Loose {
  env = new Variables();
  cwd: string | null = null;
  isQuiet = false;

  constructor(
    shape: E.Shape,
    readonly script: Script,
    readonly objects: JS[],
  ) {
    super(shape);
  }
}

class ShellInterpreter extends Loose {
  constructor(
    shape: E.Shape,
    readonly interpreter: Interpreter,
    readonly isQuiet: boolean,
  ) {
    super(shape);
  }
}

function withoutNull(what: string, text: string): string {
  if (withLatin1(text, bytes => isAsciiWithoutNull(bytes)) === true) return text;
  if (!text.includes("\0")) return raw(text);
  throw typeErrorWith(
    "ERR_INVALID_ARG_VALUE",
    "The shell " + what + " must be a string without null bytes. Received " + JSON.stringify(text),
  );
}

function variablesOf(given: JS): Variables {
  if (!(given instanceof JSObject)) refuse("env must be an object");
  const env = new Variables();
  for (const key of E.enumerableKeys(given)) {
    const value = given.getProp(key);
    if (value !== undefined) env.set(withoutNull("env key", E.keyToValue(key) as string), withoutNull("env value", E.toStr(value)));
  }
  return env;
}

function translatingFailures<T>(run: () => T): T {
  try {
    return run();
  } catch (e) {
    throw e instanceof Failure ? errorOf(e) : e;
  }
}

function exposeInterpreter(binding: JSObject): void {
  "use gates for arrows";
  const parsed = new Native<ParsedScript>("ParsedShellScript", v => (v instanceof ParsedScript ? v : null));
  parsed.method("setCwd", 1, (self, args) => void (self.cwd = withoutNull("cwd", E.toStr(args.at(0)))));
  parsed.method("setEnv", 1, (self, args) => void (self.env = variablesOf(args.at(0))));
  parsed.method("setQuiet", 1, (self, args) => void (self.isQuiet = E.toBoolean(args.at(0))));
  const parsedShape = parsed.seal();
  expose(binding, "createParsedShellScript", 2, (self, args) => {
    const objects: JS[] = [];
    const script = unlessPanicked(() => sourceOf(args, objects).tree(fail));
    return new ParsedScript(parsedShape, script, objects);
  });
  const interpreters = new Native<ShellInterpreter>("ShellInterpreter", v => (v instanceof ShellInterpreter ? v : null));
  interpreters.method("run", 0, self => void translatingFailures(() => self.interpreter.run(self.isQuiet)));
  const shape = interpreters.seal();
  expose(binding, "createShellInterpreter", 3, (self, args) => {
    const what = args.at(2);
    if (!(what instanceof ParsedScript)) misplaced();
    const host = new ScriptHost(what.objects.slice(), new Handler(args.at(0)), new Handler(args.at(1)), binding.getProp("onShellProcess"));
    const made = translatingFailures(() => new Interpreter(host, what.script, what.env.copy(), what.cwd, true));
    return new ShellInterpreter(shape, made, what.isQuiet);
  });
}

export function exposeShell(binding: JSObject): void {
  expose(binding, "braces", 1, (self, args) => braces(args));
  binding.append("shellEscape", E.newNative("escape", 1, (self, args) => escape(E.toStr(args.at(0)))), E.P.All);
  expose(binding, "shellLex", 2, (self, args) => unlessPanicked(() => sourceOf(args, []).tokensAsJson(fail)));
  expose(binding, "shellParse", 2, (self, args) => unlessPanicked(() => sourceOf(args, []).treeAsJson(fail)));
  exposeInterpreter(binding);
}
