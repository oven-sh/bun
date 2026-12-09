import { $CodedTypeError } from "./coded.ts";

class Option {
  constructor(
    readonly name: string,
    readonly takesText: boolean,
    readonly short: string | undefined,
    readonly isMultiple: boolean,
    readonly otherwise: unknown,
  ) {}
}

function member(of, name) {
  return of !== undefined && name in of ? of[name] : undefined;
}

function isBad(what: string, message: string): never {
  throw new $CodedTypeError("ERR_PARSE_ARGS_" + what, message);
}

class Parser {
  readonly values: $Shared<$Record<unknown>> = new $Record<unknown>();
  readonly positionals: Gc<string[]> = [];
  readonly tokens: Gc<unknown[]> = [];
  private readonly lists = new Map<string, Gc<unknown[]>>();

  constructor(
    private readonly options: Option[],
    private readonly isStrict: boolean,
    private readonly takesPositionals: boolean,
    private readonly takesNegative: boolean,
  ) {
    this.values.$makeBare();
  }

  private named(name: string): Option | undefined {
    return this.options.find(it => it.name === name);
  }

  private longFor(short: string): string {
    return this.options.find(it => it.short === short)?.name ?? short;
  }

  private positional(value: string, index: int): void {
    if (!this.takesPositionals) isBad("UNEXPECTED_POSITIONAL", "Unexpected argument '" + value + "'. This command does not take positional arguments");
    this.positionals.push(value);
    if ($mentions("tokens")) this.tokens.push({ kind: "positional", index, value });
  }

  private mustFit(it: Option | undefined, name: string, rawName: string, value: string | undefined, isInline: boolean): void {
    if (it === undefined) {
      const hint = ". To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- " + $json(rawName)!;
      isBad("UNKNOWN_OPTION", "Unknown option '" + rawName + "'" + (this.takesPositionals ? hint : ""));
    }
    const both = (it.short === undefined ? "" : "-" + it.short + ", ") + "--" + it.name;
    if (it.takesText && value === undefined) isBad("INVALID_OPTION_VALUE", "Option '" + both + " <value>' argument missing");
    if (!it.takesText && value !== undefined) isBad("INVALID_OPTION_VALUE", "Option '" + both + "' does not take an argument");
    if (isInline || value === undefined || value.length < 2 || !value.startsWith("-")) return;
    const ways = rawName.startsWith("--") ? "'" + rawName + "=-XYZ'" : "'--" + name + "=-XYZ' or '" + rawName + "-XYZ'";
    const text = "Option '" + rawName + "' argument is ambiguous.\nDid you forget to specify the option argument for '" + rawName + "'?\n";
    isBad("INVALID_OPTION_VALUE", text + "To specify an option argument starting with a dash use " + ways + ".");
  }

  private option(given: string, rawName: string, index: int, value: string | undefined, isInline: boolean, isGrouped: boolean = false): void {
    const isDenied = this.takesNegative && given.startsWith("no-") && value === undefined && this.named(given) === undefined, name = isDenied ? given.slice(3) : given, it = this.named(name);
    if (this.isStrict) this.mustFit(isDenied && it?.takesText === true ? undefined : it, name, isGrouped ? rawName.slice(1) : rawName, value, isInline);
    if ($mentions("tokens")) this.tokens.push({ kind: "option", name, rawName, index, value, inlineValue: value === undefined ? undefined : isInline });
    if (name === "__proto__") return;
    if (it?.isMultiple !== true) return this.values.$set(name, value ?? !isDenied);
    if (!this.lists.has(name)) this.lists.set(name, []), this.values.$set(name, this.lists.get(name)!);
    this.lists.get(name)!.push(value ?? !isDenied);
  }

  /** How many of the arguments it has taken */
  private step(args: string[], i: int): int {
    const arg = args[i], isLong = arg.startsWith("--"), cut = isLong ? arg.indexOf("=", 3) : -1;
    if (arg.length < 2 || !arg.startsWith("-")) return this.positional(arg, i), 1;
    if (cut >= 0) return this.option(arg.slice(2, cut), arg.slice(0, cut), i, arg.slice(cut + 1), true), 1;
    for (let at = isLong ? arg.length - 1 : 1; at < arg.length; at++) {
      const name = isLong ? arg.slice(2) : this.longFor(arg[at]), rawName = isLong ? arg : "-" + arg[at], takesText = this.named(name)?.takesText === true;
      if (takesText && at + 1 < arg.length) return this.option(name, rawName, i, arg.slice(at + 1), true), 1;
      if (takesText && i + 1 < args.length) return this.option(name, rawName, i, args[i + 1], false, !isLong && at > 1), 2;
      this.option(name, rawName, i, undefined, false, !isLong && arg.length > 2);
    }
    return 1;
  }

  run(args: string[]): void {
    let i = 0;
    while (i < args.length && args[i] !== "--") i += this.step(args, i);
    if (i < args.length && $mentions("tokens")) this.tokens.push({ kind: "option-terminator", index: i });
    while (++i < args.length) this.positional(args[i], i);
    for (const it of this.options) if (it.otherwise !== undefined && this.values.$own(it.name) === undefined) this.values.$set(it.name, it.otherwise);
  }
}

function asRecord(values: $Shared<$Record<unknown>>, positionals: Gc<unknown[]>, tokens: Gc<unknown[]> | null): $Shared<$Record<unknown>> {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>();
  made.$set("values", values);
  made.$set("positionals", positionals);
  if (tokens !== null) made.$set("tokens", tokens);
  return made;
}

export function parseArgs(config?) {
  const options: Option[] = [], isStrict = member(config, "strict") !== false;
  $eachProperty(member(config, "options"), (name, it) => {
    const type = member(it, "type"), short = member(it, "short"), otherwise = member(it, "default");
    if (type !== "string" && type !== "boolean") throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "options." + name + ".type must be one of: boolean|string");
    if (short !== undefined && short.length !== 1) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "options." + name + ".short must be a single character");
    if (member(it, "multiple") !== true && otherwise !== undefined && typeof otherwise !== type) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", 'The "options.' + name + '.default" property must be of type ' + type + ", got " + typeof otherwise);
    options.push(new Option(name, type === "string", short, member(it, "multiple") === true, otherwise));
  });
  const parser = new Parser(options, isStrict, (member(config, "allowPositionals") ?? !isStrict) === true, member(config, "allowNegative") === true), args = member(config, "args");
  parser.run(args !== undefined ? [...args] : $mentions("%argv") ? $argumentsNow().slice(2) : process.argv.slice(2));
  const { values, positionals, tokens } = parser;
  if ($isUntyped()) return $vague(asRecord(values, [...positionals], member(config, "tokens") === true ? tokens : null));
  if (config === undefined || !("tokens" in config)) return { values, positionals };
  return { values, positionals, tokens: config.tokens === true ? tokens : undefined };
}
