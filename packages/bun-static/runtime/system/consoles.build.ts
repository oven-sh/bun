import type { Area } from "../../src/system";

export const patches: Area["patches"] = {
  "builtins/ConsoleObject": [
    [/^[^]*(?=module\.exports\.createConsoleConstructor)/, ""],
    [/\$newCppFunction\(.*\)/, "Bun.stringWidth"],
    ["|| instance === console", '$& || $isEngineInstance(instance, "console.Console")'],
    ["$newArrayWithSize", "Array"],
    [/\$(isMap|isSet)\(/g, `require("node:util/types").$1(`],
  ],
};
