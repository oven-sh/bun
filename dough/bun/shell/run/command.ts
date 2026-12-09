// From states/Cmd.rs, Builtin.rs and subproc.rs
import { Descriptor, latin1, Launch, socketPair, sys } from "dough";
import { Ready } from "../../net/poller.ts";
import { bytesOf, isText, needRoomFor, NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { messageOf } from "../../sys/messages.ts";
import { Offspring } from "../../sys/offspring.ts";
import { which } from "../../which/which.ts";
import { AtomKind, RedirectKind, Redirects, SimpleAtomKind } from "../ast.ts";
import type { Atom, Cmd } from "../ast.ts";
import { isValidVarNameAscii } from "../chars.ts";
import { Builtin, isBuiltin } from "./builtin.ts";
import type { Env } from "./env.ts";
import { Expansion } from "./expansion.ts";
import { ctrlC, interrupt } from "./interpreter.ts";
import type { Host, Interpreter } from "./interpreter.ts";
import { Awaited, File, FileKind, Foreign, ForeignKind, IO, letBlock, Out, Rooms } from "./io.ts";
import { Failure, O, open, openAt } from "./paths.ts";

export class Process extends Awaited {
  constructor(
    fd: Own<Descriptor>,
    private readonly child: Offspring,
    private readonly host: Host,
  ) {
    super(fd);
    host.noteProcess(this.child.pid, true);
  }

  hasDiedOfCtrlC = false;

  async exitCode(): Promise<int> {
    for (let isOver = false; !isOver; ) {
      const errno = await this.until(Ready.ToRead);
      const fd = this.descriptor();
      if (errno !== 0 || fd === null) this.child.putDown(0 - errno);
      isOver = errno !== 0 || fd === null || this.child.hasEnded(fd);
    }
    this.forget();
    if (this.child.trouble < 0) return 1;
    const signal = this.child.status[0] & 127;
    this.hasDiedOfCtrlC = ctrlC.isReceived && signal === 2;
    return signal === 0 ? (this.child.status[0] >> 8) & 255 : 128 + signal;
  }

  private forget(): void {
    this.host.noteProcess(this.child.pid, false);
    ctrlC.children--;
  }

  putDown(): void {
    this.child.putDown(0);
    this.forget();
    this.close();
  }

  kill(signal: u8 = 9): void {
    this.child.signal(signal);
  }
}

/** What one of the three descriptors of a process is going to be. */
class Stdio {
  /** `/dev/null` if it is -1 in the end */
  fd: i32 = -1;
  /** What we write to it */
  input: Bytes = NOTHING;
  /** Where we put what we read from it */
  output: Out | null = null;
  sameAs = -1;
  ours: File | null = null;
  /** The loop counts on what it is like. */
  isInUse = false;

  static of(out: Out): Stdio {
    const stdio = new Stdio();
    if (out.captured !== null || out.file === null) stdio.output = out;
    else stdio.fd = out.file.number;
    return stdio;
  }

  static at(fd: i32, isInUse: boolean = false): Stdio {
    const stdio = new Stdio();
    stdio.fd = fd;
    stdio.isInUse = isInUse;
    return stdio;
  }
}

async function feed(to: File, bytes: Bytes): Promise<int> {
  await to.write(bytes, null);
  to.close();
  return 0;
}

/** What is captured is added at the end, in one piece. */
async function drain(from: File, to: Out, isCaptured: boolean, writer: Process): Promise<int> {
  const pieces: Bytes[] = [], rest = new Rooms(), isOnlyKept = to.file === null && to.captured !== null;
  let total = 0;
  let errno = from.expect(Ready.ToRead);
  while (errno === 0) {
    const read = await from.read(isOnlyKept && total >= 65536 ? rest : null);
    if (typeof read === "number") errno = read;
    else if (read.length === 0) break;
    else if (to.file === null && to.captured === null) to.writeToMemory(read);
    else {
      needRoomFor((total += read.length));
      pieces.push(read);
      if (to.file !== null) errno = await to.file.write(read, null);
    }
  }
  // Who is waiting for room in a socket does not get the signal when it is closed.
  if (errno !== 0) writer.kill(13);
  from.discardInput();
  from.close();
  if (!isCaptured || to.captured === null) return errno;
  to.captured.bytes.reserve(total + rest.total);
  for (const piece of pieces) to.captured.bytes.add(piece);
  rest.moveTo(to.captured.bytes);
  return errno;
}

function isAssignment(atom: Atom): boolean {
  const first = atom.kind === AtomKind.Simple ? atom.value : atom.value.atoms.at(0);
  if (first === undefined || first.kind !== SimpleAtomKind.Text) return false;
  const at = first.value.indexOf(0x3d);
  return at >= 0 && isValidVarNameAscii(first.value.subarray(0, at));
}

const isSubstitution = (atom: Atom): boolean => atom.kind === AtomKind.Simple && atom.value.kind === SimpleAtomKind.CmdSubst;

function isExport(atom: Atom): boolean {
  return atom.kind === AtomKind.Simple && atom.value.kind === SimpleAtomKind.Text && isText(atom.value.value, "export");
}

export class Command {
  private readonly args: string[] = [];
  private redirectionFile = "";
  private object: Foreign | null = null;
  /** Until a builtin has ended, or a process has been started */
  private readonly opened: File[] = [];

  constructor(
    private readonly shell: Interpreter,
    private readonly node: Cmd,
    private readonly env: Env,
    private readonly io: IO,
  ) {}

  async run(): Promise<int> {
    try {
      return await this.expandAndRun();
    } catch (e) {
      return this.shell.fail(e);
    } finally {
      for (const file of this.opened) file.close();
      this.object?.release();
    }
  }

  private async complain(message: string): Promise<int> {
    const errno = await this.io.stderr.write(bytesOf(message));
    if (errno !== 0) throw new Failure(errno, "", "write");
    return 1;
  }

  private async expandAndRun(): Promise<int> {
    const { assigns, nameAndArgs, redirectFile } = this.node;
    if (this.shell.hasFailed || (assigns.length > 0 && (await this.shell.assign(assigns, this.env, true)) !== 0)) return 1;
    if (redirectFile !== null && redirectFile.kind === RedirectKind.Atom) {
      const file = new Expansion(this.shell, this.env, false);
      await file.run(redirectFile.value, false);
      if (file.error !== null) return await this.complain(file.error);
      if (file.words.length === 1) this.redirectionFile = file.words[0];
    }
    let code: int | null = null;
    for (let i = 0; i < nameAndArgs.length && !this.shell.hasFailed; i++) {
      const arg = new Expansion(this.shell, this.env, i > 0 && isExport(nameAndArgs[0]) && isAssignment(nameAndArgs[i]));
      if (!arg.atOnce(nameAndArgs[i])) await arg.run(nameAndArgs[i], false);
      if (arg.error !== null) return await this.complain(arg.error);
      if (nameAndArgs.length === 1 && isSubstitution(nameAndArgs[0])) code = arg.exitCode;
      if (arg.words.length > 1 || arg.words[0] !== "" || arg.hasQuotedEmpty) for (const word of arg.words) this.args.push(word);
    }
    if (this.shell.hasFailed) return 1;
    if (this.args.length === 0 || this.args[0] === "") return code ?? 0;
    if (!isBuiltin(this.args[0], this.shell.host.hasAllBuiltins)) return await this.runProgram(code);
    const io = this.builtinIO();
    if (typeof io === "string") return await this.complain(io);
    return await new Builtin(this.args[0], this.args.slice(1), this.env, io).run();
  }

  private redirects(what: Redirects): boolean {
    return (this.node.redirect & what) !== 0;
  }

  private keep(path: string, flags: u32): File | int {
    const fd = openAt(this.env.fd, path, flags, 0o666);
    if (typeof fd === "number") return fd;
    const file = File.of(fd);
    this.opened.push(file);
    return file;
  }

  /** The file, or what to complain about */
  private openRedirection(): File | string {
    if (this.redirectionFile === "") return "bun: ambiguous redirect: at `" + this.args[0] + "`\n";
    const toWrite = O.WRONLY | O.CREAT | (this.redirects(Redirects.APPEND) ? O.APPEND : O.TRUNC);
    const file = this.keep(this.redirectionFile, this.redirects(Redirects.STDIN) ? 0 : toWrite);
    return typeof file === "number" ? "bun: " + messageOf(0 - file) + ": " + this.redirectionFile : file;
  }

  private builtinIOWith(object: Foreign): IO {
    const toStdout = this.redirects(Redirects.STDOUT);
    const toStderr = this.redirects(Redirects.STDERR);
    const isBuffer = object.kind === ForeignKind.Buffer;
    if ((toStdout || toStderr) && !isBuffer && (object.kind === ForeignKind.Response || !object.isFile)) {
      throw this.shell.host.error("Cannot redirect stdout/stderr to an immutable blob. Expected a file");
    }
    const out = (): Out => new Out(null, null, isBuffer ? object : null);
    const stdout = toStdout ? out() : this.io.stdout;
    const stderr = toStderr ? out() : this.io.stderr;
    return this.redirects(Redirects.STDIN) ? new IO(null, stdout, stderr, object.contents()) : new IO(this.io.stdin, stdout, stderr);
  }

  private builtinIO(): IO | string {
    const { stdin, stdout, stderr } = this.io;
    const to = this.node.redirectFile;
    if (to === null) {
      if (!this.redirects(Redirects.DUPLICATE_OUT)) return this.io;
      return this.redirects(Redirects.STDOUT) ? new IO(stdin, stdout, stdout) : new IO(stdin, stderr, stderr);
    }
    if (to.kind === RedirectKind.JsBuf) return this.builtinIOWith((this.object = this.shell.host.object(to.value.idx)));
    const file = this.openRedirection();
    if (typeof file === "string") return file;
    if (this.redirects(Redirects.STDIN)) return new IO(file, stdout, stderr);
    const out = new Out(file, null);
    return new IO(stdin, this.redirects(Redirects.STDOUT) ? out : stdout, this.redirects(Redirects.STDERR) ? out : stderr);
  }

  private stdioOfBlob(blob: Foreign, i: int): Stdio {
    if (blob.fd >= 0) return Stdio.at(blob.fd, Descriptor.isOwned(blob.fd));
    if (blob.path !== "") {
      const file = this.keep(blob.path, i === 0 ? 0 : O.WRONLY | O.CREAT);
      if (typeof file === "number") throw new Failure(0 - file, blob.path);
      return Stdio.at(file.number);
    }
    if (i !== 0) throw this.shell.host.invalidArgument("Blobs are immutable, and cannot be used for stdout/stderr");
    const stdio = new Stdio();
    stdio.input = blob.contents();
    return stdio;
  }

  /** What to complain about, if anything */
  private redirect(stdio: Stdio[]): string | null {
    const to = this.node.redirectFile;
    const both = this.redirects(Redirects.DUPLICATE_OUT);
    const wanted = [this.redirects(Redirects.STDIN), this.redirects(Redirects.STDOUT), this.redirects(Redirects.STDERR)];
    if (to === null) {
      if (both && wanted[1]) stdio[2].sameAs = 1;
      if (both && wanted[2]) stdio[1].sameAs = 2;
      return null;
    }
    if (to.kind === RedirectKind.Atom) {
      const file = this.openRedirection();
      if (typeof file === "string") return file;
      for (let i = 0; i < 3; i++) if (wanted[i] || (both && i > 0)) stdio[i] = Stdio.at(file.number);
      return null;
    }
    const object = (this.object = this.shell.host.object(to.value.idx));
    if (object.kind !== ForeignKind.Buffer) {
      const only = object.kind === ForeignKind.Blob ? wanted.indexOf(true) : -1;
      for (let i = 0; i < 3; i++) if (wanted[i] && (only < 0 || only === i)) stdio[i] = this.stdioOfBlob(object, i);
      return null;
    }
    if (wanted[0]) stdio[0] = this.stdioOfBlob(object, 0);
    for (let i = 1; i < 3; i++) if (wanted[i] || both) stdio[i] = Stdio.of(new Out(null, null, object));
    return null;
  }

  /** Gives it the descriptor that it lacks, which is added to `theirs`. */
  private connect(stdio: Stdio, theirs: File[]): int {
    if (stdio.fd >= 0 && stdio.sameAs < 0 && !stdio.isInUse) letBlock(stdio.fd);
    if (stdio.fd >= 0 || stdio.sameAs >= 0) return 0;
    if (stdio.output === null && stdio.input.length === 0) {
      const nothing = open("/dev/null", O.RDWR);
      if (typeof nothing === "number") return nothing;
      theirs.push(new File(nothing, FileKind.Plain));
    } else {
      const pair = socketPair(1);
      if (typeof pair === "number") return pair;
      const [a, b] = pair;
      sys.shutdown(a, stdio.output === null ? 0 : 1);
      stdio.ours = new File(a, FileKind.Socket);
      theirs.push(new File(b, FileKind.Socket));
    }
    stdio.fd = theirs[theirs.length - 1].number;
    return 0;
  }

  private start(program: string, environment: string[], stdio: Stdio[]): Process | int {
    const theirs: File[] = [];
    let result = 0;
    for (const each of stdio) if (result === 0) result = this.connect(each, theirs);
    if (result === 0) {
      using plan = new Launch();
      for (const each of stdio) plan.share(each.sameAs >= 0 ? stdio[each.sameAs].fd : each.fd);
      result = plan.start(program, this.args, environment, this.env.cwd, { isDetached: false, user: -1, group: -1 }, true);
    }
    for (const file of theirs) file.close();
    for (const file of this.opened) file.close();
    const child = new Offspring(result | 0), fd = result < 0 ? result : child.herald();
    if (typeof fd !== "number") return ctrlC.children++, new Process(fd, child, this.shell.host);
    if (result > 0) child.putDown(fd);
    for (const each of stdio) each.ours?.close();
    return fd;
  }

  private isCaptured(what: Redirects): boolean {
    return this.redirects(what) === this.redirects(Redirects.DUPLICATE_OUT);
  }

  /** `known`: the exit code, if a substitution has set it */
  private async runProgram(known: int | null): Promise<int> {
    const { env, io, shell } = this;
    const environment: string[] = [];
    for (const [name, value] of env.exported.all) environment.push(name + "=" + value);
    for (const [name, value] of env.forCommand) environment.push(name + "=" + value);
    const name = this.args[0];
    const path = env.forCommand.get("PATH") ?? env.exported.all.get("PATH") ?? shell.host.path();
    const found = which(bytesOf(path), bytesOf(env.cwd), bytesOf(name));
    const program = found !== null ? latin1(found.view()) : name === "bun" || name === "bun-debug" ? shell.host.executable() : null;
    if (program === null) return await this.complain("bun: command not found: " + name + "\n");
    this.args[0] = program;
    const stdio = [Stdio.at(io.stdin?.number ?? -1), Stdio.of(io.stdout), Stdio.of(io.stderr)];
    const complaint = this.redirect(stdio);
    if (complaint !== null) return await this.complain(complaint);
    const process = this.start(program, environment, stdio);
    if (typeof process === "number") return await this.complain("bun: " + messageOf(0 - process) + ": " + program + "\n");
    const deaf = stdio[0].ours?.expect(Ready.ToWrite) ?? 0;
    if (deaf !== 0) {
      process.putDown();
      for (const each of stdio) each.ours?.close();
      return await this.complain("bun: " + messageOf(deaf) + ": \n");
    }
    shell.processes.add(process);
    const exited = process.exitCode();
    const streams: Promise<int>[] = [];
    for (let i = 0; i < 3; i++) {
      const { ours, input, output } = stdio[i];
      const isCaptured = this.isCaptured(i === 1 ? Redirects.STDOUT : Redirects.STDERR);
      if (ours !== null) streams.push(output === null ? feed(ours, input) : drain(ours, output, isCaptured, process));
    }
    let errno = 0;
    for (let i = 0; i < streams.length; i++) errno = (await streams[i]) || errno;
    if (errno !== 0 || (known !== null && streams.length > 0)) process.kill();
    const code = await exited;
    shell.processes.delete(process);
    process.close();
    if (process.hasDiedOfCtrlC) interrupt(env);
    else if (ctrlC.children === 0) ctrlC.isReceived = false;
    return errno || (known ?? code);
  }
}
