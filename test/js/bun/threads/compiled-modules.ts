import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN } from "harness";
import { isHardened } from "../../../aot/hardened";

export const helpers = /* js */ `
  const runs = (exports.runs = {});
  const lock = new Lock();
  exports.ran = name => lock.hold(() => { runs[name] = (runs[name] ?? 0) + 1; });

  const counters = new Map();
  const counter = name => lock.hold(() => counters.getOrInsert(name, [0]));
  const signal = (exports.signal = name => {
    Atomics.add(counter(name), 0, 1);
    Atomics.notify(counter(name), 0);
  });
  exports.until = (name, count = 1) => {
    const it = counter(name);
    for (let seen; (seen = Atomics.load(it, 0)) < count; ) Atomics.wait(it, 0, seen);
  };

  // A module that calls until("all", 4) is still being evaluated when the last thread asks for it.
  exports.inParallel = fn => Array.from({ length: 4 }, (_, i) => new Thread(() => (signal("all"), fn(i)))).map(thread => thread.join());
  // Nothing shows that a thread waits for a module. No result depends on whether it has got that far.
  exports.letOthersBlock = () => Bun.sleepSync(20);
  exports.outcome = fn => { try { return fn(); } catch (error) { return error.name; } };
`;

export const many = Array.from({ length: 200 }, (_, index) => `lib${index}.cjs`);

// See isExternalSpecifier in leaksan.supp. To match a suppression, each process would spend seconds in the symbolizer.
export const envWithoutFalseLeak = isASAN ? { ...bunEnv, Malloc: "1" } : bunEnv;

export function commandsIn(getDirectory: () => unknown) {
  async function run(...cmd: string[]) {
    await using proc = Bun.spawn({ cmd, cwd: String(getDirectory()), env: bunEnv, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout: stdout.trim(), stderr, exitCode };
  }

  /** Returns whether there is an executable. A hardened build must refuse to make one. */
  async function compileWithPackagesOnDisk(entry: string, outfile: string, ...moreFlags: string[]) {
    const flags = ["--aot-allow-code-from-disk", "--external", "package/*", "--outfile", outfile, ...moreFlags];
    const refusal = { stderr: expect.stringContaining(`${flags[0]} is not available in this build`), exitCode: 1 };
    expect(await run(bunExe(), "compile", entry, ...flags)).toMatchObject(isHardened ? refusal : { exitCode: 0 });
    return !isHardened;
  }

  return { run, compileWithPackagesOnDisk };
}
