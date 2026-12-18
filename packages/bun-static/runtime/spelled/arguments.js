// util.parseArgs. The engine gets whatever is an error.
// Spelled: \bparseArgs\b

/** An open program may have replaced the list. */
const currentArguments = () => (__open ? $any(process) : process).argv;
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
function tokensOf(args, options) {
  const names = namesOf(options, false);
  const takesValue = name => own(options, name)?.type === "string";
  const tokens = [];
  for (let index = 0, hasEnded = false; index < args.length; index++) {
    const arg = textOnly(args[index]);
    const add = (name, rawName, inline) => {
      const [at, value] = [
        index,
        inline ?? (takesValue(name) && index + 1 < args.length ? textOnly(args[++index]) : undefined),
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
      add(arg.slice(2, end), arg.slice(0, end), end < arg.length ? arg.slice(end + 1) : undefined);
    } else
      for (let at = 1; at < arg.length; at++) {
        const short = arg.charAt(at);
        const name = textOnly(names.find(name => own(options[name], "short") === short) ?? short);
        if (short === "-" || short > "~") return;
        add(name, `-${short}`, takesValue(name) && at + 1 < arg.length ? arg.slice(at + 1) : undefined);
        if (takesValue(name)) break;
      }
  }
  return tokens;
}
function parse(config) {
  const [args, options, strict] = [
    own(config, "args") ?? currentArguments().slice(2),
    own(config, "options") ?? {},
    own(config, "strict") ?? true,
  ];
  const [allowsPositionals, listsTokens] = [own(config, "allowPositionals") ?? !strict, own(config, "tokens") ?? false];
  if (
    ![strict, allowsPositionals, listsTokens].every(x => typeof x === "boolean") ||
    (own(config, "allowNegative") ?? false) !== false
  )
    return;
  if (!$is(args, "array") || [...args].some(arg => typeof arg !== "string")) return;
  if (!isRecord(options) || !namesOf(options, false).every(name => name !== "__proto__" && isValid(own(options, name))))
    return;
  const [tokens, values, positionals] = [tokensOf(args, options), Object.create(null), []];
  if (!tokens) return;
  for (const { kind, name, value, inlineValue } of tokens) {
    if (kind === "positional" && !allowsPositionals) return;
    if (kind === "positional") $push(positionals, textOnly(value));
    if (name === undefined) continue;
    const option = own(options, name);
    const isAmbiguous = !inlineValue && value?.length > 1 && value[0] === "-";
    if (name === "__proto__" || (strict && (option?.type !== typeof (value ?? true) || isAmbiguous))) return;
    option && own(option, "multiple") ? (values[name] ??= []).push(value ?? true) : (values[name] = value ?? true);
  }
  for (const name of namesOf(options, false))
    if (own(options[name], "default") !== undefined) values[name] ??= options[name].default;
  return listsTokens ? { values, positionals, tokens } : { values, positionals };
}
HOST["node:util.parseArgs"] = function parseArgs(config = {}) {
  if (($runtimeOnly(), !isRecord(config))) return hostOnly(fallBack(parseArgs, undefined, config));
  return (
    parse(config) ??
    hostOnly(fallBack(parseArgs, undefined, { ...config, args: own(config, "args") ?? currentArguments().slice(2) }))
  );
};
