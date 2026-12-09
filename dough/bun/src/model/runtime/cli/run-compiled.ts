"use on demand";
import { Buf, concat, stripPrefix, zeros } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { standForProgram } from "../../../../rust/compiling.ts";
import { caught } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { saturatingMulU64 } from "../../../../rust/integers.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { systemVariable } from "../../../../rust/system.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { addressOfElement, i64, letters, u64 } from "dough";
import { PROGRAM_FILE_FLAG, ROOM_OF_LAUNCHER, decideWhetherToClearTerminal } from "../../../ahead.ts";
import { BUN_BE_BUN } from "../../../bun-core/env-var.ts";
import { quote } from "../../../bun-core/fmt.ts";
import { Destination, printTintedTo } from "../../../bun-core/output.ts";
import {
  argv as bunCoreUtilArgv,
  argvToVec,
  bunOptionsArgc,
  fdCwd,
  setArgv,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
} from "../../../bun-core/util.ts";
import { setNameOfProgramFile } from "../../../crash-handler/build-id.ts";
import type { EnvLoaderMap } from "../../../dotenv/env-loader.ts";
import { exit } from "../../core.ts";
import { flush } from "../../core/output.ts";
import { lookAtOthers } from "../../io/posix-event-loop.ts";
import { HANDED_ON } from "../../libc/unix.ts";
import { fromDescriptorAt } from "../../standalone-graph.ts";
import { sleep } from "../../std/thread/functions.ts";
import { GenericPath } from "../../../paths/path.ts";
import { FILE_IN_PLACE_OF_EXECUTABLE, FileInPlaceOfExecutable } from "../../../resolver/compiled-program.ts";
import type { WatchedFiles } from "../../../runtime/cli/run-compiled.ts";
import { StandaloneModuleGraph } from "../../../standalone-graph/compiled-program.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { O_CLOEXEC, RDONLY, getcwdAlloc, openat, pread } from "../../../sys/index.ts";

export function exitOrWaitForChange(watched: WatchedFiles | null): never {
  if (watched === null) exit(1);
  decideWhetherToClearTerminal();
  flush();
  for (;;) {
    lookAtOthers();
    sleep(saturatingMulU64(20n, 0xf4240n));
  }
}

export function forEachOnThreads(
  tasks: Pinned<Vec<[[Lasting<Bytes[]>, Lasting<Pinned<Vec<Bytes>>[]>], Lasting<u64[]>]>>,
  run: (a: [[Lasting<Bytes[]>, Lasting<Pinned<Vec<Bytes>>[]>], Lasting<u64[]>]) => void,
): void {
  "use inline";
  for (const task of tasks.all()) run(task);
}

export function addToEnvironment(map: Pinned<EnvLoaderMap>): void {
  const all = map.map.inner.keys.all();
  const hashTableValues = map.map.inner.values.all();
  const count = Math.min(all.length, hashTableValues.length);
  const localkey = HANDED_ON();
  const localkeyAll = localkey.value;
  for (let i = 0; i < count; i++) {
    const name = all[i];
    const hashTableValue = hashTableValues[i];
    if (systemVariable(name) !== null) continue;
    localkeyAll.push(concat(name, letters("="), hashTableValue.value));
  }
}

export function loadProgramFile(): Pinned<StandaloneModuleGraph> | null {
  if (systemVariable(letters("BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING")) === null) return null;
  const argv = pinned(argvToVec(bunCoreUtilArgv()));
  const place = 1 + bunOptionsArgc();
  const path = argv.remove(place).subarray(PROGRAM_FILE_FLAG.length);
  const typed = place < argv.length ? stripPrefix(argv.room[place], "--aot-program-argv0=") : null;
  if (typed !== null) argv.remove(place);
  const result = caught(() => openat(fdCwd(), zBoxAsZstr(zBoxFromBytes(path)), RDONLY | O_CLOEXEC, 0), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) {
    const p = quote(path);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} --aot-program-file: ${displayed(p)} can't be opened\n`);
    exit(1);
  }
  const descriptor = result as i32;
  const head = zeros(2);
  const result2 = caught(() => pread(descriptor, head, 0n), ThrownSysErrorError);
  const hasLauncher = !(result2 instanceof ThrownSysErrorError) && result2 === 2 && isText(head, "#!");
  const x = BUN_BE_BUN.get() ?? false;
  let graph: Pinned<StandaloneModuleGraph> | null;
  if (x) {
    graph = null;
  } else {
    const standaloneModuleGraph = fromDescriptorAt(descriptor, hasLauncher ? ROOM_OF_LAUNCHER : 0);
    if (standaloneModuleGraph !== null) graph = standaloneModuleGraph;
    else StandaloneModuleGraph.exitWithoutProgram();
  }
  const id = zeros(16);
  if (hasLauncher && graph !== null) {
    const result = caught(() => pread(descriptor, id, i64(ROOM_OF_LAUNCHER) - 16n), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError) && result === 16) setNameOfProgramFile(id);
  }
  const result3 = caught(() => getcwdAlloc(), ThrownSysErrorError);
  let file: Pinned<Buf>;
  if (!(result3 instanceof ThrownSysErrorError)) {
    const self = pinned(GenericPath.resolve([zBoxAsBytes(result3), path]));
    file = Buf.of(self.asSlice());
  } else {
    file = Buf.of(path);
  }
  argv.room[0] = zBoxAsZstr(boxed(zBoxFromBytes(typed ?? file.bytes())).value);
  standForProgram(file.bytes(), argv.room[0]);
  setArgv(boxed(argv.all()).value);
  const given = new FileInPlaceOfExecutable(file.bytes());
  let isSet = false;
  const turn = beginOnce(addressOfElement(FILE_IN_PLACE_OF_EXECUTABLE, 0));
  try {
    if (FILE_IN_PLACE_OF_EXECUTABLE[0] === null) {
      FILE_IN_PLACE_OF_EXECUTABLE[0] = given;
      isSet = true;
    }
  } finally {
    endOnce(turn);
  }
  return graph;
}
