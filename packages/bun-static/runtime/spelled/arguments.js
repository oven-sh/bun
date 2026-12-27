// util.parseArgs. The engine gets a configuration that is wrong.
// Spelled: \bparseArgs\b

/** An open program may have replaced the list. */
const currentArguments = () => (__open ? $any(process) : process).argv;
const isEvalOption = word => word === "-e" || word === "--eval" || word === "-p" || word === "--print";
/** No executable starts with such an option, but the program may say so. */
const lacksScript = () =>
  __mentions.changesOptions && (__open ? $any(process) : process).execArgv?.some?.(isEvalOption);
const defaultArguments = () => currentArguments().slice(lacksScript() ? 1 : 2);
const isRecord = x => typeof x === "object" && !!x && !$is(x, "indexed") && !$is(x, "remote");
const own = (o, key) => (hasOwn(o, key) ? o[key] : undefined);
function isValid(option) {
  if (!isRecord(option)) return false;
  const [type, short, multiple, preset] = [
    own(option, "type"),
    own(option, "short"),
    own(option, "multiple"),
    own(option, "default"),
  ];
  return (
    (type === "string" || type === "boolean") &&
    (!hasOwn(option, "short") || textOnly(short).length === 1) &&
    (!hasOwn(option, "multiple") || typeof multiple === "boolean") &&
    (preset === undefined ||
      (multiple ? $is(preset, "array") && preset.every(x => typeof x === type) : typeof preset === type))
  );
}
function tokensOf(args, options, allowsNegative) {
  const names = namesOf(options, false);
  const takesValue = name => own(options, name)?.type === "string";
  const tokens = [];
  for (let index = 0, hasEnded = false; index < args.length; index++) {
    const arg = textOnly(args[index]);
    const add = (name, rawName, inline, isNegated) => {
      const [at, value] = [
        index,
        inline ?? (!isNegated && takesValue(name) && index + 1 < args.length ? textOnly(args[++index]) : undefined),
      ];
      $push(tokens, {
        kind: "option",
        name,
        rawName,
        index: at,
        value,
        inlineValue: value === undefined ? value : inline !== undefined,
      });
    };
    if (hasEnded || arg.length < 2 || arg[0] !== "-") $push(tokens, { kind: "positional", index, value: arg });
    else if (arg === "--") ((hasEnded = true), $push(tokens, { kind: "option-terminator", index }));
    else if (arg[1] === "-") {
      const end = arg.includes("=") ? arg.indexOf("=") : arg.length;
      if (end === 2) return;
      const isNegated = allowsNegative && end === arg.length && arg.startsWith("--no-");
      const inline = end < arg.length ? arg.slice(end + 1) : undefined;
      add(arg.slice(isNegated ? 5 : 2, end), arg.slice(0, end), inline, isNegated);
    } else
      for (let at = 1; at < arg.length; at++) {
        const short = arg.charAt(at);
        const name = textOnly(names.find(name => own(options[name], "short") === short) ?? short);
        if (short === "-" || short > "~") return;
        add(name, `-${short}`, takesValue(name) && at + 1 < arg.length ? arg.slice(at + 1) : undefined, false);
        if (takesValue(name)) break;
      }
  }
  return tokens;
}
function refuseUsage(code, message) {
  throw new CodedTypeError(message, `ERR_PARSE_ARGS_${code}`);
}
function checkUsage(option, name, rawName, arg, value, isInline, allowsPositionals) {
  const isLong = arg.startsWith("--");
  const shown = isLong || arg.length === 2 ? rawName : rawName.slice(1);
  if (!option || (option.type === "string" && rawName === `--no-${name}`)) {
    const hint = `. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "${shown}"`;
    refuseUsage("UNKNOWN_OPTION", `Unknown option '${shown}'${allowsPositionals && !option ? hint : ""}`);
  }
  const names = own(option, "short") ? `-${textOnly(own(option, "short"))}, --${name}` : `--${name}`;
  if (option.type === "string" && value === undefined)
    refuseUsage("INVALID_OPTION_VALUE", `Option '${names} <value>' argument missing`);
  if (option.type === "boolean" && value !== undefined)
    refuseUsage("INVALID_OPTION_VALUE", `Option '${names}' does not take an argument`);
  if (isInline || value === undefined || value.length < 2 || value[0] !== "-") return;
  const example = isLong ? `'${shown}=-XYZ'` : `'--${name}=-XYZ' or '${shown}-XYZ'`;
  refuseUsage(
    "INVALID_OPTION_VALUE",
    `Option '${shown}' argument is ambiguous.\nDid you forget to specify the option argument for '${shown}'?\nTo specify an option argument starting with a dash use ${example}.`,
  );
}
function parse(config) {
  const [args, options, strict] = [
    own(config, "args") ?? defaultArguments(),
    own(config, "options") ?? {},
    own(config, "strict") ?? true,
  ];
  const [allowsPositionals, listsTokens] = [own(config, "allowPositionals") ?? !strict, own(config, "tokens") ?? false];
  const allowsNegative = own(config, "allowNegative") ?? false;
  if (![strict, allowsPositionals, listsTokens, allowsNegative].every(x => typeof x === "boolean")) return;
  if (!$is(args, "array") || [...args].some(arg => typeof arg !== "string")) return;
  if (!isRecord(options) || !namesOf(options, false).every(name => name !== "__proto__" && isValid(own(options, name))))
    return;
  const [tokens, values, positionals] = [tokensOf(args, options, !!allowsNegative), Object.create(null), []];
  if (!tokens) return;
  for (const { kind, name, rawName, index, value, inlineValue } of tokens) {
    if (kind === "positional" && !allowsPositionals)
      refuseUsage(
        "UNEXPECTED_POSITIONAL",
        `Unexpected argument '${value}'. This command does not take positional arguments`,
      );
    if (kind === "positional") $push(positionals, textOnly(value));
    if (name === undefined) continue;
    if (name === "__proto__") return;
    const [option, isNegated] = [own(options, name), rawName === `--no-${name}`];
    if (strict)
      checkUsage(option, name, textOnly(rawName), textOnly(args[index]), value, !!inlineValue, !!allowsPositionals);
    const given = value ?? !isNegated;
    option && own(option, "multiple") ? (values[name] ??= []).push(given) : (values[name] = given);
  }
  for (const name of namesOf(options, false))
    if (own(options[name], "default") !== undefined) values[name] ??= options[name].default;
  return listsTokens ? { values, positionals, tokens } : { values, positionals };
}
HOST["node:util.parseArgs"] = function parseArgs(config = {}) {
  if (($runtimeOnly(), !isRecord(config))) return hostOnly(fallBack(parseArgs, undefined, config));
  return (
    parse(config) ??
    hostOnly(fallBack(parseArgs, undefined, { ...config, args: own(config, "args") ?? defaultArguments() }))
  );
};
