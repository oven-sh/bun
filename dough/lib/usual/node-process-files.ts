import { $CodedTypeError } from "./coded.ts";
import { $inspected } from "./inspecting.ts";
import { readFileSync } from "./node-fs.ts";
import { constants } from "./node-os-constants.ts";
import { parseEnv } from "./node-util-env.ts";

export function loadEnvFile(path: string = ".env"): void {
  for (const [name, value] of Object.entries(parseEnv(readFileSync(path, "utf8")))) process.env[name] ??= value;
}

export function convertProcessSignalToExitCode(signal: string): number {
  const number = constants.signals.$own(signal);
  if (number === undefined) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'signalCode' must be one of: " + Object.keys(constants.signals).map(it => "'" + it + "'").join(", ") + ". Received " + $inspected(signal));
  return 128 + number;
}
