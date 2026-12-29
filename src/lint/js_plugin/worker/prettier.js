// ------------- the project's own Prettier -------------
//
// `bun fmt` hands a file that needs a plugin of Prettier to the `prettier` that the project has installed.
// Prettier reads the configuration file itself, so what it has for the plugin counts. The other side says which file that is.

const FORMAT_WITH_PRETTIER = 30;

// `error.message` of what `prettier.format` has thrown.
const MESSAGE_OF_PRETTIER = "7";
const NO_PARSER = "8";
// The `error.message` of an error that Prettier's command line stops at.
const INVALID = "9";
// The two checks of `--debug-check`.
const UNSTABLE = "A";
const CHANGED = "B";

// By the directory that it is looked for from: the package, or `null` if it is not installed.
const prettierPackages = new Map();

function prettierFrom(directory) {
  let found = prettierPackages.get(directory);
  if (found !== undefined) return found;
  const started = performance.now();
  const from = createRequire(nodePath.join(directory, "noop.js"));
  found = null;
  try {
    from.resolve("prettier/package.json");
    found = from("prettier");
  } catch {}
  loadingTime += performance.now() - started;
  prettierPackages.set(directory, found);
  return found;
}

// Prettier tries `./name` before the package. Bun finds `name.json` and `name/index.js` that way, Node.js doesn't.
function packageBeforeLookalike(plugin) {
  try {
    const path = nodePath.resolve(plugin);
    return Bun.resolveSync(path, cwd) === path ? plugin : Bun.resolveSync(plugin, cwd);
  } catch {
    return plugin;
  }
}

// `getOptionsForFile` of Prettier's command line, and `format`. The message: the length of what follows as JSON, that, the text.
// The JSON: `path`, or `null` for text that has no file name, `config`: the configuration file, or `null`, `usesConfig`: not `--no-config`, `editorconfig`, `flags`: the options
// that the command line sets, `overrides`: those that `[[fmt.overrides]]` sets, `precedence`: `--config-precedence`,
// `looksAtStdin`: the text is standard input, with `--check` or `--list-different`, `printsStdin`: without them,
// `debugCheck`: `--debug-check`.
async function formatWithPrettier() {
  const headLength = messageWords(1)[0];
  const how = JSON.parse(messageText(4, 4 + headLength));
  const { path, config, usesConfig, editorconfig, precedence, looksAtStdin, printsStdin } = how;
  const flags = { ...how.flags, ...how.overrides };
  // `Infinity` isn't JSON.
  for (const name of ["printWidth", "tabWidth", "cursorOffset", "rangeStart", "rangeEnd"]) {
    if (name in flags) flags[name] = Number(flags[name]);
  }
  const text = messageText(4 + headLength);
  const prettier = prettierFrom(cwd);
  if (prettier === null) return NOT_INSTALLED;
  // As Prettier's command line has them, which plugins see.
  const filepath = path === null ? undefined : nativePath(path, nodePath);
  // Without a file, Prettier looks for one, and runs what the other side has refused. Its own `package.json` sets nothing.
  const configFile =
    config === null
      ? createRequire(nodePath.join(cwd, "noop.js")).resolve("prettier/package.json")
      : nativePath(config, nodePath);
  const failForEveryFile = error => {
    if (looksAtStdin || printsStdin) throw error;
    return INVALID + messageOf(error);
  };
  let ofFiles = null;
  try {
    if (usesConfig) ofFiles = await prettier.resolveConfig(filepath, { config: configFile, editorconfig });
  } catch (error) {
    return failForEveryFile(error);
  }
  if (config === null && Object.keys(ofFiles ?? {}).length === 0) ofFiles = null;
  let options = { ...ofFiles, ...flags };
  if (precedence === "file-override") options = { ...flags, ...ofFiles };
  if (precedence === "prefer-file") options = ofFiles ?? flags;
  options = { ...options, filepath, plugins: options.plugins?.map(packageBeforeLookalike) };
  try {
    if (how.debugCheck && !looksAtStdin) {
      const formatted = await prettier.format(text, options);
      if (formatted !== (await prettier.format(formatted, options))) return UNSTABLE;
      const tree = async it => JSON.stringify((await prettier.__debug.parse(it, options, { massage: true })).ast);
      return (await tree(text)) === (await tree(formatted)) ? DONE + formatted : CHANGED;
    }
    if (printsStdin && options.cursorOffset >= 0) {
      const { formatted, cursorOffset } = await prettier.formatWithCursor(text, options);
      process.stderr.write(cursorOffset + "\n");
      return DONE + formatted;
    }
    return DONE + (await prettier.format(text, options));
  } catch (error) {
    if (!error?.loc && /^Invalid \S+ value\./.test(error?.message)) return INVALID + error.message;
    // As `listDifferent` of Prettier's command line shows it.
    if (looksAtStdin) return MESSAGE_OF_PRETTIER + error.message;
    // In Prettier 2, only the class has the name. In 2.3, `$1` follows.
    const name = String(error?.constructor?.name);
    if (name.startsWith("UndefinedParserError")) return NO_PARSER;
    if (name.startsWith("ConfigError")) return INVALID + error.message;
    try {
      // Without a text, Prettier only loads the plugins.
      if (!error?.loc) await prettier.format("", options);
    } catch {
      return failForEveryFile(error);
    }
    throw error;
  }
}

// An editor saves whatever `bun fmt` prints to stdout.
function printToStderr() {
  const write = (...all) => {
    const bytes = Buffer.concat(all.map(it => Buffer.from(it)));
    process.stderr.write(bytes);
    return bytes.length;
  };
  Object.assign(console, new console.Console(process.stderr), { write });
  Object.defineProperty(process, "stdout", { value: process.stderr });
}

// What `handle` does with the kinds of calls from `FORMAT_WITH_PRETTIER` on.
function handleForPrettier() {
  // As `handleError` of Prettier's command line shows it.
  return formatWithPrettier().catch(error => FAILED + messageOf(error, it => (it?.loc ? it : (it?.stack ?? it))));
}
