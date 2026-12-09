import { latin1, utf8Length, withUtf8 } from "dough";
import { bytesOf, display, Vec8 } from "../../bun/rust/bytes.ts";
import { Panic } from "../../bun/rust/core.ts";
import type { Script as Tree } from "../../bun/shell/ast.ts";
import { calculateExpandedAmount, expand, ParserError, tokenize } from "../../bun/shell/braces.ts";
import { escape8bit } from "../../bun/shell/chars.ts";
import { Variables } from "../../bun/shell/run/env.ts";
import { Host, Interpreter } from "../../bun/shell/run/interpreter.ts";
import { Foreign, ForeignKind } from "../../bun/shell/run/io.ts";
import { Failure } from "../../bun/shell/run/paths.ts";
import { needsEscape, Source } from "../../bun/shell/script.ts";
import { messageOf } from "../../bun/sys/messages.ts";
import { $apart } from "../async.ts";
import { Blob, Response } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError } from "./coded.ts";
import { $withBytes } from "./digests.ts";
import { BunFile } from "./node-bun-files.ts";

type Bytes = Lasting<Uint8Array>;

function fail(message: string): never {
  throw new Error(message);
}

export function braces<T>(pattern: T, options?): $Placed<string[]> {
  if (options !== undefined) $refuse("There are no options for this");
  const text = $textOf(pattern), lexed = tokenize(new TextEncoder().encode(text)), count = calculateExpandedAmount(lexed.tokens), out: Vec8[] = [];
  if (count === 0) return [text];
  if (count > 65536) fail("Too many brace expansions (" + count + " > 65536)");
  for (let i = 0; i < count; i++) out.push(new Vec8(0));
  const failed = expand(lexed.tokens, out, lexed.containsNested);
  if (failed !== undefined) fail(failed.error === ParserError.TooManyBraces ? "Too many braces in brace expansion" : "Unexpected token while expanding braces");
  return out.map(each => display(each.view()));
}

export function escape<T>(input: T): string {
  const text = $textOf(input), out = new Vec8(0);
  if (!needsEscape(text)) return text;
  withUtf8(text, bytes => escape8bit(true, false, bytes, out));
  return display(out.view());
}

function withoutNull(what: string, text: string, shown: string): string {
  if (text.includes("\0")) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The shell " + what + " must be a string without null bytes. Received " + shown);
  return text;
}

function wordOf<T>(value: T): string {
  const text = $textOf(value);
  if (!withoutNull("argument", text, '"' + text + '"').isWellFormed()) fail("Shell script string contains invalid UTF-16");
  return text;
}

/** Each code unit is a byte. */
function raw(text: string): string {
  return utf8Length(text) === text.length ? text : withUtf8(text, bytes => latin1(bytes));
}

function setting(what: string, text: string): string {
  return raw(withoutNull(what, text, JSON.stringify(text)));
}

class Redirected extends Foreign {
  constructor(
    kind: ForeignKind,
    private readonly read: () => Bytes,
    private readonly write: ((at: usize, bytes: Uint8Array) => usize) | null,
    fd: i32 = -1,
  ) {
    super(kind, fd, "");
  }

  contents(): Bytes {
    return this.read();
  }

  store(at: usize, bytes: Uint8Array): usize {
    return this.write?.(at, bytes) ?? 0;
  }

  release(): void {}
}

function storeIn(room: Uint8Array, bytes: Uint8Array): usize {
  const count = Math.min(room.length, bytes.length);
  room.set(bytes.subarray(0, count));
  return count;
}

function errorOf(reason: unknown): unknown {
  return reason instanceof Failure ? new SystemError(messageOf(reason.errno) || "unknown error", $failure(-reason.errno, "", "").code, -reason.errno, reason.call, display(bytesOf(reason.path)), undefined) : reason;
}

class ScriptHost extends Host {
  constructor(
    private readonly objects: (() => Foreign)[],
    private readonly onEnd: (code: int, stdout: Buffer, stderr: Buffer) => void,
    private readonly onFailure: (reason: unknown) => void,
  ) {
    super(["1", "true"].includes(process.env.BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS ?? ""));
  }

  executable(): string {
    check(false);
  }

  path(): string {
    return raw(process.env.PATH ?? "") || "/usr/bin:/bin";
  }

  argument(n: u8): string {
    return raw(process.argv.at(n) ?? "");
  }

  object(index: u32): Foreign {
    return (this.objects.at(index) ?? fail("Invalid JS object reference in shell"))();
  }

  error(message: string): unknown {
    return new Error(message);
  }

  invalidArgument(message: string): unknown {
    return new $CodedTypeError("ERR_INVALID_ARG_TYPE", message);
  }

  resolve(code: int, stdout: Own<Uint8Array>, stderr: Own<Uint8Array>): void {
    const out = Buffer.$of(stdout), complaints = Buffer.$of(stderr);
    $tellLater(() => this.onEnd(code, out, complaints));
  }

  reject(reason: unknown): void {
    const e = errorOf(reason);
    $tellLater(() => this.onFailure(e));
  }
}

function noVariables(): Variables {
  return new Variables(new Map<string, string>(), false);
}

function hasOwnText<T>(it: T): boolean {
  if ($kindOf(it) === $Kind.Record) return $isUntyped() ? $vague(it).toString !== $vague(new $Record<unknown>()).toString && typeof $vague(it).toString === "function" : typeof it.$own("toString") === "function";
  return $kindOf(it) === $Kind.Error || $kindOf(it) === $Kind.Function || $hasMember(it, "toString");
}

function rawIn<T>(it: T): unknown {
  if ($kindOf(it) === $Kind.Record) return Object.hasOwn(it, "raw") ? $vague(it).raw : undefined;
  return $kindOf(it) === $Kind.Object || $kindOf(it) === $Kind.Instance ? ("raw" in it ? it.raw : undefined) : undefined;
}

export class Script {
  private readonly source = new Source();
  private readonly objects: (() => Foreign)[] = [];
  private tree: Tree | null = null;
  private variables = noVariables();
  private place: string | null = null;
  isQuiet = false;

  private addObject(make: Own<() => Foreign>): void {
    this.objects.push(make);
    this.source.addObject();
  }

  private addValue<T>(value: T, depth: int): void {
    $asMade(value, it => {
      if ($kindOf(it) === $Kind.Primitive) return this.source.addValue(wordOf(it));
      if (it instanceof BunFile) {
        const path = it.$path;
        return typeof path === "string" ? this.source.addValue(wordOf(path)) : this.addObject(() => new Redirected(ForeignKind.Blob, () => it.$contents(), null, path));
      }
      if (it instanceof Blob) return this.addObject(() => new Redirected(ForeignKind.Blob, () => it.$contents(), null));
      if (it instanceof Response) {
        return this.addObject(() => {
          const all = it.$taken();
          return new Redirected(ForeignKind.Response, () => all, null);
        });
      }
      if ($kindOf(it) === $Kind.Typed || $classNameOf(it) === "ArrayBuffer" || $classNameOf(it) === "DataView") {
        return this.addObject(() => new Redirected(ForeignKind.Buffer, () => $withBytes(it, "utf8", (all): Bytes => all.slice()), (at, bytes) => $withBytes(it, "utf8", (all): usize => storeIn(all.subarray(at), bytes))));
      }
      if ($kindOf(it) === $Kind.List) {
        if (depth >= 100) fail("Shell script template arrays cannot be nested more than 100 levels deep");
        let left = it.length;
        for (const each of it) {
          this.addValue(each, depth + 1);
          if (--left > 0) this.source.add(" ");
        }
        return;
      }
      const text = rawIn(it);
      if (text != null && text !== "") return this.source.add(wordOf(text));
      if (!hasOwnText(it)) fail("Invalid JS object used in shell: " + $textOf(it) + ", you might need to call `.toString()` on it");
      this.source.addValue(wordOf(it));
    });
  }

  read<S, A>(strings: S, values: A): void {
    let i = 0;
    for (const value of values) if (i + 1 < strings.length) this.source.add(wordOf(strings[i++])), this.addValue(value, 0);
    if (i + 1 < strings.length) this.source.add(wordOf(strings[i])), fail("Shell script template has fewer values than placeholders");
    if (i < strings.length) this.source.add(wordOf(strings[i]));
    try {
      this.tree = this.source.tree(fail);
    } catch (e) {
      throw e instanceof Panic ? new Error("Failed to parse the shell script") : e;
    }
  }

  setCwd<T>(path: T): void {
    this.place = setting("cwd", $textOf(path));
  }

  setEnv<T>(given: T): void {
    if (typeof given !== "object" || given === null) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "env must be an object");
    this.variables = noVariables();
    for (const [name, value] of Object.entries(given)) if (value !== undefined) this.variables.set(setting("env key", name), setting("env value", $textOf(value)));
  }

  run(onEnd: Own<(code: int, stdout: Buffer, stderr: Buffer) => void>, onFailure: Own<(reason: unknown) => void>): void {
    try {
      const made = new Interpreter(new ScriptHost(this.objects.slice(), onEnd, onFailure), this.tree!, this.variables, this.place, true);
      $below(() => $apart(() => made.run(this.isQuiet)));
    } catch (e) {
      throw errorOf(e);
    }
  }
}
