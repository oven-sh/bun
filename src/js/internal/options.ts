// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/options.js
const getOptionValue: (name: string) => any = $bindgen("node_options_binding.bind.ts", "getOptionValue");
const startedAsNode: () => boolean = $bindgen("node_options_binding.bind.ts", "startedAsNode");
const presetArgs = $bindgen("node_options_binding.bind.ts", "presetArgs");
const optionTable = $bindgen("node_options_binding.bind.ts", "optionTable");
const aliasTable = $bindgen("node_options_binding.bind.ts", "aliasTable");

const envSettings = { kAllowedInEnvvar: 0, kDisallowedInEnvvar: 1 };
const types = {
  kNoOp: 0,
  kV8Option: 1,
  kBoolean: 2,
  kInteger: 3,
  kUInteger: 4,
  kString: 5,
  kHostPort: 6,
  kStringList: 7,
};

/** `process.execArgv`, after what `NODE_OPTIONS` and the config file hold. Names have `-` where `_` was written. */
function getOptionArgs(): string[] {
  const args = presetArgs();
  const execArgv = process.execArgv;
  for (let i = 0; i < execArgv.length; i++) {
    const arg = `${execArgv[i]}`;
    const nameLength = optionName(arg).length;
    $arrayPush(
      args,
      arg.startsWith("--") ? arg.slice(0, nameLength).replaceAll("_", "-") + arg.slice(nameLength) : arg,
    );
  }
  return args;
}

function optionName(arg: string): string {
  const equals = arg.indexOf("=");
  return equals === -1 ? arg : arg.slice(0, equals);
}

/** `getOptionArgs()` without what follows a `=`, which Node ignores for a boolean. */
function getOptionNames(): string[] {
  const args = getOptionArgs();
  for (let i = 0; i < args.length; i++) args[i] = optionName(args[i]);
  return args;
}

/** `--preload` is for the main thread. Its modules are among those of `--require`. */
function withoutMainThreadPreloads(preloads: string[]): string[] {
  const { execArgv } = process;
  return preloads.filter(
    preload => !execArgv.includes(`--preload=${preload}`) && execArgv[execArgv.indexOf(preload) - 1] !== "--preload",
  );
}

/** Where code without a file imports from. Under setuid, the working directory is the caller's. */
function importBaseDirectory(): string {
  return $bindgen("node_options_binding.bind.ts", "trustsWorkingDirectory")() ? process.cwd() : "/";
}

function getCLIOptionsInfo() {
  const options = new Map<string, { envVarSettings: number; type: number; defaultIsTrue: boolean }>();
  for (const { name, kind, isAllowedInEnvironment, defaultIsTrue } of optionTable()) {
    options.$set(name, {
      __proto__: null,
      envVarSettings: isAllowedInEnvironment ? envSettings.kAllowedInEnvvar : envSettings.kDisallowedInEnvvar,
      type: kind,
      defaultIsTrue,
    } as any);
  }
  const aliases = new Map<string, string[]>();
  for (const { from, to } of aliasTable()) aliases.$set(from, to.split("\n"));
  return { __proto__: null, options, aliases };
}

function getOptionsAsFlags(): string[] {
  const flags: string[] = [];
  for (const { name, kind, defaultIsTrue } of optionTable()) {
    if (name[0] === "[" || (name.startsWith("--bench") && !getOptionValue("--experimental-bench"))) continue;
    const value = getOptionValue(name);
    switch (kind) {
      case types.kBoolean:
        if (value !== defaultIsTrue) $arrayPush(flags, value ? name : `--no-${name.slice(2)}`);
        break;
      case types.kInteger:
      case types.kUInteger:
        $arrayPush(flags, `${name}=${value}`);
        break;
      case types.kString:
        // Passing this one is an opt-in, even with its default value: see #publishesUid in internal/debugger.
        if (
          name === "--inspect-publish-uid" &&
          value === "stderr,http" &&
          !getOptionArgs().some(arg => arg.startsWith(name))
        )
          break;
        if (value) $arrayPush(flags, `${name}=${value}`);
        break;
      case types.kStringList:
        for (let i = 0; i < value.length; i++) $arrayPush(flags, `${name}=${value[i]}`);
        break;
      case types.kHostPort:
        $arrayPush(flags, value.port ? `${name}=${value.host}:${value.port}` : `${name}=${value.host}`);
        break;
    }
  }
  return flags;
}

let optionsFlags: string[] | undefined;
function getOptionsAsFlagsFromBinding() {
  return (optionsFlags ??= getOptionsAsFlags());
}

export default {
  types,
  importBaseDirectory,
  getCLIOptionsInfo,
  getOptionNames,
  getOptionValue,
  getOptionArgs,
  optionName,
  getOptionsAsFlagsFromBinding,
  startedAsNode,
  withoutMainThreadPreloads,
};
