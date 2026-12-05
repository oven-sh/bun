// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/options.js
const getOptionValue: (name: string) => any = $bindgen("node_options_binding.bind.ts", "getOptionValue");
const startedAsNode: () => boolean = $bindgen("node_options_binding.bind.ts", "startedAsNode");
const presetWords = $bindgen("node_options_binding.bind.ts", "presetWords");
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

/** `process.execArgv`, after what `NODE_OPTIONS` and the config file hold. */
function getOptionWords(): string[] {
  const words = presetWords();
  const execArgv = process.execArgv;
  if (words.length === 0) return execArgv;
  for (let i = 0; i < execArgv.length; i++) $arrayPush(words, execArgv[i]);
  return words;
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
  envSettings,
  types,
  getCLIOptionsInfo,
  getOptionValue,
  getOptionWords,
  getOptionsAsFlagsFromBinding,
  startedAsNode,
};
