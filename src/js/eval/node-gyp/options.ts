// https://github.com/nodejs/node-gyp/blob/v13.1.0/lib/node-gyp.js, which parses with
// https://github.com/npm/nopt/blob/v10.0.1/lib/nopt-lib.js

type Option = string | boolean;
export type Options = { [name: string]: Option | Option[] | undefined } & {
  [name in (typeof stringOptions)[number]]?: string;
};
export type Command = { name: string; args: string[] };

const booleanOptions = ["help", "debug", "ensure", "force-process-config"];
const stringOptions = [
  "arch",
  "cafile",
  "directory",
  "make",
  "msvs-version",
  "solution",
  "proxy",
  "noproxy",
  "devdir",
  "nodedir",
  "loglevel",
  "python",
  "dist-url",
  "tarball",
  "jobs",
  "thin",
] as const;
/** The other options become variables of config.gypi. */
export const knownOptions: string[] = [...booleanOptions, ...stringOptions];

const shorthands: Record<string, string> = {
  release: "--no-debug",
  C: "--directory",
  debug: "--debug",
  j: "--jobs",
  msvs_version: "--msvs-version",
  silly: "--loglevel=silly",
  verbose: "--loglevel=verbose",
  silent: "--loglevel=silent",
};
const commandNames = ["build", "clean", "configure", "rebuild", "install", "list", "remove", "ls", "rm"];

function unabbreviate(prefix: string, names: string[]) {
  if (names.includes(prefix)) return prefix;
  const matches = names.filter(name => name.startsWith(prefix));
  return matches.length === 1 ? matches[0] : undefined;
}

function resolveShorthand(name: string) {
  const known = unabbreviate(name, knownOptions);
  if (known === name) return;
  if (Object.hasOwn(shorthands, name)) return shorthands[name];
  if (known !== undefined) return;
  const shorthand = unabbreviate(name, Object.keys(shorthands));
  if (shorthand !== undefined) return shorthands[shorthand];
}

function parseFlags(args: string[]) {
  const options: Options = Object.create(null);
  const positionals: string[] = [];
  for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    if (/^-{2,}$/.test(arg)) {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!/^-./.test(arg)) {
      positionals.push(arg);
      continue;
    }

    const equals = arg.indexOf("=");
    if (equals !== -1) args.splice(i, 1, (arg = arg.slice(0, equals)), args[i].slice(equals + 1));
    let name = arg.replace(/^-+/, "");
    const resolved = resolveShorthand(name);
    if (resolved !== undefined) {
      args[i--] = resolved;
      continue;
    }
    const negations = /^(no-)*/i.exec(name)![0].length;
    name = name.slice(negations);
    name = unabbreviate(name, knownOptions) ?? name;

    const isKnown = knownOptions.includes(name);
    const next = args[i + 1];
    let value: Option;
    if (negations > 0 || booleanOptions.includes(name) || (!isKnown && equals === -1)) {
      const isExplicit = next === "true" || next === "false";
      if (isExplicit) i++;
      value = (next !== "false") === (negations % 6 === 0);
    } else if (next === undefined || /^-{2,}$/.test(next) || (isKnown && /^-{1,2}[^-]+/.test(next))) {
      value = isKnown && !/^-{2,}$/.test(next) ? "" : "true";
    } else {
      value = args[++i].trim();
    }
    options[name] = !isKnown && name in options ? [options[name]!, value].flat() : value;
  }
  return { options, positionals };
}

export function parseArguments(args: string[]) {
  const { options, positionals } = parseFlags([...args]);

  // What precedes the first command belongs to none.
  const commands: Command[] = [];
  for (const arg of positionals) {
    if (commandNames.includes(arg)) commands.push({ name: arg, args: [] });
    else commands.at(-1)?.args.push(arg);
  }

  // The environment wins over the command line, except for `--loglevel`.
  const { loglevel } = options;
  for (const prefix of [/^npm_config_/i, /^npm_package_config_node_gyp_/i]) {
    for (const [key, value] of Object.entries(process.env)) {
      const name = key.replace(prefix, "");
      if (name !== key && name !== "") options[name.replaceAll("_", "-").toLowerCase()] = value;
    }
  }
  if (loglevel) options.loglevel = loglevel;
  return { options, commands };
}
