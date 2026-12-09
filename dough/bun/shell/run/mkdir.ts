// From builtin/mkdir.rs and builtin/touch.rs
import { Descriptor, i64 } from "dough";
import { MAX_PATH_BYTES } from "../../path/directory.ts";
import type { Builtin } from "./builtin.ts";
import { nextTurn } from "./io.ts";
import { changeTimesAt, E, Failure, join, mkdirAt, O, openAt, resolve, S, statAt } from "./paths.ts";

const MKDIR_USAGE = "usage: mkdir [-pv] [-m mode] directory_name ...\n";
const TOUCH_USAGE =
  "usage: touch [-A [-][[hh]mm]SS] [-achm] [-r file] [-t [[CC]YY]MMDDhhmm[.SS]]\n       [-d YYYY-MM-DDThh:mm:SS[.frac][tz]] file ...\n";

function makeOne(at: Descriptor, path: string, made: string[]): int {
  const result = mkdirAt(at, path, 0o777);
  if (result === 0) made.push(path);
  return result;
}

/** The paths of those that were not there are added to `made`. */
export function makeWithParents(at: Descriptor, path: string, made: string[]): int {
  const first = makeOne(at, path, made);
  if (first === -E.ISDIR || first === -E.EXIST) {
    const about = statAt(at, path);
    return typeof about !== "number" && about.is(S.IFDIR) ? 0 : first;
  }
  if (first !== -E.NOENT || path === "") return first;
  let end = path.lastIndexOf("/");
  for (; end >= 1; end = path.lastIndexOf("/", end - 1)) {
    const result = makeOne(at, path.slice(0, end), made);
    if (result === 0 || result === -E.EXIST) break;
    if (result !== -E.NOENT) return result;
  }
  for (end = path.indexOf("/", Math.max(end + 1, 1)); end >= 0; end = path.indexOf("/", end + 1)) {
    const result = makeOne(at, path.slice(0, end), made);
    if (result !== 0 && result !== -E.EXIST) return result;
  }
  const last = makeOne(at, path, made);
  return last === -E.EXIST ? 0 : last;
}

export async function mkdir(command: Builtin): Promise<int> {
  let withParents = false;
  let isVerbose = false;
  for (const flag of command.flags.slice()) {
    if (flag === "-") return await command.illegal(flag);
    if (flag === "--mode") return await command.unsupported(flag);
    const letters = flag === "--parents" ? "-p" : flag === "--vebose" ? "-v" : flag;
    for (let i = 1; i < letters.length; i++) {
      if (letters[i] === "m") return await command.unsupported("-m ");
      if (letters[i] === "p") withParents = true;
      else if (letters[i] === "v") isVerbose = true;
      else return await command.illegal(flag.slice(i + 1));
    }
  }
  if (command.operands.length === 0) return await command.complain(MKDIR_USAGE);
  await nextTurn();
  for (const operand of command.operands.slice()) {
    const path = operand.startsWith("/") ? operand : join(command.env.cwd, operand);
    const made: string[] = [];
    const at = command.env.fd;
    const result = path.length >= MAX_PATH_BYTES ? -E.NAMETOOLONG : withParents ? makeWithParents(at, path, made) : makeOne(at, path, made);
    const output = isVerbose ? made.map(each => each + "\n").join("") : "";
    await command.report(result < 0 ? command.describe(new Failure(0 - result, path)) : "", output);
  }
  return command.hasFailed ? 1 : 0;
}

function touchOne(at: Descriptor, path: string): int {
  const now = Date.now();
  const seconds = i64(Math.floor(now / 1000));
  const rest = i64((now % 1000) * 1e6);
  const result = changeTimesAt(at, path, new BigInt64Array([seconds, rest, seconds, rest]));
  if (result !== -E.NOENT) return result;
  const made = openAt(at, path, O.CREAT | O.WRONLY, 0o664);
  if (typeof made === "number") return made;
  made[Symbol.dispose]();
  return 0;
}

export async function touch(command: Builtin): Promise<int> {
  if (command.flags.length > 0) {
    const flag = command.flags[0];
    if (flag.length < 2) return await command.illegal(flag);
    if (flag === "--no-create" || flag === "--date") return await command.unsupported(flag);
    if (flag === "--reference" || flag === "--time") return await command.unsupported("--reference=FILE");
    return "acdhmrt".includes(flag[1]) ? await command.unsupported(flag.slice(0, 2)) : await command.illegal(flag.slice(2));
  }
  if (command.operands.length === 0) return await command.complain(TOUCH_USAGE);
  await nextTurn();
  for (const operand of command.operands.slice()) {
    const path = resolve(command.env.cwd, operand);
    const result = touchOne(command.env.fd, path);
    await command.report(result < 0 ? command.describe(new Failure(0 - result, path)) : "", "");
  }
  return command.hasFailed ? 1 : 0;
}
