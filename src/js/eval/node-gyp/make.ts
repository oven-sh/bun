// The commands that the Makefile of
// https://github.com/nodejs/node-gyp/blob/v13.1.0/gyp/pylib/gyp/generator/make.py runs on Linux.

import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import {
  buildFileOf,
  dictsAt,
  encodePOSIXShellList,
  joinPath,
  listAt,
  normpath,
  relativePath,
  unique,
  type Loaded,
} from "./input.ts";
import { GypError, Unsupported, type Dict } from "./python.ts";

export const generatorVariables = {
  GENERATOR: "make",
  GENERATOR_FLAVOR: "",
  OS: "linux",
  EXECUTABLE_PREFIX: "",
  EXECUTABLE_SUFFIX: "",
  STATIC_LIB_PREFIX: "lib",
  SHARED_LIB_PREFIX: "lib",
  STATIC_LIB_SUFFIX: ".a",
  SHARED_LIB_SUFFIX: ".so",
  INTERMEDIATE_DIR: "$(obj).$(TOOLSET)/$(TARGET)/geni",
  SHARED_INTERMEDIATE_DIR: "$(obj)/gen",
  PRODUCT_DIR: "$(builddir)",
  PRODUCT_DIR_ABS: "build/$(BUILDTYPE)",
  PRODUCT_DIR_ABS_CSTR: "build/$(BUILDTYPE)",
  SHARED_LIB_DIR: "$(builddir)/lib.$(TOOLSET)",
  LIB_DIR: "$(obj).$(TOOLSET)",
  CONFIGURATION_NAME: "$(BUILDTYPE)",
  RULE_INPUT_ROOT: "%(INPUT_ROOT)s",
  RULE_INPUT_DIRNAME: "%(INPUT_DIRNAME)s",
  RULE_INPUT_PATH: "$(abspath $<)",
  RULE_INPUT_EXT: "$(suffix $<)",
  RULE_INPUT_NAME: "$(notdir $<)",
};

/** `configure` writes these into the Makefile, so `build` does not need them in its environment. */
export function toolchainFromEnvironment() {
  const { CC, CXX, AR, LINK, LINK_target } = process.env;
  return {
    "CC.target": CC ?? "$(CC)",
    "CXX.target": CXX ?? "$(CXX)",
    "AR.target": AR ?? "$(AR)",
    "LINK.target": LINK_target ?? LINK ?? "$(LINK)",
  };
}

/** What a name means when it is not in the environment. */
const defaults: Record<string, string> = {
  "CFLAGS.target": "$(CPPFLAGS) $(CFLAGS)",
  "CXXFLAGS.target": "$(CPPFLAGS) $(CXXFLAGS)",
  "LDFLAGS.target": "$(LDFLAGS)",
  LINK: "$(CXX.target)",
  // https://www.gnu.org/software/make/manual/html_node/Implicit-Variables.html
  AR: "ar",
  AS: "as",
  CC: "cc",
  CPP: "$(CC) -E",
  CXX: "g++",
  LD: "ld",
  MAKE: "make",
  RM: "rm -f",
};

/** What make or the Makefile gives a value that is not known here. */
const unknownNames =
  /\.|^(depsdir|depfile|builddir_name|all_deps|quiet|empty|space|OBJS|LIBS|LD_INPUTS|DEPFLAGS|ARFLAGS|FC|LEX|OBJC|YACC|MFLAGS|MAKE\w+|(DEFS|INCS|CFLAGS|LDFLAGS|GYP|cmd|quiet_cmd|action)_\w+)$/;

function expand(text: string, assigned: Record<string, string>, expanding: string[] = []): string {
  return text.replace(/\$(?:\((.*?)\)|\{(.*?)\}|([^]))/g, (all, parenthesized, braced, single) => {
    if (single === "$") return "$";
    const name: string = parenthesized ?? braced ?? single;
    if (!/^[\w.-]+$/.test(name) || expanding.includes(name)) throw new Unsupported(`${all} in ${text}`);
    const isAssigned = Object.hasOwn(assigned, name);
    if (!isAssigned && !Object.hasOwn(defaults, name) && unknownNames.test(name)) {
      throw new Unsupported(`${all} in ${text}`);
    }
    const value = isAssigned ? assigned[name] : (process.env[name] ?? defaults[name] ?? "");
    return expand(value, assigned, [...expanding, name]);
  });
}

/** Paths are relative to `build/`, where the command runs. As in make, two spellings of a path are two files. */
export type Edge = {
  label: string;
  command: string;
  outputs: string[];
  inputs: string[];
  /** Have to exist first, but do not make the outputs stale. */
  orderOnly: string[];
  /** The command lists the headers it read in this file. */
  depfile?: string;
  responseFile?: { path: string; contents: string };
};
export type Graph = { edges: Edge[]; goals: Map<string, string[]> };

const compilers: Record<string, "CC" | "CXX"> = { c: "CC", cc: "CXX", cpp: "CXX", cxx: "CXX", s: "CC", S: "CC" };
const compilerOf = (source: string) => compilers[/\.(\w+)$/.exec(source)?.[1] ?? ""];
const quoteIfNecessary = (text: string) => (text.includes('"') ? `"${text.replaceAll('"', '\\"')}"` : text);
const sourceify = (path: string) => (path.includes("$(") || isAbsolute(path) ? path : "$(srcdir)/" + path);

function outputBasename(target: Dict) {
  const name = target.target_name as string;
  const library = (extension: string) => ["lib", name.replace(/^lib/, ""), extension];
  const [prefix, stem, extension] =
    {
      static_library: library(".a"),
      shared_library: library(".so"),
      loadable_module: library(".so"),
      executable: ["", name, ""],
      none: ["", name + ".stamp", ""],
    }[target.type as string] ?? [];
  if (stem === undefined) throw new GypError(`Target ${name} has an invalid target type '${target.type}'`);
  const { product_prefix = prefix, product_name = stem, product_extension } = target;
  return `${product_prefix}${product_name}${product_extension ? "." + product_extension : extension}`;
}

export function generate(targets: Loaded["targets"], buildType: string, toolchain: Record<string, string>): Graph {
  const edges: Edge[] = [];
  const goals = new Map<string, string[]>();
  const installPaths = new Map<string, string>();
  const libraries = new Map<string, string>();
  const makefiles = new Map<string, string>();

  for (const [qualifiedName, target] of Object.entries(targets)) {
    const name = target.target_name as string;
    const type = target.type as string;
    if (dictsAt(target, "rules").length > 0) throw new Unsupported(`the rules of target ${name}`);
    const configuration = ((target.configurations as Dict)[buildType] ?? {}) as Dict;
    const basePath = relativePath(dirname(buildFileOf(qualifiedName)), ".");

    const variables = {
      ...toolchain,
      BUILDTYPE: buildType,
      TARGET: name,
      TOOLSET: "target",
      SHELL: "/bin/sh",
      CURDIR: realpathSync("build"),
      srcdir: relativePath(".", "build"),
      builddir: "./$(BUILDTYPE)",
      obj: "$(builddir)/obj",
      abs_srcdir: resolve("."),
      abs_builddir: "$(CURDIR)/$(BUILDTYPE)",
      abs_obj: "$(abs_builddir)/obj",
    };
    function make(text: string, overrides?: Record<string, string>) {
      if (/(?<!\\)#/.test(text)) throw new Unsupported(`the # in ${text}`);
      return expand(text.replaceAll("\\#", "#"), { ...variables, ...overrides });
    }
    const file = (path: string) => make(path).replace(/^(\.\/+)+(?=.)/, "");
    const flags = (list: string[]) => make(list.map(quoteIfNecessary).join(" "));
    const absolutify = (path: string) =>
      path.includes("$(") ? path.replace(/\/+$/, "") : normpath(joinPath(basePath, path));
    const copy = (from: string, to: string, orderOnly: string[]) =>
      edges.push({
        label: `COPY ${to}`,
        command: `ln -f "${from}" "${to}" 2>/dev/null || (rm -rf "${to}" && cp -af "${from}" "${to}")`,
        outputs: [to],
        inputs: [from],
        orderOnly,
      });

    const dependencies = listAt(target, "dependencies");
    const linkedLibraries = dependencies.flatMap(it => libraries.get(it) ?? []);
    const deps = unique([...dependencies.map(it => installPaths.get(it)!), ...linkedLibraries]);
    const sources = [...listAt(target, "sources")];
    const extraOutputs: string[] = [];

    for (const action of dictsAt(target, "actions")) {
      const rawOutputs = listAt(action, "outputs");
      if (rawOutputs.length === 0) throw new GypError(`Action ${action.action_name} of target ${name} has no outputs`);
      if (Number(action.process_outputs_as_sources ?? 0)) sources.push(...rawOutputs);
      const directories = unique(
        rawOutputs.filter(it => it.includes("/")).map(it => it.replace(/\/+[^/]*$/, "") || "/"),
      );
      // A relative output is not prefixed with $(srcdir), so it never exists and the action always runs.
      const outputs = rawOutputs.map(it => file(absolutify(it)));
      const actionName = `${qualifiedName}#target_${action.action_name}`.replace(/\W/g, "_");
      edges.push({
        label: make(`ACTION ${action.message ?? actionName} `) + outputs[0],
        command: make(
          "LD_LIBRARY_PATH=$(builddir)/lib.host:$(builddir)/lib.target:$$LD_LIBRARY_PATH; export LD_LIBRARY_PATH; " +
            `cd ${sourceify(basePath || ".")}; ` +
            (directories.length > 0 ? `mkdir -p ${directories.join(" ")}; ` : "") +
            encodePOSIXShellList(listAt(action, "action")),
          { obj: "$(abs_obj)", builddir: "$(abs_builddir)" },
        ),
        outputs,
        inputs: listAt(action, "inputs").map(it => file(sourceify(absolutify(it)))),
        orderOnly: deps,
      });
      extraOutputs.push(...outputs);
    }

    for (const { files, destination } of dictsAt(target, "copies")) {
      for (const path of files as string[]) {
        const from = sourceify(absolutify(path));
        const to = file(sourceify(absolutify(joinPath(destination as string, basename(from)))));
        copy(file(from), to, deps);
        extraOutputs.push(to);
      }
    }

    const commonFlags = [
      listAt(configuration, "defines")
        .map(define => `'-D${define.replaceAll("'", `'\\''`)}'`)
        .join(" "),
      flags(listAt(configuration, "include_dirs").map(it => "-I" + sourceify(absolutify(it)))),
      flags(listAt(configuration, "cflags")),
    ].join(" ");
    const languageFlags = {
      CC: [flags(listAt(configuration, "cflags_c")), make("$(CFLAGS.target)")],
      CXX: [flags(listAt(configuration, "cflags_cc")), make("$(CXXFLAGS.target)")],
    };
    const objects = sources.filter(compilerOf).map(source => {
      const compiler = compilerOf(source);
      let object = absolutify(source.replace(/\.\w+$/, ".o")).replaceAll("$(obj)/", "$(obj).target/$(TARGET)/");
      object = file(object.includes("$(obj)") ? object : "$(obj).target/$(TARGET)/" + object);
      const input = file(sourceify(absolutify(source)));
      const depfile = object + ".d";
      const [own, fromEnvironment] = languageFlags[compiler];
      edges.push({
        label: `${compiler}(target) ${object}`,
        command: `${make(`$(${compiler}.target)`)} -o ${object} ${input} ${commonFlags} ${own} -MMD -MF ${depfile} ${fromEnvironment} -c`,
        outputs: [object],
        inputs: [input],
        orderOnly: [...deps, ...extraOutputs],
        depfile,
      });
      return object;
    });

    const directory = type === "executable" ? "$(builddir)" : joinPath("$(obj).target", basePath);
    const output = file(
      joinPath(((target.product_dir ?? directory) as string).replace(/\/$/, ""), outputBasename(target)),
    );
    const inputs = unique([...objects, ...sources.filter(it => it.endsWith(".o")).map(file), ...linkedLibraries]);
    const final = { outputs: [output], inputs, orderOnly: extraOutputs };

    if (type === "none") {
      edges.push({ ...final, label: `TOUCH ${output}`, command: `touch ${output}`, inputs: deps });
    } else if (type === "static_library") {
      const path = output + ".ar-file-list";
      edges.push({
        ...final,
        label: `AR(target) ${output}`,
        command: `rm -f ${output} && ${make("$(AR.target)")} crs ${output} @${path}`,
        responseFile: { path, contents: inputs.map(it => (it.endsWith(".o") ? it + "\n" : "")).join("") },
      });
    } else {
      const needsRpath = deps.some(it => it.endsWith(".so") || it.includes(".so."));
      const ldflags =
        flags([
          ...listAt(configuration, "ldflags"),
          ...(needsRpath ? ["-Wl,-rpath=\\$$ORIGIN/", "-Wl,-rpath-link=\\$(builddir)/"] : []),
          ...listAt(configuration, "library_dirs").map(it => "-L" + sourceify(absolutify(it))),
        ]) + make(" $(LDFLAGS.target)");
      const link = `${make("$(LINK.target)")} -o ${output}`;
      const shared = `${link} -shared ${ldflags} -Wl,-soname=${basename(output)}`;
      const linked = inputs.join(" ");
      const libs = flags(unique(listAt(target, "libraries")));
      const [label, command] = {
        executable: ["LINK", `${link} ${ldflags} -Wl,--start-group ${linked} ${libs} -Wl,--end-group`],
        shared_library: ["SOLINK", `${shared} -Wl,--whole-archive ${linked} -Wl,--no-whole-archive ${libs}`],
        loadable_module: ["SOLINK_MODULE", `${shared} -Wl,--start-group ${linked} -Wl,--end-group ${libs}`],
      }[type]!;
      edges.push({ ...final, label: `${label}(target) ${output}`, command });
    }

    // `--thin` sets `standalone_static_library` to "0", which is true in Python, so no static library is left out.
    const installPath = type === "none" ? output : file("$(builddir)/" + basename(output));
    if (installPath !== output) copy(output, installPath, []);
    installPaths.set(qualifiedName, installPath);
    if (type === "static_library" || type === "shared_library") libraries.set(qualifiedName, output);
    for (const alias of unique([name, basename(output)])) goals.set(alias, [...(goals.get(alias) ?? []), installPath]);
    makefiles.set(qualifiedName, joinPath(basePath, name + ".target.mk"));
  }

  // A .gyp file that is named in two ways has its targets twice. Otherwise, make mixes the two rules.
  const commands = new Map<string, string>();
  for (const { outputs, command } of edges) {
    for (const output of outputs) {
      if ((commands.get(output) ?? command) !== command) throw new Unsupported(`more than one rule for ${output}`);
      commands.set(output, command);
    }
  }

  const needed = new Set(Object.keys(targets).filter(name => buildFileOf(name) === "binding.gyp"));
  for (const name of needed) {
    for (const key of ["dependencies", "dependencies_original"])
      listAt(targets[name], key).forEach(it => needed.add(it));
  }
  // The order in which the Makefile includes the targets. A build with one job follows it.
  const ordered = [...needed].sort((a, b) => (makefiles.get(a)! < makefiles.get(b)! ? -1 : 1));
  goals.set(
    "all",
    ordered.map(name => installPaths.get(name)!),
  );
  return { edges, goals };
}
