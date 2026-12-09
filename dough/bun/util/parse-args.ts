"use dough";
// From runtime/node/util/parse_args.rs and parse_args_utils.rs
import { joined, typeErrorWith } from "../../engine/host/net/shared.ts";
import * as E from "../../engine/index.ts";
import { JSArray, JSObject, P } from "../../engine/index.ts";
import type { JS, Key } from "../../engine/index.ts";

class Definition {
  shortName = "";
  takesString = false;
  isMultiple = false;
  defaultValue: JS = undefined;

  constructor(readonly longName: string) {}

  get spelledShort(): string {
    return this.shortName === "" ? "" : "-" + this.shortName + ", ";
  }
}

class OptionToken implements Value {
  constructor(
    readonly index: int,
    readonly name: string,
    readonly rawName: string,
    readonly value: JS,
    readonly isInline: boolean,
    readonly definition: Definition | undefined,
    readonly isNegative: boolean,
    /** One of `-abc`, which messages spell without the dash */
    readonly isInGroup: boolean,
  ) {}

  get shownName(): string {
    return this.isInGroup ? this.rawName.slice(1) : this.rawName;
  }
}

function fail(code: string, parts: string[]): never {
  throw typeErrorWith(code, joined(parts, ""));
}

function badType(name: string, expected: string, v: JS): never {
  fail("ERR_INVALID_ARG_TYPE", ['The "', name, '" property must be ', expected, ", got ", v instanceof JSArray ? "array" : E.typeOf(v)]);
}

function expectType(v: JS, name: string, type: Atom): void {
  if (E.typeOf(v) !== type) badType(name, "of type " + type, v);
}

function expectObject(v: JS, name: string): JSObject {
  if (!(v instanceof JSObject) || v instanceof JSArray) badType(name, "of type object", v);
  return v;
}

function expectArray(v: JS, name: string): JSArray {
  if (!(v instanceof JSArray)) badType(name, "an instance of Array", v);
  return v;
}

function own(o: JS, key: Key): JS {
  return o instanceof JSObject && o.hasOwn(key) ? o.getProp(key) : undefined;
}

function definitionOf(longName: string, v: JS): Definition {
  const name = joined(["options.", longName], "");
  const o = expectObject(v, name);
  const option = new Definition(longName);
  const type = own(o, "type");
  if (type !== "string" && type !== "boolean") fail("ERR_INVALID_ARG_TYPE", [name, ".type must be one of: boolean|string"]);
  option.takesString = type === "string";
  if (o.hasOwn("short")) {
    const short = o.getProp("short");
    if (typeof short !== "string") badType(name + ".short", "of type string", short);
    if (short.length !== 1) fail("ERR_INVALID_ARG_VALUE", [name, ".short must be a single character"]);
    option.shortName = short;
  }
  const isMultiple = own(o, "multiple");
  if (isMultiple !== undefined) expectType(isMultiple, name + ".multiple", "boolean");
  option.isMultiple = isMultiple === true;
  const value = own(o, "default");
  if (value === undefined) return option;
  const expected: Atom = option.takesString ? "string" : "boolean";
  if (!option.isMultiple) expectType(value, name + ".default", expected);
  else {
    const all = expectArray(value, name + ".default");
    for (let i = 0; i < all.length; i++) if (E.typeOf(E.getIndex(all, i)) !== expected) expectType(all, name + ".default[" + i + "]", expected);
  }
  option.defaultValue = value;
  return option;
}

class Parser {
  readonly values: JSObject = new E.PlainObject(E.rootShape(null), 4);
  readonly positionals: JSArray = E.arrayOf([]);
  readonly tokens: JSArray = E.arrayOf([]);
  private index: int = 0;

  constructor(
    private readonly args: JSArray,
    private readonly start: int,
    private readonly definitions: Definition[],
    private readonly isStrict: boolean,
    private readonly allowsPositionals: boolean,
    private readonly allowsNegative: boolean,
    private readonly wantsTokens: boolean,
  ) {}

  private byShortName(name: string): Definition | undefined {
    return this.definitions.find(d => d.shortName === name) ?? this.definitions.findLast(d => d.longName === name);
  }

  private byLongName(name: string): Definition | undefined {
    return this.definitions.find(d => d.longName === name);
  }

  private record(kind: string, names: Atom[], values: JS[]): void {
    if (!this.wantsTokens) return;
    const token = E.objectWith("kind", kind);
    for (let i = 0; i < names.length; i++) token.append(names[i], values[i], P.All);
    this.tokens.push(token);
  }

  private checkUsage(token: OptionToken): void {
    const option = token.definition;
    const shown = token.shownName;
    if (option === undefined && this.allowsPositionals) {
      const advice = "'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"";
      fail("ERR_PARSE_ARGS_UNKNOWN_OPTION", ["Unknown option '", shown, advice, shown, '"']);
    }
    const isMissing = option !== undefined && option.takesString && typeof token.value !== "string";
    if (option === undefined || (isMissing && token.isNegative)) fail("ERR_PARSE_ARGS_UNKNOWN_OPTION", ["Unknown option '", shown, "'"]);
    const isTooMuch = !option.takesString && token.value !== undefined;
    if (!isMissing && !isTooMuch) return;
    const complaint = isMissing ? " <value>' argument missing" : "' does not take an argument";
    fail("ERR_PARSE_ARGS_INVALID_OPTION_VALUE", ["Option '", option.spelledShort, "--", token.name, complaint]);
  }

  private checkValue(token: OptionToken): void {
    if (token.isInline) return;
    const value = E.toStr(token.value);
    if (value.length < 2 || !value.startsWith("-")) return;
    const shown = token.shownName;
    const use = token.rawName.startsWith("--") && !token.isInGroup ? [shown, "=-XYZ'."] : ["--", token.name, "=-XYZ' or '", shown, "-XYZ'."];
    const question = "' argument is ambiguous.\nDid you forget to specify the option argument for '";
    const advice = "'?\nTo specify an option argument starting with a dash use '";
    fail("ERR_PARSE_ARGS_INVALID_OPTION_VALUE", ["Option '", shown, question, shown, advice, ...use]);
  }

  private store(token: OptionToken): void {
    if (token.name === "__proto__") return;
    const key = E.keyOfString(token.name);
    const value = token.value === undefined ? !token.isNegative : token.value;
    const list = own(this.values, key);
    if (token.definition?.isMultiple !== true) this.values.create(key, value);
    else if (list instanceof JSArray) list.push(value);
    else this.values.create(key, E.arrayOf([value]));
  }

  private option(token: OptionToken): void {
    if (this.isStrict) {
      this.checkUsage(token);
      this.checkValue(token);
    }
    this.store(token);
    const isInline = token.value === undefined ? undefined : token.isInline;
    this.record("option", ["name", "rawName", "index", "value", "inlineValue"], [token.name, token.rawName, token.index, token.value, isInline]);
  }

  private positional(value: JS): void {
    if (!this.allowsPositionals) {
      const complaint = "'. This command does not take positional arguments";
      fail("ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL", ["Unexpected argument '", E.toStr(value), complaint]);
    }
    this.positionals.push(value);
    this.record("positional", ["index", "value"], [this.index, value]);
  }

  /** Takes the next argument for its value, if it wants one. */
  private lone(name: string, rawName: string, option: Definition | undefined, isNegative: boolean, isInGroup: boolean, count: int): void {
    const index = this.index;
    const takesNext = option?.takesString === true && index + 1 < count && !isNegative;
    const value = takesNext ? E.getIndex(this.args, this.start + index + 1) : undefined;
    this.option(new OptionToken(index, name, rawName, value, !takesNext, option, isNegative, isInGroup));
    if (takesNext) this.index++;
  }

  private short(arg: string, count: int): void {
    const isGroup = arg.length > 2 && this.byShortName(arg[1])?.takesString !== true;
    for (let i = 1; i < arg.length; i++) {
      const option = this.byShortName(arg[i]);
      const name = option?.longName ?? arg[i];
      if (option?.takesString === true && i < arg.length - 1) {
        return this.option(new OptionToken(this.index, name, "-" + arg[i], arg.slice(i + 1), true, option, false, isGroup));
      }
      this.lone(name, "-" + arg[i], option, false, isGroup, count);
    }
  }

  private long(arg: string, count: int): void {
    const equals = arg.indexOf("=");
    if (equals >= 3) {
      const name = arg.slice(2, equals);
      return this.option(
        new OptionToken(this.index, name, arg.slice(0, equals), arg.slice(equals + 1), true, this.byLongName(name), false, false),
      );
    }
    const isNegative = this.allowsNegative && arg.startsWith("--no-");
    const name = arg.slice(isNegative ? 5 : 2);
    this.lone(name, arg, this.byLongName(name), isNegative, false, count);
  }

  run(): void {
    const count = this.args.length - this.start;
    let isTerminated = false;
    for (; this.index < count; this.index++) {
      const value = E.getIndex(this.args, this.start + this.index);
      const arg = isTerminated ? "" : E.toStr(value);
      if (arg.length < 2 || !arg.startsWith("-")) this.positional(value);
      else if (arg !== "--") arg.startsWith("--") ? this.long(arg, count) : this.short(arg, count);
      else {
        this.record("option-terminator", ["index"], [this.index]);
        isTerminated = true;
      }
    }
    for (const option of this.definitions) {
      const key = E.keyOfString(option.longName);
      if (option.defaultValue === undefined || option.longName === "__proto__" || this.values.hasOwn(key)) continue;
      this.values.create(key, option.defaultValue);
    }
  }
}

const EVALUATES = ["-e", "--eval", "-p", "--print"];

export function parseArgs(config: JS, process: JS): JSObject {
  const given = own(config, "args");
  const argv = given == null ? E.getV(process, "argv") : expectArray(given, "args");
  const execArgv = given == null ? E.getV(process, "execArgv") : undefined;
  const args = argv instanceof JSArray ? argv : E.arrayOf([]);
  const evaluates = execArgv instanceof JSArray && E.listFrom(execArgv).some(v => typeof v === "string" && EVALUATES.includes(v));
  const isStrict = own(config, "strict") ?? true;
  const allowsPositionals = own(config, "allowPositionals") ?? !E.toBoolean(isStrict);
  const wantsTokens = own(config, "tokens") ?? false;
  const allowsNegative = own(config, "allowNegative") ?? false;
  const options = own(config, "options");
  expectType(isStrict, "strict", "boolean");
  expectType(allowsPositionals, "allowPositionals", "boolean");
  expectType(wantsTokens, "tokens", "boolean");
  expectType(allowsNegative, "allowNegative", "boolean");
  const definitions: Definition[] = [];
  if (options != null) {
    const all = expectObject(options, "options");
    for (const key of all.ownKeys()) {
      const name = E.keyToValue(key);
      if (typeof name === "string" && E.isEnumerable(all, key)) definitions.push(definitionOf(name, all.getProp(key)));
    }
  }
  const start = given != null ? 0 : evaluates ? 1 : 2;
  const flags = [isStrict === true, allowsPositionals === true, allowsNegative === true, wantsTokens === true];
  const parser = new Parser(args, start, definitions, flags[0], flags[1], flags[2], flags[3]);
  parser.run();
  const result = E.objectWith("values", parser.values);
  result.append("positionals", parser.positionals, P.All);
  if (wantsTokens === true) result.append("tokens", parser.tokens, P.All);
  return result;
}
