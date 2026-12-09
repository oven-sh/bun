"use on demand";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { caught, orNull, orderOf } from "../../../rust/core.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ThrownJsError } from "../../bun-core/global.ts";
import { immutableLastIndexOfChar, split, splitOnceChar } from "../../bun-core/string/immutable.ts";
import { utf8BytesSlice } from "../../bun-core/string/index.ts";
import { fdCwd, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { jsGlobalObjectClearException } from "../../jsc/jsglobal-object.ts";
import { jsValueIsTerminationException, jsValueToBunString, jsValueToError } from "../../jsc/jsvalue.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { getenvZ } from "../../model/core/util.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { freemem } from "../../model/runtime/node/os.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { memoryLimitParse as parse, ofMachineOrContainer } from "../../ahead.ts";

/** Converts the thrown value to text. It can be any value, and the conversion runs plugin code, which can throw again. */
export function messageOf(error: JSValue): Buf {
  if (jsValueIsTerminationException(error)) return Buf.ofText("JavaScript was stopped.");
  // `takeException` returns the `JSC.Exception`, a cell that isn't a value. The thrown value is inside it.
  const text = caught(() => jsValueToBunString(jsValueToError(error) ?? error), ThrownJsError);
  if (!(text instanceof ThrownJsError)) return Buf.of(utf8BytesSlice(text.toUtf8()));
  jsGlobalObjectClearException();
  return Buf.ofText("An exception was thrown.");
}

/**
 * Parses one line of `/proc/self/cgroup` into (group, mount point, name of the limit file). That file exists in the
 * group's directory and in every directory above it. A cgroup v2 line looks like `0::/a/b`, a v1 line like
 * `9:memory:/a/b`.
 */
function parseCgroupLine(line: Bytes): [Bytes, Bytes, Bytes] | null {
  const parts = splitOnceChar(line, ch(":"));
  if (parts === null) return null;
  const rest = parts[1];
  const onceChar = splitOnceChar(rest, ch(":"));
  if (onceChar === null) return null;
  const [controllers, group] = onceChar;
  if (controllers.length === 0) return [group, letters("/sys/fs/cgroup"), letters("memory.max")];
  const iterator = split(controllers, letters(","));
  let found: boolean = false;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isText(next, "memory")) {
      found = true;
      break;
    }
  }
  return found ? [group, letters("/sys/fs/cgroup/memory"), letters("memory.limit_in_bytes")] : null;
}

/** The lowest memory limit among this process's control groups. That's how a container limits it. */
export function cgroupMemoryLimit(): usize | null {
  const groups: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), letters("/proc/self/cgroup")), ThrownSysErrorError);
  if (groups === null) return null;
  const iterator = split(groups.bytes(), letters("\n"));
  let best: usize | null = null;
  let top: usize | null = null;
  for (let next: Bytes | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const cgroupLine = parseCgroupLine(next);
    if (cgroupLine === null) continue;
    const [group, root, file] = cgroupLine;
    const above = pinned(
      new Successors<Bytes>(group, it => {
        const lastIndex = immutableLastIndexOfChar(it, ch("/"));
        if (lastIndex === null) return null;
        return it.subarray(0, lastIndex);
      }),
    );
    for (let next = above.iteratorNext(); next !== null; next = above.iteratorNext()) {
      const f = (it: Bytes): usize | null => {
        const buf: Pinned<Buf> | null = orNull(
          () => File.readFromFd(fdCwd(), concat(root, it, letters("/"), file).bytes()),
          ThrownSysErrorError,
        );
        if (buf === null) return null;
        return parse(buf.bytes());
      };
      const nextF = f(next);
      if (nextF === null) continue;
      if (top === null || orderOf(nextF, top) < 0) {
        best = nextF;
        top = nextF;
      }
    }
  }
  return best;
}

/**
 * The memory budget for all VMs together: half of what's available on the machine or in the container. A linter
 * shouldn't take over the machine.
 */
export function memoryForEngines(): usize {
  // A test's result must not depend on how much memory happens to be free on the machine that runs it.
  const overrideBytes = memoryOverrideForTests();
  if (overrideBytes !== null) return Math.trunc(overrideBytes / 2);
  // macOS always reports next to nothing as free.
  const free = usizeOf(freemem());
  return Math.trunc((free === 0 ? memory() : Math.min(memory(), free)) / 2);
}

function memoryOverrideForTests(): usize | null {
  "use inline";
  const text = getenvZ(zStrFromSliceWithNul(letters("BUN_LINT_MEMORY\u0000")));
  return text !== null ? parse(text) : null;
}

/** Total memory of the machine or the container. Tests override it with `BUN_LINT_MEMORY`. */
export function memory(): usize {
  return memoryOverrideForTests() ?? ofMachineOrContainer();
}

/**
 * Assumed size of a VM until the run has shown how its VMs grow. No project we looked at needed much more. So with 16
 * GB available (a budget of 8 GB) four VMs can start at once, and a fifth waits for real numbers.
 */
export const NOT_LOADED_YET: usize = (2 << 30) >>> 0;
