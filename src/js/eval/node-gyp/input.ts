// Turns binding.gyp and what it includes and depends on into targets. The functions have the names of the ones in
// https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/input.py

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import {
  evaluate,
  GypError,
  isDict,
  isTruthy,
  newDict,
  Unsupported,
  type Dict,
  type Value,
  type Variables,
} from "./python.ts";

export type Input = {
  variables: Variables;
  /** What `-I` names: merged into every .gyp file. */
  includes: string[];
};
export type Loaded = {
  /** By `file:name`, each after its dependencies. */
  targets: { [qualifiedName: string]: Dict };
  /** Every .gyp and .gypi file that was read. */
  files: string[];
};
/** `<` is expanded when a file is loaded, `>` after targets got their dependencies' settings, `^` last. */
type Phase = "<" | ">" | "^";

export const normpath = (path: string) => normalize(path).replace(/(?<=.)\/$/, "");
export const joinPath = (a: string, b: string) => (isAbsolute(b) || a === "" ? b : `${a}/${b}`);
export const buildFileOf = (qualifiedName: string) => qualifiedName.slice(0, qualifiedName.lastIndexOf(":"));
export const listAt = (dict: Dict, key: string) => (dict[key] ?? []) as string[];
export const dictsAt = (dict: Dict, key: string) => (dict[key] ?? []) as Dict[];
export const unique = <T>(items: T[]) => [...new Set(items)];

function realpath(path: string): string {
  return existsSync(path) ? realpathSync(path) : join(realpath(dirname(path)), basename(path));
}
export const relativePath = (path: string, relativeTo: string) =>
  relative(realpath(resolve(relativeTo)), realpath(resolve(path)));

export function encodePOSIXShellList(list: Value[]) {
  return list
    .map(item => {
      const quote = /[\t\n #$%&'()*;<=>?[{|}~]|^$/.test(String(item)) ? '"' : "";
      return quote + String(item).replace(/["\\`]/g, "\\$&") + quote;
    })
    .join(" ");
}

/** Python's `shlex.split`. */
export function splitShellWords(text: string) {
  const piece = /"((?:[^"\\]|\\[^])*)"|'([^']*)'|\\([^])|([^\s"'\\]+)/g;
  const word = new RegExp(`(?:${piece.source})+`, "g");
  if (text.replace(word, "").trim() !== "") throw new GypError(`No closing quotation in ${text}`);
  return (text.match(word) ?? []).map(it =>
    it.replace(piece, (_, double, single, escaped, plain) =>
      double !== undefined ? double.replace(/\\(["\\])/g, "$1") : (single ?? escaped ?? plain),
    ),
  );
}

function deepCopy<T extends Value>(value: T): T {
  if (Array.isArray(value)) return value.map(deepCopy) as T;
  if (!isDict(value)) return value;
  const copy = newDict();
  for (const key in value) copy[key] = deepCopy(value[key]);
  return copy as T;
}

const isScalar = (value: unknown): value is string | number => typeof value === "string" || typeof value === "number";
const kindOf = (value: unknown) => (isScalar(value) ? "scalar" : Array.isArray(value) ? "list" : typeof value);

const pathSections = ["destination", "files", "include_dirs", "inputs", "libraries", "outputs", "sources"];
function isPathSection(section: string) {
  section = section.replace(/[=+?!]+$/, "");
  return pathSections.includes(section) || /_(file|path|dir)s?$/.test(section);
}

function makePathRelative(toFile: string, fromFile: string, item: string | number) {
  if (toFile === fromFile || /^["']?[-/$<>^]/.test(String(item))) return item;
  const path = normpath(joinPath(relativePath(dirname(fromFile), dirname(toFile)), String(item))).replaceAll("\\", "/");
  return String(item).endsWith("/") ? path + "/" : path;
}

function mergeLists(to: Value[], from: Value[], toFile: string, fromFile: string, isPaths = false, append = true) {
  let prependIndex = 0;
  const present = new Set(to);
  for (const item of from) {
    let merged: Value;
    if (isScalar(item)) merged = isPaths ? makePathRelative(toFile, fromFile, item) : item;
    else if (Array.isArray(item)) mergeLists((merged = []), item, toFile, fromFile);
    else if (isDict(item)) mergeDicts((merged = newDict()), item, toFile, fromFile);
    else throw new Unsupported(`the value ${item} in ${fromFile}`);

    // A flag can be repeated, as in `-framework A -framework B`.
    const isSingleton = isScalar(item) && !(typeof item === "string" && item.startsWith("-"));
    if (append) {
      if (!isSingleton || !present.has(merged)) to.push(merged);
    } else {
      while (isSingleton && to.includes(merged)) to.splice(to.indexOf(merged), 1);
      to.splice(prependIndex++, 0, merged);
    }
    present.add(merged);
  }
}

function mergeDicts(to: Dict, from: Dict, toFile: string, fromFile: string) {
  for (const [key, value] of Object.entries(from)) {
    const policy = Array.isArray(value) ? /[=+?]?$/.exec(key)![0] : "";
    const base = key.slice(0, key.length - policy.length);
    if (policy === "?" && base in to) continue;
    if (policy === "=") delete to[base];
    if (base in to && kindOf(to[base]) !== kindOf(value)) {
      throw new GypError(`Attempt to merge values of incompatible types for key ${key} in ${fromFile}`);
    }

    if (isScalar(value)) {
      to[key] = isPathSection(key) ? makePathRelative(toFile, fromFile, value) : value;
    } else if (Array.isArray(value)) {
      mergeLists((to[base] ??= []) as Value[], value, toFile, fromFile, isPathSection(base), policy !== "+");
    } else if (isDict(value)) {
      mergeDicts((to[key] ??= newDict()) as Dict, value, toFile, fromFile);
    } else {
      throw new Unsupported(`the value ${value} of ${key} in ${fromFile}`);
    }
  }
}

function canonicalInt(text: string) {
  return /^(0|-?[1-9]\d*)$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : text;
}

/** The index after the bracket that closes the one at `start`. */
function endOfBracketGroup(text: string, start: number) {
  const open: number[] = [];
  for (let i = start; i < text.length; i++) {
    if ("{[(".includes(text[i])) open.push("{[(".indexOf(text[i]));
    else if ("}])".includes(text[i]) && open.pop() !== "}])".indexOf(text[i])) break;
    if (open.length === 0) return i + 1;
  }
  throw new Unsupported(`the brackets in ${text}`);
}

const commandResults = new Map<string, string>();
function runCommand(contents: string, isArray: boolean, buildFile: string) {
  const cwd = dirname(buildFile);
  const key = `${cwd}\0${contents}`;
  let result = commandResults.get(key);
  if (result === undefined) {
    const command = isArray
      ? "exec " + (evaluate(contents, newDict(), `in ${buildFile}`) as string[]).map(Bun.$.escape).join(" ")
      : contents;
    const { exitCode, stdout } = Bun.spawnSync(["/bin/sh", "-c", command], {
      cwd,
      env: process.env,
      stdio: ["inherit", "pipe", "inherit"],
    });
    // gyp takes the output of a command that a signal ended.
    if ((exitCode ?? 0) > 0) {
      throw new GypError(`Call to '${contents}' returned exit status ${exitCode} while in ${buildFile}`);
    }
    commandResults.set(key, (result = stdout.toString().trimEnd()));
  }
  return result;
}

const referenceIn = (phase: Phase) =>
  new RegExp("\\" + phase + String.raw`(!?@?|\|)([-a-zA-Z0-9_.]+)?\((\s*\[?).*?\)`, "g");
const references = { "<": referenceIn("<"), ">": referenceIn(">"), "^": referenceIn("^") };

function expandVariables(input: string | number, phase: Phase, variables: Variables, buildFile: string): Value {
  let output: string | Value[] = String(input);
  if (!output.includes(phase)) return canonicalInt(output);
  for (const match of [...output.matchAll(references[phase])].reverse()) {
    const [, type, commandString = "", isArray] = match;
    const text = output as string;
    const open = match.index + 1 + type.length + commandString.length;
    const end = endOfBracketGroup(text, open);
    if (type === "|" || (commandString && type.includes("!"))) throw new Unsupported(`${match[0]} in ${buildFile}`);
    const contents = String(expandVariables(text.slice(open + 1, end - 1), phase, variables, buildFile)).trim();

    let replacement: Value | boolean;
    if (type.includes("!")) replacement = runCommand(contents, isArray !== "", buildFile);
    else if (contents in variables) replacement = variables[contents];
    else if (/[!/]$/.test(contents)) replacement = [];
    else throw new GypError(`Undefined variable ${contents} in ${buildFile}`);

    if (Array.isArray(replacement)) {
      processList(replacement, phase, variables, buildFile);
    } else if (!isScalar(replacement)) {
      throw new GypError(`Variable ${contents} must expand to a string or list of strings in ${buildFile}`);
    }

    if (type.includes("@") && match.index === 0 && end === text.length) {
      output = Array.isArray(replacement) ? [...replacement] : splitShellWords(String(replacement));
    } else {
      const encoded = Array.isArray(replacement) ? encodePOSIXShellList(replacement) : replacement;
      output = text.slice(0, match.index) + encoded + text.slice(end);
    }
  }

  if (Array.isArray(output)) {
    return output.map(item => (isScalar(item) ? expandVariables(item, phase, variables, buildFile) : item));
  }
  return output === String(input) ? canonicalInt(output) : expandVariables(output, phase, variables, buildFile);
}

function expandToScalar(input: string | number, phase: Phase, variables: Variables, buildFile: string) {
  const expanded = expandVariables(input, phase, variables, buildFile);
  if (!isScalar(expanded)) throw new GypError(`${input} expands to a list where ${buildFile} needs a string`);
  return expanded;
}

function evalCondition(condition: Value[], phase: Phase, variables: Variables, buildFile: string) {
  for (let i = 0; i < condition.length; i += 2) {
    const [expression, then] = [condition[i], condition[i + 1]];
    if (isDict(expression) && i > 0) return expression;
    if (!isScalar(expression) || !isDict(then)) {
      throw new GypError(`The condition ${expression} in ${buildFile} must be followed by a dictionary`);
    }
    const expanded = String(expandToScalar(expression, phase, variables, buildFile));
    if (isTruthy(evaluate(expanded, variables, `while evaluating condition '${expanded}' in ${buildFile}`)))
      return then;
  }
}

function processDict(dict: Dict, phase: Phase, outer: Variables, buildFile: string, dictKey?: string) {
  function withAutomaticVariables() {
    const variables: Variables = Object.create(outer);
    for (const key in dict) if (!isDict(dict[key])) variables["_" + key] = dict[key];
    return variables;
  }
  function withDeclaredVariables(variables: Variables) {
    for (const [key, value] of Object.entries(dict.variables ?? {})) {
      if (isDict(value)) continue;
      const name = key.replace(/%$/, "");
      if (name === key) variables[name] = value;
      else if (!(name in variables)) variables[name] = dictKey === "variables" && name in dict ? dict[name] : value;
    }
    return variables;
  }

  let variables = withAutomaticVariables();
  const declared = dict.variables;
  if (isDict(declared)) processDict(declared, phase, Object.assign(variables, declared), buildFile, "variables");
  withDeclaredVariables(variables);
  for (const [key, value] of Object.entries(dict)) {
    if (typeof value === "string") dict[key] = expandToScalar(value, phase, variables, buildFile);
  }

  const conditionsKey = { "<": "conditions", ">": "target_conditions", "^": undefined }[phase];
  if (conditionsKey !== undefined && conditionsKey in dict) {
    variables = withDeclaredVariables(withAutomaticVariables());
    const conditions = dict[conditionsKey] as Value[][];
    delete dict[conditionsKey];
    for (const condition of conditions) {
      const chosen = evalCondition(condition, phase, variables, buildFile);
      if (chosen === undefined) continue;
      processDict(chosen, phase, variables, buildFile);
      mergeDicts(dict, chosen, buildFile, buildFile);
    }
  }

  variables = withDeclaredVariables(withAutomaticVariables());
  for (const [key, value] of Object.entries(dict)) {
    if (key === "variables") continue;
    if (isDict(value)) processDict(value, phase, variables, buildFile, key);
    else if (Array.isArray(value)) processList(value, phase, variables, buildFile);
  }
}

function processList(list: Value[], phase: Phase, variables: Variables, buildFile: string) {
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (isDict(item)) {
      processDict(item, phase, variables, buildFile);
    } else if (Array.isArray(item)) {
      processList(item, phase, variables, buildFile);
    } else if (typeof item === "string") {
      const expanded = [expandVariables(item, phase, variables, buildFile)].flat();
      list.splice(i, 1, ...expanded);
      i += expanded.length - 1;
    }
  }
}

function processListFilters(value: Value) {
  if (Array.isArray(value)) return value.forEach(processListFilters);
  if (!isDict(value)) return;
  const filters = Object.keys(value).filter(key => /[!/]$/.test(key));
  for (const key of unique(filters.map(filter => filter.slice(0, -1)))) {
    if (!(key in value)) continue;
    const list = value[key] as string[];
    const excluded = new Set(listAt(value, key + "!"));
    for (const [action, pattern] of (value[key + "/"] ?? []) as string[][]) {
      if (action !== "exclude" && action !== "include") throw new GypError(`Unrecognized action ${action} in ${key}/`);
      // With `u`, an escape that only Python knows throws instead of matching a letter.
      const regexp = new RegExp(pattern, "u");
      for (const item of list) if (regexp.test(item)) excluded[action === "exclude" ? "add" : "delete"](item);
    }
    value[key] = list.filter(item => !excluded.has(item));
    if (list.some(item => excluded.has(item))) value[key + "_excluded"] = list.filter(item => excluded.has(item));
  }
  for (const filter of filters) delete value[filter];
  Object.values(value).forEach(processListFilters);
}

/** Without a cross compiler there is only the `target` toolset. */
function processToolsets(dict: Dict) {
  for (const target of dictsAt(dict, "targets")) {
    if ("toolsets" in target || !("toolset" in target)) target.toolset = "target";
    delete target.toolsets;
  }
  for (const condition of (dict.conditions ?? []) as Value[][]) condition.filter(isDict).forEach(processToolsets);
}

const nonConfigurationKeys = [
  "actions",
  "configurations",
  "copies",
  "default_configuration",
  "dependencies",
  "dependencies_original",
  "libraries",
  "postbuilds",
  "product_dir",
  "product_extension",
  "product_name",
  "product_prefix",
  "rules",
  "run_as",
  "sources",
  "standalone_static_library",
  "suppress_wildcard",
  "target_name",
  "toolset",
  "toolsets",
  "type",
  "variables",
];

function setUpConfigurations(target: Dict, buildFile: string) {
  const configurations = (target.configurations ?? newDict()) as { [name: string]: Dict };
  const movedKeys = Object.keys(target).filter(key => !nonConfigurationKeys.includes(key.replace(/[=+?!/]$/, "")));
  function mergeWithInheritance(to: Dict, name: string, visited: string[]) {
    if (visited.includes(name)) return;
    for (const parent of listAt(configurations[name], "inherit_from")) {
      mergeWithInheritance(to, parent, [...visited, name]);
    }
    mergeDicts(to, configurations[name], buildFile, buildFile);
  }

  const merged = newDict();
  for (const name in configurations) {
    if (isTruthy(configurations[name].abstract)) continue;
    const configuration = (merged[name] = newDict());
    for (const key of movedKeys) configuration[key] = deepCopy(target[key]);
    mergeWithInheritance(configuration, name, []);
  }
  for (const key of movedKeys) delete target[key];
  target.configurations = merged;
}

function turnIntIntoStr(value: Dict | Value[]) {
  for (const [key, item] of Object.entries(value)) {
    if (isScalar(item)) (value as Dict)[key] = String(item);
    else turnIntIntoStr(item);
  }
}

const dependencySections = ["dependencies", "export_dependent_settings"];
const linkableTypes = ["executable", "shared_library", "loadable_module"];

/** `builtin` has the contents of the includes that are not on disk. */
export function load({ variables: initialVariables, includes }: Input, builtin: { [include: string]: Dict }): Loaded {
  const variables: Variables = Object.assign(newDict(), initialVariables);
  Object.defineProperty(variables, "node_gyp_dir", {
    get() {
      throw new Unsupported("the variable node_gyp_dir");
    },
  });
  const files = new Map<string, Dict>();
  const targetsOf = new Map<string, Dict[]>();

  function loadOneBuildFile(path: string, forcedIncludes: string[]) {
    let data = files.get(path) ?? builtin[path];
    if (data !== undefined) return data;
    if (!existsSync(path)) throw new GypError(`${path} not found (cwd: ${process.cwd()})`);
    data = evaluate(readFileSync(path, "utf8").replaceAll("\r\n", "\n"), newDict(), `in ${path}`) as Dict;
    if (!isDict(data)) throw new GypError(`${path} does not evaluate to a dictionary`);
    files.set(path, data);
    if (!isTruthy(data.skip_includes)) loadIncludes(data, path, forcedIncludes);
    return data;
  }

  function loadIncludes(value: Value, path: string, forcedIncludes: string[] = []) {
    if (Array.isArray(value)) return value.forEach(item => loadIncludes(item, path));
    if (!isDict(value)) return;
    const own = listAt(value, "includes").map(include => normpath(joinPath(dirname(path), include)));
    delete value.includes;
    for (const include of [...forcedIncludes, ...own]) mergeDicts(value, loadOneBuildFile(include, []), path, include);
    loadIncludes(Object.values(value), path);
  }

  function resolveTarget(buildFile: string, dependency: string) {
    const colon = dependency.lastIndexOf(":");
    if (colon > 0) {
      buildFile = normpath(joinPath(dirname(buildFile), dependency.slice(0, colon)));
      if (!isAbsolute(buildFile)) buildFile = relativePath(buildFile, ".");
    }
    return `${buildFile}:${dependency.slice(colon + 1).replace(/#[^#]*$/, "")}`;
  }

  function loadTargetBuildFile(path: string) {
    // The later phases see the value that the last call leaves here.
    variables.DEPTH = relativePath(".", dirname(path)) || ".";
    if (targetsOf.has(path)) return;
    const data = loadOneBuildFile(path, includes);
    data._DEPTH = ".";
    processToolsets(data);
    processDict(data, "<", variables, path);
    processToolsets(data);
    if ("make_global_settings" in data) throw new Unsupported(`make_global_settings in ${path}`);
    if (!("targets" in data)) throw new GypError(`Unable to find targets in build file ${path}`);

    const targets = dictsAt(data, "targets").map(target => {
      const merged = deepCopy((data.target_defaults ?? newDict()) as Dict);
      mergeDicts(merged, target, path, path);
      return merged;
    });
    targetsOf.set(path, targets);
    for (const target of targets) {
      for (const dependency of listAt(target, "dependencies")) {
        loadTargetBuildFile(buildFileOf(resolveTarget(path, dependency)));
      }
    }
  }
  loadTargetBuildFile("binding.gyp");

  const targets = new Map<string, Dict>();
  for (const [path, list] of targetsOf) {
    for (const target of list) {
      const name = `${path}:${target.target_name}`;
      if (target.toolset !== "target") throw new Unsupported(`the toolset of target ${target.target_name}`);
      if (targets.has(name)) throw new GypError(`Duplicate target definitions for ${name}`);
      targets.set(name, target);
    }
  }
  function targetNamed(name: string) {
    const target = targets.get(name);
    if (target === undefined) throw new GypError(`Dependency '${name}' not found`);
    return target;
  }

  for (const [name, target] of targets) {
    const sections = newDict();
    for (const section of dependencySections) {
      // gyp qualifies the items of `dependencies/` as if they were names, which fails.
      for (const key of [section, section + "!"]) {
        if (key in target) sections[key] = listAt(target, key).map(it => resolveTarget(buildFileOf(name), it));
        delete target[key];
      }
      if (!(section in sections)) continue;
      const declares = (dependency: string, variable: string) =>
        isTruthy((targetNamed(dependency).variables as Dict | undefined)?.[variable]);
      sections[section] = listAt(sections, section)
        .filter(it => it !== name || !declares(it, "prune_self_dependency"))
        .flatMap(it =>
          it.endsWith(":*")
            ? targetsOf
                .get(buildFileOf(it))!
                .filter(other => !Number(other.suppress_wildcard ?? 0))
                .map(other => `${buildFileOf(it)}:${other.target_name}`)
            : it,
        )
        .filter(it => target.type !== "none" || !declares(it, "link_dependency"));
    }
    processListFilters(sections);
    for (const key in sections) target[key] = unique(listAt(sections, key));
  }

  // The graph stays as it was written while `dependencies` is adjusted below.
  const graph = new Map([...targets].map(([name, target]) => [name, listAt(target, "dependencies")]));

  function deepDependencies(name: string, found = new Set<string>(), path = [name]) {
    for (const dependency of graph.get(name)!) {
      targetNamed(dependency);
      if (path.includes(dependency)) {
        throw new GypError(`Cycle in dependency graph: ${[...path, dependency].join(" -> ")}`);
      }
      if (found.has(dependency)) continue;
      deepDependencies(dependency, found, [...path, dependency]);
      found.add(dependency);
    }
    return found;
  }

  function directAndImportedDependencies(name: string) {
    const found = [...graph.get(name)!];
    for (let i = 0; i < found.length; i++) {
      const imported = listAt(targetNamed(found[i]), "export_dependent_settings");
      found.splice(i + 1, 0, ...imported.filter(it => !found.includes(it)));
    }
    return found;
  }

  function linkDependencies(name: string, withSharedLibraries: boolean, found = new Set<string>(), initial = true) {
    const { type, dependencies_traverse = 1 } = targetNamed(name);
    const isLinkable = linkableTypes.includes(type as string);
    if (initial && !isLinkable) return found;
    if (type === "none" && !isTruthy(dependencies_traverse)) return found.add(name);
    if (!initial && isLinkable && (type !== "shared_library" || !withSharedLibraries)) return found;
    if (found.has(name)) return found;
    found.add(name);
    if (initial || !isLinkable) {
      for (const dependency of graph.get(name)!) linkDependencies(dependency, withSharedLibraries, found, false);
    }
    return found;
  }

  const flatList = unique([...targets.keys()].flatMap(name => [...deepDependencies(name), name]));

  for (const [key, dependenciesOf] of [
    ["all_dependent_settings", deepDependencies],
    ["direct_dependent_settings", directAndImportedDependencies],
    [
      "link_settings",
      (name: string) =>
        linkDependencies(name, isTruthy(targetNamed(name).allow_sharedlib_linksettings_propagation ?? 1)),
    ],
  ] as const) {
    for (const name of flatList) {
      for (const dependency of dependenciesOf(name)) {
        const settings = targetNamed(dependency)[key];
        if (isDict(settings)) mergeDicts(targetNamed(name), settings, buildFileOf(name), buildFileOf(dependency));
      }
    }
    for (const target of targets.values()) delete target[key];
  }

  // A static library is not linked, so whatever links it links its static dependencies in its place.
  for (const [name, target] of targets) {
    if (target.type === "static_library") {
      target.dependencies_original = graph.get(name)!;
      target.dependencies = directAndImportedDependencies(name).filter(dependency => {
        const { type, hard_dependency } = targetNamed(dependency);
        return type === "static_library" ? isTruthy(hard_dependency) : graph.get(name)!.includes(dependency);
      });
    } else {
      target.dependencies = unique([...graph.get(name)!, ...linkDependencies(name, true)]).filter(it => it !== name);
    }
  }

  const result: Loaded["targets"] = {};
  for (const name of flatList) {
    const target = (result[name] = targetNamed(name));
    processDict(target, ">", variables, buildFileOf(name));
    setUpConfigurations(target, buildFileOf(name));
    processListFilters(target);
    processDict(target, "^", variables, buildFileOf(name));
    turnIntIntoStr(target);
  }
  return { targets: result, files: [...files.keys()] };
}
