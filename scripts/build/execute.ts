/**
 * Runs the graph: of the edges the targets need, those that are out of date, as many at a time as allowed.
 *
 * An edge is up to date when the log (build-log.ts) has it succeeding with this command on these files as they are
 * now. That is asked when the edge could start, after everything it waits for has run, and of the files as they are
 * then. So a command that leaves its output alone reruns nothing, and a file that a command writes without
 * declaring it is seen by whatever is ordered after that command.
 */

import { type ChildProcess, type SpawnOptions, spawn, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  type Stats,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { constants, getPriority, setPriority } from "node:os";
import { dirname, join, sep } from "node:path";
import type { Readable } from "node:stream";
import { BuildLog, type Ran } from "./build-log.ts";
import { includedFile, isSystemInclude, parseDepfile } from "./depfile.ts";
import { BuildError, assert } from "./error.ts";
import { writeIfChanged } from "./fs.ts";
import { EARLY_OUTPUT, type Edge, type Graph } from "./graph.ts";
import type { Command, Progress } from "./progress.ts";
import { formatElapsed } from "./tty.ts";

export interface BuildOptions {
  /** How many commands run at a time. */
  jobs: number;
  /** No more commands start once this many have failed. */
  failures: number;
  /** Print what would run. */
  dryRun: boolean;
  /** Print why each command runs. */
  explain: boolean;
  env: NodeJS.ProcessEnv;
  progress: Progress;
}

type Halves = [a: number, b: number];

interface File {
  id: number;
  path: string;
  producer: Edge | undefined;
  /** The `epoch` the fields below are from. */
  seen: number;
  /** -1 when there is no such file. */
  mtime: number;
  size: number;
  isDirectory: boolean;
  /** Two halves of a hash of the path, the mtime and the size; for a phony, the sum of its inputs'. */
  a: number;
  b: number;
  /** `a` and `b` once the mtime has lost its fraction of a second. Only a command that runs asks for it. */
  truncated: Halves | undefined;
  /** Its producer is done with it. */
  ready: boolean;
  waiting: Task[];
  /** The command that is writing it now. */
  writer: Task | undefined;
  /** The command that was to write it failed. */
  failed: boolean;
}

interface Task {
  edge: Edge;
  /** Its place among the graph's edges. */
  index: number;
  outputs: File[];
  /** The inputs whose change reruns it. */
  reads: File[];
  /** How many files it is waiting for. */
  waits: number;
  /** Why it is expected to run, going by the files as they were before anything did. */
  expected: string | undefined;
  /** It is in `progress.total`. */
  counted: boolean;
  commandHash: string | undefined;
  /** Milliseconds from its start to the end of the longest chain of commands that waits for it. */
  priority: number | undefined;
  /** The sum of `reads` when it started. */
  startedOn: string | undefined;
  /** Set when the graph was made again while it ran: the tasks that write its outputs now. */
  successors: Task[] | undefined;
  /** What it announces, and that it failed, count: it is what the graph would run, on files not about to change. */
  heeded: boolean;
}

interface Pool {
  free: number;
  /** The one to run next is last. */
  queue: Task[];
}

/** What a command that has never run here is taken to last. With no log at all, the longest chain goes first. */
const UNKNOWN_DURATION_MS = 1000;

/** Until a file that the graph follows from is written, how much waits for it is not in the graph. */
const DECISIVE_DURATION_MS = 1e9;

/** Each file that the graph follows from changes once. A graph made this many times is not going to settle. */
const MAX_GRAPHS = 10;

const INTERRUPTS: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
/** One signal can come twice: to the process group, and from a parent that passes it on (`bun run`, timeout(1)). */
const ECHO_MS = 500;
const LOOK_MS = 20;
/** As a shell reports it, and Windows' STATUS_CONTROL_C_EXIT, of which Bun passes on the low byte. */
const CONTROL_C_EXIT_CODES: (number | null)[] = [
  128 + constants.signals.SIGINT,
  ...(process.platform === "win32" ? [0xc000013a, 0x3a] : []),
];

class Cycle extends Error {
  /** The task that only its last run's depfile puts on the cycle. */
  readonly stale: Task;
  constructor(stale: Task) {
    super();
    this.stale = stale;
  }
}

/**
 * Build `targets`, or the graph's defaults. `configureAgain` makes the graph anew (`Graph.followsFrom`).
 * Returns the exit code: the first failed command's, or 128 plus the signal that interrupted the build.
 */
export async function build(
  graph: Graph,
  configureAgain: () => Graph,
  targets: string[],
  options: BuildOptions,
): Promise<number> {
  const { progress } = options;
  const log = new BuildLog(graph.buildDir, options.dryRun ? "read" : "write");
  const ids = (files: File[]) => files.map(f => f.id);
  const name = (file: File) => graph.rel(file.path);

  // ─── Files ───

  const files: File[] = [];
  const fileById = (id: number): File =>
    (files[id] ??= {
      id,
      path: log.paths[id]!,
      producer: graph.producer(log.paths[id]!),
      seen: -1,
      mtime: NaN,
      size: NaN,
      isDirectory: false,
      a: 0,
      b: 0,
      truncated: undefined,
      ready: false,
      waiting: [],
      writer: undefined,
      failed: false,
    });
  const fileAt = (path: string): File => fileById(log.id(path));

  /** A dry run goes by what configure's files would be. */
  const unwrittenFiles = () => (options.dryRun ? graph.unwritten() : new Set<string>());
  let unwritten = unwrittenFiles();

  /** Advances whenever a command has written something, which may be more than it declares. */
  let epoch = 0;

  function look(file: File): File {
    if (file.seen === epoch) return file;
    file.seen = epoch;
    if (file.producer?.rule === "phony") {
      [file.a, file.b] = sum(tasks.get(file.producer)!.reads);
      file.truncated = undefined;
      return file;
    }
    let stat: Stats | undefined;
    try {
      stat = statSync(file.path, { throwIfNoEntry: false });
    } catch {
      // A name from a depfile can be anything. What cannot be looked at is as good as missing.
    }
    const mtime = !unwritten.has(file.path)
      ? (stat?.mtimeMs ?? -1)
      : graph.files.get(file.path) === undefined
        ? -1
        : Infinity;
    const size = stat?.size ?? -1;
    if (mtime !== file.mtime || size !== file.size) {
      file.isDirectory = stat?.isDirectory() === true;
      file.mtime = mtime;
      file.size = size;
      [file.a, file.b] = halves(file, file.isDirectory ? entriesOf(file).join("\n") : `${mtime} ${size}`);
      file.truncated = undefined;
    }
    return file;
  }

  function halves(file: File, state: string): Halves {
    const digest = hash("sha1", `${state} ${file.path}`, "buffer");
    return [digest.readInt32LE(0), digest.readInt32LE(4)];
  }

  function truncated(file: File): Halves {
    if (file.producer?.rule === "phony") return sumTruncated(tasks.get(file.producer)!.reads);
    if (file.isDirectory) return [file.a, file.b];
    return halves(file, `${Math.floor(file.mtime / 1000) * 1000} ${file.size}`);
  }

  /** What was added to a directory or taken from it counts, not an editor's swap file or what the build writes. */
  function entriesOf(directory: File): string[] {
    try {
      return readdirSync(directory.path)
        .filter(name => !name.startsWith("."))
        .map(name => join(directory.path, name))
        .filter(path => !graph.makes(path))
        .sort();
    } catch {
      return [];
    }
  }

  function sum(list: File[], [a, b]: Halves = [0, 0]): Halves {
    for (const file of list) {
      look(file);
      a = (a + file.a) | 0;
      b = (b + file.b) | 0;
    }
    return [a, b];
  }

  function sumTruncated(list: File[], [a, b]: Halves = [0, 0]): Halves {
    for (const file of list) {
      look(file).truncated ??= truncated(file);
      a = (a + file.truncated![0]) | 0;
      b = (b + file.truncated![1]) | 0;
    }
    return [a, b];
  }

  const missing = (file: File): boolean => look(file).mtime === -1;

  /** The time the filesystem would give a file written now: its clock is coarser than the process's, and trails it. */
  function filesystemTime(): number {
    const probe = join(graph.buildDir, ".build-clock");
    touch(probe);
    return statSync(probe).mtimeMs;
  }

  // ─── What is out of date ───

  const hashOf = (edge: Edge): string =>
    hash("sha1", `${graph.commandLine(edge)}\n${graph.responseFile(edge)?.content ?? ""}`, "base64");
  const commandHash = (task: Task): string => (task.commandHash ??= hashOf(task.edge));
  const outputsOf = (edge: Edge): File[] => [...edge.outputs, ...edge.implicitOutputs].map(fileAt);

  /** The last run of this command, or why there is none to go by. */
  function lastRun(task: Task): Ran | string {
    const ran = log.writerOf(task.outputs[0]!.id);
    if (ran === undefined) return "it has not run in this build directory";
    if (ran.superseded) return "it did not finish, or another command has written one of its outputs";
    const added = task.outputs.find(out => log.writerOf(out.id) !== ran);
    if (added !== undefined) return `${name(added)} was not one of its outputs`;
    if (ran.command !== commandHash(task)) return "its command changed";
    if (ran.inputs === undefined) return "a file it read changed while it ran";
    return ran;
  }

  function whyRun(task: Task): string | undefined {
    const ran = lastRun(task);
    if (typeof ran === "string") return ran;
    const discovered = ran.discovered.map(fileById);
    const gone = task.outputs.find(missing) ?? discovered.find(missing);
    if (gone !== undefined) return `${name(gone)} is missing`;
    if (ran.wrote !== undefined && ![ran.wrote, ran.wroteTruncated].includes(sum(task.outputs).join())) {
      return "something else wrote its output";
    }
    if ([ran.inputs, ran.inputsTruncated].includes(sum(discovered, sum(task.reads)).join())) return undefined;
    const newer = (file: File) => file.mtime >= ran.build + ran.start;
    const changed = task.reads.find(newer) ?? discovered.find(newer);
    return changed !== undefined
      ? `${name(changed)} changed`
      : "its inputs are other files, or older ones, than it ran on";
  }

  // ─── What the targets need ───

  const running = new Map<ChildProcess, Task>();
  let tasks: Map<Edge, Task>;
  let indices: Map<Edge, number>;
  let path: { task: Task; followingDepfile: boolean }[];
  let validations: File[];
  /** Runs whose depfile closes a cycle in today's graph. */
  const disproved = new Set<Ran>();
  /** While planning: what can start. It is queued once it is known what waits for it. */
  let startable: Task[] | undefined;

  function want(edge: Edge): void {
    if (tasks.has(edge)) {
      const at = path.findIndex(step => step.task.edge === edge);
      if (at < 0) return;
      const cycle = path.slice(at);
      const stale = cycle.find(step => step.followingDepfile);
      if (stale !== undefined) throw new Cycle(stale.task);
      const names = [...cycle, cycle[0]!].map(step => name(step.task.outputs[0]!));
      throw new BuildError(`dependency cycle: ${names.join(" -> ")}`);
    }
    const task: Task = {
      edge,
      index: indices.get(edge)!,
      outputs: outputsOf(edge),
      reads: [...edge.inputs, ...edge.implicitInputs].map(fileAt),
      waits: 0,
      expected: undefined,
      counted: false,
      commandHash: undefined,
      priority: undefined,
      startedOn: undefined,
      successors: undefined,
      heeded: true,
    };
    tasks.set(edge, task);
    const step = { task, followingDepfile: false };
    path.push(step);

    const waitFor = (file: File, rerunsIt: boolean) => {
      want(file.producer!);
      if (file.ready) return;
      task.waits++;
      file.waiting.push(task);
      if (rerunsIt && tasks.get(file.producer!)!.expected !== undefined) task.expected ??= `${name(file)} may change`;
    };
    const need = (file: File, rerunsIt: boolean) => {
      if (file.producer !== undefined) waitFor(file, rerunsIt);
      else if (missing(file)) {
        throw new BuildError(`${name(file)}, which ${name(task.outputs[0]!)} needs, is missing and no edge writes it`);
      }
    };
    for (const file of task.reads) need(file, true);
    for (const input of edge.orderOnlyInputs) need(fileAt(input), false);
    // Even when it is out of date: what it read last time is the best guess at what it is going to read.
    const ran = edge.rule === "phony" ? undefined : log.writerOf(task.outputs[0]!.id);
    if (ran !== undefined && !disproved.has(ran)) {
      step.followingDepfile = true;
      for (const id of ran.discovered) {
        const file = fileById(id);
        if (file.producer !== undefined && file.producer !== edge) waitFor(file, true);
      }
    }
    path.pop();
    validations.push(...edge.validations.map(fileAt));

    const writers = new Set(task.outputs.flatMap(out => out.writer ?? []));
    for (const writer of writers) {
      writer.heeded =
        task.waits++ === 0 &&
        ids(task.outputs).join() === ids(writer.outputs).join() &&
        writer.commandHash === commandHash(task) &&
        writer.startedOn === sum(task.reads).join();
      writer.successors!.push(task);
      if (!writer.heeded) for (const out of writer.outputs) out.ready = false;
    }
    if (task.outputs.some(out => out.failed)) task.waits = Infinity;
    else if (writers.size > 0) task.expected = "it is running";
    else if (task.waits === 0) settle(task);
    else if (edge.rule !== "phony") count(task, (task.expected ??= whyRun(task)) !== undefined);
  }

  function count(task: Task, runs: boolean): void {
    progress.total += Number(runs) - Number(task.counted);
    task.counted = runs;
  }

  /** Everything `task` waits for is there. */
  function settle(task: Task): void {
    const predicting = options.dryRun && startable === undefined;
    const why = task.edge.rule === "phony" ? undefined : predicting ? task.expected : whyRun(task);
    count(task, why !== undefined);
    if (why === undefined) return task.outputs.forEach(release);
    task.expected = why;
    if (startable !== undefined) startable.push(task);
    else enqueue(task);
  }

  function release(file: File): void {
    if (file.ready) return;
    file.ready = true;
    for (const task of file.waiting) if (--task.waits === 0) settle(task);
  }

  function plan(): void {
    tasks = new Map();
    indices = new Map(graph.edges.map((edge, index) => [edge, index]));
    path = [];
    validations = [];
    startable = [];
    files.forEach(file => {
      file.producer = graph.producer(file.path);
      file.waiting = [];
      // What a running command has announced stays announced, if want() finds the same command in this graph.
      if (file.writer === undefined) file.ready = false;
    });
    for (const task of running.values()) {
      task.successors = [];
      task.heeded = false;
    }
    for (const pool of pools.values()) pool.queue = [];
    progress.total = progress.done + running.size;

    // A target that the graph does not have may be in the one that follows.
    const known = targets.every(target => graph.producer(target) !== undefined);
    try {
      for (const target of !known ? graph.decidedBy.keys() : targets.length > 0 ? targets : graph.defaults) {
        want(graph.target(target));
      }
      for (const file of validations) want(graph.target(file.path));
    } catch (error) {
      if (!(error instanceof Cycle)) throw error;
      disproved.add(log.writerOf(error.stale.outputs[0]!.id)!);
      log.started(ids(error.stale.outputs));
      return plan();
    }
    const ready = startable;
    startable = undefined;
    ready.forEach(enqueue);
  }

  // ─── The graph that follows ───

  const decidersOfGraph = () =>
    new Map(
      [...graph.decidedBy].map(([path, mtime]) => {
        assert(graph.producer(path) !== undefined, `the graph follows from ${path}, which no edge writes`);
        return [fileAt(path), mtime];
      }),
    );
  let deciders = decidersOfGraph();
  let graphs = 1;

  const decides = (task: Task) => task.outputs.some(out => deciders.has(out));
  const decidedOtherwise = (task: Task) =>
    task.outputs.some(out => deciders.has(out) && deciders.get(out) !== look(out).mtime);

  function makeGraphAgain(): void {
    assert(++graphs <= MAX_GRAPHS, `${[...deciders.keys()].map(name).join(", ")} change with every configure`);
    graph = configureAgain();
    unwritten = unwrittenFiles();
    epoch++;
    deciders = decidersOfGraph();
  }

  // ─── In what order ───

  function priority(task: Task): number {
    if (task.priority !== undefined) return task.priority;
    const ran = log.writerOf(task.outputs[0]!.id);
    const known = ran === undefined ? UNKNOWN_DURATION_MS : ran.end - ran.start;
    const lasts = task.edge.rule === "phony" ? 0 : decides(task) ? DECISIVE_DURATION_MS : known;
    let longest = lasts;
    for (const out of task.outputs) {
      const released = ran?.released.find(([id]) => id === out.id);
      const holds = released === undefined ? lasts : released[1] - ran!.start;
      for (const next of out.waiting) longest = Math.max(longest, holds + priority(next));
    }
    return (task.priority = longest);
  }
  const before = (x: Task, y: Task): boolean => (priority(x) - priority(y) || y.index - x.index) > 0;

  const pools = new Map<string | undefined, Pool>([[undefined, { free: Infinity, queue: [] }]]);
  for (const [pool, depth] of graph.pools) pools.set(pool, { free: depth, queue: [] });

  function enqueue(task: Task): void {
    if (options.explain) progress.print(`explain: ${graph.description(task.edge)}: ${task.expected}\n`);
    const { queue } = pools.get(task.edge.pool)!;
    let lo = 0;
    for (let hi = queue.length; lo < hi;) {
      const mid = (lo + hi) >> 1;
      if (before(task, queue[mid]!)) lo = mid + 1;
      else hi = mid;
    }
    queue.splice(lo, 0, task);
  }

  function next(): Task | undefined {
    let best: Pool | undefined;
    for (const pool of pools.values()) {
      if (pool.free === 0 || pool.queue.length === 0) continue;
      if (best === undefined || before(pool.queue.at(-1)!, best.queue.at(-1)!)) best = pool;
    }
    return best?.queue.pop();
  }

  const describe = (task: Task): Command => ({
    description: graph.description(task.edge),
    commandLine: graph.commandLine(task.edge),
  });

  // By another checkout, in the cache they share: no command of this build is going to end and say so.
  while ([...deciders].some(([file, mtime]) => look(file).mtime !== mtime)) makeGraphAgain();
  plan();

  if (options.dryRun) {
    let undecided = false;
    for (let task = next(); task !== undefined; task = next()) {
      progress.wouldRun(describe(task));
      undecided ||= decides(task);
      task.outputs.forEach(release);
    }
    if (undecided)
      progress.print("The graph follows from what some of these write, so this list may not be the one.\n");
    else finish();
    return 0;
  }

  function finish(): void {
    for (const target of targets) graph.target(target);
    const left = [...tasks.values()].find(task => !task.outputs[0]!.ready);
    assert(
      left === undefined,
      `nothing failed, and ${left && name(left.outputs[0]!)} was not built: a bug in execute.ts`,
    );
    if (progress.total === 0) progress.print("no work to do.\n");
  }

  // ─── Running ───

  const directories = new Set<string>();
  const { promise: over, resolve: end } = Promise.withResolvers<void>();
  let failures = 0;
  let exitCode = 0;
  let interrupt: NodeJS.Signals | undefined;
  let crash: { error: unknown } | undefined;
  const signalled: Signalled = { groups: new Map(), forking: new Map(), spared: new Set(pipesOf(process.pid)) };
  let asked: number | undefined;
  let looking: NodeJS.Timeout | undefined;

  function terminate(): void {
    killTrees(running.keys(), "SIGTERM", signalled);
    // Where /proc does not say so of the build, it says nothing of the others.
    if (!signalsOf(process.pid).heeds) return;
    looking ??= setInterval(() => {
      const began = log.now();
      terminateStrays(signalled);
      // An echo had to wait for it.
      if (asked !== undefined) asked += log.now() - began;
    }, LOOK_MS).unref();
  }

  const goingOn = () => interrupt === undefined && crash === undefined && failures < options.failures;

  function dispatch(): void {
    while (goingOn() && running.size < options.jobs) {
      const task = next();
      if (task === undefined) break;
      start(task);
    }
    if (running.size === 0) end();
  }

  /** What goes wrong in the build itself (a full disk) must not leave commands running behind it. */
  function guarded(step: () => void): void {
    try {
      step();
    } catch (error) {
      crash ??= { error };
      terminate();
    }
    if (crash !== undefined && running.size === 0) end();
  }

  function start(task: Task): void {
    const { edge } = task;
    const rule = graph.ruleOf(edge);
    const command = describe(task);
    const pool = pools.get(edge.pool)!;
    const isConsole = edge.pool === "console";
    const takesTerminal = isConsole && progress.isTerminal;

    for (const out of task.outputs) {
      const directory = dirname(out.path);
      if (!directories.has(directory)) mkdirSync(directory, { recursive: true });
      directories.add(directory);
    }
    const responseFile = graph.responseFile(edge);
    if (responseFile !== undefined) writeFileSync(responseFile.path, responseFile.content);
    log.started(ids(task.outputs));

    const hashOfCommand = commandHash(task);
    const reads = sum(task.reads);
    const readsTruncated = sumTruncated(task.reads);
    task.startedOn = reads.join();
    const saysWhatItRead = edge.depfile !== undefined || rule.showIncludes === true;
    const isCompiler = saysWhatItRead && rule.reportsReads !== true;
    const startedOnDisk = saysWhatItRead ? filesystemTime() : Infinity;
    const startedAt = log.now();
    const released: Ran["released"] = [];
    const included = new Set<string>();
    const stdout: Buffer[] = [];
    let output = "";

    const { stream } = rule;
    const prefix = stream === undefined ? "" : progress.streamPrefix(graph.expand(edge, stream.name), stream.label);
    const say = (line: string) => {
      if (isConsole || (stream !== undefined && progress.isTerminal)) progress.print(`${prefix}${line}\n`);
      else output += `${prefix}${line}\n`;
    };
    // `elapsed` goes on the last line, so each is held back until there is another.
    let held: string | undefined;
    const printed = (line: string) => {
      const include = rule.showIncludes ? includedFile(line) : undefined;
      const early = line.startsWith(EARLY_OUTPUT) ? line.slice(EARLY_OUTPUT.length) : undefined;
      if (include !== undefined) {
        if (!isSystemInclude(include)) included.add(include);
      } else if (early !== undefined && edge.earlyOutputs.includes(early)) {
        const file = fileAt(early);
        released.push([file.id, log.now()]);
        if (!task.heeded) return;
        epoch++;
        release(file);
        dispatch();
      } else if (stream?.elapsed === true) {
        if (held !== undefined) say(held);
        held = line;
      } else say(line);
    };

    const record = () => {
      const declared = new Set([...task.reads, ...task.outputs]);
      // What a generator reads in the build directory and nothing is known to write there, it wrote itself.
      const isScratch = (path: string) =>
        rule.reportsReads === true &&
        (path + sep).startsWith(graph.buildDir + sep) &&
        graph.producer(path) === undefined &&
        !graph.files.has(path);
      const said = [...included, ...takeDepfile(edge, rule.reportsReads === true)].map(p => graph.abs(p));
      const discovered = [...new Set(said.filter(p => !isScratch(p)).map(fileAt))].filter(
        // A directory can have a phony's name.
        file => !declared.has(file) && file.producer?.rule !== "phony",
      );
      // These are only known now. One that was written since the start may have been read before or after.
      const isNew = (path: string) => (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0) > startedOnDisk;
      const raced = (file: File) =>
        look(file).mtime > startedOnDisk && (!file.isDirectory || entriesOf(file).some(isNew));
      log.finished({
        outputs: ids(task.outputs),
        command: hashOfCommand,
        inputs: discovered.some(raced) ? undefined : sum(discovered, reads).join(),
        discovered: ids(discovered),
        wrote: isCompiler ? sum(task.outputs).join() : undefined,
        inputsTruncated: sumTruncated(discovered, readsTruncated).join(),
        wroteTruncated: isCompiler ? sumTruncated(task.outputs).join() : undefined,
        build: log.build,
        start: startedAt,
        end: log.now(),
        released,
      });
    };

    const ended = (code: number | null, signal: NodeJS.Signals | null, spawnError?: Error) => {
      if (!running.delete(child)) return;
      pool.free++;
      for (const out of task.outputs) out.writer = undefined;
      // A terminal's ^C reaches the commands and this process at once, and either can be heard of first.
      if (signal === "SIGINT" || CONTROL_C_EXIT_CODES.includes(code)) interrupt ??= "SIGINT";
      if (code !== 0 && (interrupt !== undefined || crash !== undefined)) {
        progress.abandoned(command, isConsole, output);
        return dispatch();
      }
      if (held !== undefined) say(`${held} (${formatElapsed(log.now() - startedAt)})`);
      if (spawnError !== undefined) output += `could not start the command: ${spawnError.message}\n`;
      if (code === 0 && edge.stdoutIsOutput) writeIfChanged(edge.outputs[0]!, Buffer.concat(stdout).toString("utf8"));
      if (code === 0 && rule.stamp) touch(edge.outputs[0]!);
      epoch++;
      // Before the command's end is recorded: what reads its outputs waits for this too.
      const newGraph = code === 0 && goingOn() && decidedOtherwise(task);
      if (newGraph) {
        try {
          makeGraphAgain();
        } catch (error) {
          progress.finished(command, isConsole, output);
          throw error;
        }
        // The new graph can know more of what this command writes.
        const now = graph.producer(edge.outputs[0]!);
        if (now !== undefined && now.rule !== "phony" && hashOf(now) === hashOfCommand) task.outputs = outputsOf(now);
      }
      if (code === 0) {
        try {
          record();
        } catch (error) {
          if (!(error instanceof BuildError)) throw error;
          output += error.format();
          code = 1;
        }
      }
      // What it reads may have been pulled from under it. Its successor finds it unfinished, and runs.
      const excused = code !== 0 && !task.heeded;
      if (code === 0) progress.finished(command, isConsole, output);
      else if (excused) progress.finished(command, isConsole, "");
      else {
        for (const out of task.outputs) out.failed = true;
        failures++;
        exitCode ||= code ?? (signal === null ? 127 : 128 + constants.signals[signal]);
        const how = signal !== null ? ` (${signal})` : code !== null ? ` (exit code ${code})` : "";
        progress.finished(command, isConsole, output, name(task.outputs[0]!) + how);
      }
      if (newGraph) plan();
      // Even if a source was edited meanwhile: what it announced is being read. The next build runs it again.
      else if (code === 0 && task.heeded) task.outputs.forEach(release);
      else if (code === 0 || excused) {
        for (const successor of task.successors!) if (--successor.waits === 0) settle(successor);
      }
      dispatch();
    };

    progress.started(command, isConsole);
    let child: ChildProcess;
    try {
      child = spawnCommand(graph.command(edge), edge.nice, !takesTerminal && !edge.stdoutIsOutput, {
        cwd: edge.cwd ?? graph.buildDir,
        env: { ...options.env, ...edge.env },
        stdio: takesTerminal ? "inherit" : ["ignore", "pipe", "pipe"],
      });
    } catch (cause) {
      throw new BuildError(`could not start the command: ${command.description}`, { cause });
    }
    running.set(child, task);
    pool.free--;
    for (const out of task.outputs) out.writer = task;
    // No pipes when it has the terminal, or when there were no file descriptors left to make them with.
    if (child.stdout && child.stderr) {
      if (edge.stdoutIsOutput) child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
      else eachLine(child.stdout, line => guarded(() => printed(line)));
      // clang-cl names the includes of an assembly file here.
      eachLine(child.stderr, line => guarded(() => printed(line)));
    }
    child.on("error", error => guarded(() => ended(null, null, error)));
    // Not 'exit': by 'close', everything the command printed has been read.
    child.on("close", (code, signal) => guarded(() => ended(code, signal)));
  }

  const onSignal = (signal: NodeJS.Signals) => {
    interrupt ??= signal;
    if (asked === undefined) {
      // Not SIGINT: bash goes on after it if what it was waiting for has exited by itself.
      terminate();
      asked = log.now();
    } else if (log.now() - asked > ECHO_MS) {
      killTrees(running.keys(), "SIGKILL", signalled);
      // A daemon that a command left behind can have its pipes.
      for (const child of running.keys()) {
        child.stdout?.destroy();
        child.stderr?.destroy();
      }
      end();
    }
  };
  for (const signal of INTERRUPTS) process.on(signal, onSignal);
  guarded(dispatch);
  await over;
  clearInterval(looking);
  for (const signal of INTERRUPTS) process.off(signal, onSignal);
  // Whoever pressed ^C knows why the build stopped.
  if (crash !== undefined || (interrupt !== undefined && interrupt !== "SIGINT")) progress.speakUp();
  progress.end();

  if (crash !== undefined) throw crash.error;
  if (interrupt !== undefined) {
    progress.stopped(`interrupted by ${interrupt}`);
    return 128 + constants.signals[interrupt];
  }
  if (failures > 0) progress.stopped(`${failures === 1 ? "a command" : `${failures} commands`} failed`);
  else finish();
  return exitCode;
}

/** With a byte: whether writing nothing over nothing counts as a modification is up to the filesystem. */
function touch(path: string): void {
  writeFileSync(path, "\n");
}

/** What the edge's depfile lists, which is in the log from here on. An assembler given no `#include` writes none. */
function takeDepfile(edge: Edge, required: boolean): string[] {
  if (edge.depfile === undefined) return [];
  let text: string;
  try {
    text = readFileSync(edge.depfile, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    assert(!required, "the command did not say what it read", { hint: "It has to run in the process it starts as" });
    return [];
  }
  const read = parseDepfile(text, edge.depfile);
  rmSync(edge.depfile);
  return read;
}

function eachLine(stream: Readable, onLine: (line: string) => void): void {
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    const end = chunk.lastIndexOf("\n") + 1;
    if (end === 0) return void (pending += chunk);
    const lines = (pending + chunk.slice(0, end)).split(/\r?\n/);
    pending = chunk.slice(end);
    lines.slice(0, -1).forEach(onLine);
  });
  stream.on("end", () => {
    if (pending !== "") onLine(pending);
  });
}

/** A Windows command line as the program to run, the program as the line spells it, and the rest of the line. */
export function splitWindowsCommand(command: string): { program: string; argv0: string; rest: string } {
  const [, argv0, quoted, rest] = /^\s*("([^"]*)"|\S+)\s*(.*)$/s.exec(command)!;
  return { program: quoted ?? argv0!, argv0: argv0!, rest: rest! };
}

/**
 * The commands stay in this process's session and group. The one way out of the group that spawn() has, `detached`,
 * is setsid(), and where Linux schedules by session (autogroup) that gives a linker's sixteen threads one compiler's
 * share of the processor.
 */
function spawnCommand(command: string, nice: number, onePipe: boolean, options: SpawnOptions): ChildProcess {
  if (process.platform !== "win32") {
    // What it prints stays in order.
    if (onePipe) command = `exec 2>&1; ${command}`;
    // Not setPriority() once it has started: by then the shell may have forked what it was for.
    if (nice > 0) return spawn("nice", ["-n", String(nice), "/bin/sh", "-c", command], options);
    return spawn("/bin/sh", ["-c", command], options);
  }
  // A Windows program is given its command line as one string, which is what this already is.
  const { program, argv0, rest } = splitWindowsCommand(command);
  const child = spawn(program, rest === "" ? [] : [rest], { ...options, argv0, windowsVerbatimArguments: true });
  try {
    // The class under this one is idle, which gets nothing at all while anything else can run.
    if (nice > 0 && child.pid !== undefined) {
      setPriority(child.pid, Math.max(getPriority(), constants.priority.PRIORITY_BELOW_NORMAL));
    }
  } catch {
    // It has exited.
  }
  return child;
}

function processes(): { pid: number; parent: number; group: number; state: string }[] {
  if (process.platform !== "linux") {
    const ps = spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "pgid=", "-o", "state="], {
      encoding: "utf8",
    });
    return [...(ps.stdout ?? "").matchAll(/(\d+) +(\d+) +(\d+) +(\S)/g)].map(([, pid, parent, group, state]) => ({
      pid: Number(pid),
      parent: Number(parent),
      group: Number(group),
      state: state!,
    }));
  }
  // A slim container has no ps.
  return readdirSync("/proc").flatMap(pid => {
    if (!/^\d+$/.test(pid)) return [];
    try {
      // pid (name) state parent group …, where the name can be anything.
      const [, state, parent, group] = /^.*\) (\S) (\d+) (\d+)/s.exec(readFileSync(`/proc/${pid}/stat`, "utf8"))!;
      return { pid: Number(pid), parent: Number(parent), group: Number(group), state: state! };
    } catch {
      // It has exited.
      return [];
    }
  });
}

/**
 * `forks`: it blocks SIGTERM and SIGCHLD, as shells, Perl and musl do around fork(). `heeds`: it handles or ignores
 * SIGTERM, or blocks it to take it later. Only Linux says.
 */
function signalsOf(pid: number): { forks: boolean; heeds: boolean } {
  try {
    const fields = /^.*\) (.*)/s.exec(readFileSync(`/proc/${pid}/stat`, "utf8"))![1]!.split(" ");
    const [blocked = 0, ignored = 0, caught = 0] = fields.slice(29, 32).map(Number);
    const has = (signals: number, name: "SIGTERM" | "SIGCHLD") =>
      (signals & (1 << (constants.signals[name] - 1))) !== 0;
    const forks = has(blocked, "SIGTERM") && has(blocked, "SIGCHLD");
    return { forks, heeds: has(ignored | caught | (forks ? 0 : blocked), "SIGTERM") };
  } catch {
    return { forks: false, heeds: false };
  }
}

function hasExited(pid: number): boolean {
  try {
    return /^.*\) Z /s.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch (error) {
    return ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code!);
  }
}

/** The pipes and sockets that a process prints to, as far as /proc shows. */
function pipesOf(pid: number): string[] {
  return [1, 2].flatMap(fd => {
    try {
      return readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^(?:pipe|socket):.*/) ?? [];
    } catch {
      return [];
    }
  });
}

/** macOS says T of a process as soon as it is sent SIGSTOP, with a thread still in fork() and no child to see yet. */
function hasBusyThread(pids: Set<number>): boolean {
  if (process.platform !== "darwin" || pids.size === 0) return false;
  const ps = spawnSync("ps", ["-M", "-c", "-p", [...pids].join()], { encoding: "utf8" });
  // %CPU STAT PRI STIME, for each thread.
  return ps.signal !== null || /\d [RU]\S* +\d+\S +\d+:/.test(ps.stdout ?? "");
}

/** The pipes of a process, and the processes that there were when it was signalled. */
type Forking = { pipes: string[]; listed: Set<number> };

type Signalled = {
  /** The group of each process, to find again one that outlived its parent, and not another that has its pid now. */
  groups: Map<number, number>;
  /** Those that can have a child that no search saw. */
  forking: Map<number, Forking>;
  /** The pipes of the build, and of what heeds the signal: a new process can be there to tidy up. */
  spared: Set<string>;
};

const MAX_SEARCHES = 50;

/** Signal the commands and what they started: a shell's compiler, ccache's clang, run.ts's rustc. */
function killTrees(commands: Iterable<ChildProcess>, signal: NodeJS.Signals, signalled: Signalled): void {
  const alive = [...commands].filter(child => child.exitCode === null && child.signalCode === null);
  const pids = new Set(alive.flatMap(child => child.pid ?? []));
  if (process.platform === "win32") {
    if (pids.size === 0) return;
    spawnSync("taskkill", ["/T", "/F", ...[...pids].flatMap(pid => ["/PID", String(pid)])], { stdio: "ignore" });
    return;
  }
  signalTrees(pids, signal, signalled, signalled.groups);
}

/**
 * A process that was stopped on its way into fork() has its child when it goes on, and then dies of the signal. One that
 * outlasted the searches can have it after the last. The child is new, was adopted, and has its pipes.
 */
function terminateStrays(signalled: Signalled): void {
  const { groups, forking, spared } = signalled;
  // Before the listing: one that is still there can have its child after it.
  const gone = [...forking].filter(([pid]) => hasExited(pid));
  if (gone.length === 0) return;
  try {
    const all = processes();
    const parents = new Map(all.map(({ pid, parent }) => [pid, parent]));
    // One with threads keeps its children until the last has ended.
    const adopters = new Set([1, ...gone.map(([pid]) => pid)]);
    for (let pid = process.pid; !adopters.has(pid); pid = parents.get(pid) ?? 1) adopters.add(pid);
    const isStray = (pid: number, { pipes, listed }: Forking) =>
      !listed.has(pid) && pipesOf(pid).some(pipe => pipes.includes(pipe) && !spared.has(pipe));
    const strays = all.filter(
      ({ pid, parent, group }) =>
        adopters.has(parent) && groups.get(pid) !== group && gone.some(([, forker]) => isStray(pid, forker)),
    );
    for (const { pid, group } of strays) groups.set(pid, group);
    if (strays.length > 0) signalTrees(new Set(strays.map(({ pid }) => pid)), "SIGTERM", signalled, new Map());
    for (const [pid] of gone) forking.delete(pid);
  } catch {
    // Out of descriptors. The next look tries again.
  }
}

function signalTrees(
  pids: Set<number>,
  signal: NodeJS.Signals,
  { groups, forking, spared }: Signalled,
  again: Map<number, number>,
): void {
  const listed = new Set<number>();
  let [seenStopped, seenStoppedBefore] = [new Set<number>(), new Set<number>()];
  const send = (signal: NodeJS.Signals) => {
    for (const pid of pids) {
      try {
        process.kill(pid, signal);
      } catch {
        // It has exited.
      }
    }
  };
  try {
    // Stopped, they start nothing behind the back of the search. One that is in fork() finishes that first, so the
    // last search begins after all were seen stopped. The parent of a stopped vfork() child never is.
    for (let stopped = false, search = 0; search < MAX_SEARCHES; search++) {
      const [known, wereStopped] = [pids.size, stopped];
      send("SIGSTOP");
      stopped = true;
      [seenStopped, seenStoppedBefore] = [new Set(), seenStopped];
      for (const { pid, parent, group, state } of processes()) {
        listed.add(pid);
        if (!pids.has(pid) && !pids.has(parent) && again.get(pid) !== group) continue;
        pids.add(pid);
        groups.set(pid, group);
        if ("TtZ".includes(state)) seenStopped.add(pid);
        else stopped = false;
      }
      if (wereStopped && pids.size === known) break;
      stopped &&= !hasBusyThread(pids);
    }
    for (const pid of pids) {
      const { forks, heeds } = signalsOf(pid);
      if (heeds) for (const pipe of pipesOf(pid)) spared.add(pipe);
      else if (forks || !seenStoppedBefore.has(pid))
        forking.set(pid, forking.get(pid) ?? { pipes: pipesOf(pid), listed });
    }
  } finally {
    send(signal);
    send("SIGCONT");
  }
}
