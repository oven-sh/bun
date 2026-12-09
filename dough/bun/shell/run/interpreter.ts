// From interpreter.rs and states/. What Rust keeps in the state of a node is where a function has got to.
import { dieOf, latin1, socketPair, sys } from "dough";
import { claim, KeepAlive, Possession } from "../../net/poller.ts";
import { bytesOf } from "../../rust/bytes.ts";
import { directoryNow } from "../../path/directory.ts";
import { messageOf } from "../../sys/messages.ts";
import { BinaryOp, CondExprOp, ExprTag, PipelineItemKind } from "../ast.ts";
import type { Assign, Binary, CondExpr, Expr, If, Pipeline, PipelineItem, Script, Stmt } from "../ast.ts";
import { Command } from "./command.ts";
import type { Process } from "./command.ts";
import { Env, Member, Variables } from "./env.ts";
import { Expansion } from "./expansion.ts";
import { Captured, File, FileKind, Foreign, goOn, IO, nextTurn, Out } from "./io.ts";
import { duplicate, Failure, O, open, S, statAt } from "./paths.ts";

export abstract class Host {
  constructor(readonly hasAllBuiltins: boolean) {}

  noteProcess(pid: i32, isRunning: boolean): void {}

  abstract executable(): string;
  /** For where the script has none */
  abstract path(): string;
  /** `$0` to `$9` */
  abstract argument(n: u8): string;
  abstract object(index: u32): Foreign;
  abstract error(message: string): unknown;
  abstract invalidArgument(message: string): unknown;
  abstract resolve(code: int, stdout: Own<Uint8Array>, stderr: Own<Uint8Array>): void;
  /** `reason` has been thrown: a `Failure`, or something of the host's */
  abstract reject(reason: unknown): void;
}

/** It is left to the processes that are running. */
export const ctrlC = { children: 0, isReceived: false };

export function hearCtrlC(): void {
  if (ctrlC.children === 0) dieOf(2, sys.processNumber());
  ctrlC.isReceived = true;
}

/** A process has died of it. That cuts a member of a pipeline short, and ends all else. */
export function interrupt(env: Env): void {
  if (env.member === null) return dieOf(2, sys.processNumber());
  env.member.isInterrupted = true;
}

function copyOf(fd: i32): File {
  const made = duplicate(fd);
  if (typeof made === "number") throw new Failure(0 - made, "", "fcntl");
  return File.of(made);
}

export class Interpreter implements Alone {
  hasFailed = false;
  readonly processes = new Set<Process>();
  private readonly keep = new KeepAlive();
  private claim: Possession | null = null;
  private readonly env: Env;
  private readonly stdout = new Captured();
  private readonly stderr = new Captured();
  private readonly files: File[] = [];
  private io = new IO(null, new Out(null, this.stdout), new Out(null, this.stderr));

  /** It throws a `Failure`. */
  constructor(
    readonly host: Host,
    private readonly script: Script,
    exported: Variables,
    cwd: string | null,
    private readonly isCaptured: boolean,
  ) {
    const here = latin1(directoryNow());
    if (here === "") throw new Failure(2, "", "getcwd");
    const fd = open(here, O.DIRECTORY);
    if (typeof fd === "number") throw new Failure(0 - fd, here);
    this.env = new Env(new Variables(), exported, here, here, fd);
    const failure = cwd === null ? null : this.env.changeCwd(cwd, true);
    if (failure === null) return;
    this.env.close();
    throw failure;
  }

  run(isQuiet: boolean): void {
    try {
      for (let fd = 0; fd < (isQuiet ? 1 : 3); fd++) this.files.push(copyOf(fd));
    } catch (e) {
      this.release();
      throw e;
    }
    const out = (fd: int, captured: Captured): Out =>
      isQuiet ? new Out(null, captured) : new Out(this.files[fd], this.isCaptured ? captured : null);
    this.io = new IO(this.files[0], out(1, this.stdout), out(2, this.stderr));
    this.keep.set(true);
    this.claim = claim(() => this.stop());
    this.hasFailed = this.claim?.isForsaken === true;
    this.runToEnd();
    goOn();
  }

  private release(): void {
    this.keep.set(false);
    this.claim?.delist();
    for (const file of this.files) file.close();
    this.env.close();
  }

  private async runToEnd(): Promise<void> {
    const code = await this.statements(this.script.stmts, this.env, this.io);
    this.release();
    if (!this.hasFailed) this.host.resolve(code, this.stdout.take(), this.stderr.take());
  }

  private stop(): void {
    this.hasFailed = true;
    for (const process of this.processes) process.kill();
  }

  private goesOn(env: Env): boolean {
    return !this.hasFailed && env.member?.isInterrupted !== true;
  }

  fail(reason: unknown): 1 {
    const isFirst = !this.hasFailed;
    this.stop();
    if (isFirst) this.host.reject(reason);
    return 1;
  }

  /** The exit code and the output */
  async capture(script: Script, parent: Env): Promise<[int, string]> {
    const env = parent.forSubshell();
    if (env instanceof Failure) return [this.fail(env), ""];
    const output = new Captured();
    const stderr = this.io.stderr.file === null ? new Out(null, null) : this.io.stderr;
    const code = await this.statements(script.stmts, env, new IO(this.io.stdin, new Out(null, output), stderr));
    env.close();
    return [code, latin1(output.bytes.view())];
  }

  private async statements(all: Gc<Stmt[]>, env: Env, io: IO): Promise<int> {
    // However deep they are nested, the stack is not.
    await null;
    let code = 0;
    for (let i = 0; i < all.length && this.goesOn(env); i++) {
      const exprs = all[i].exprs;
      code = 0;
      for (let k = 0; k < exprs.length && this.goesOn(env); k++) code = await this.expression(exprs[k], env, io);
    }
    return code;
  }

  private expression(e: Expr, env: Env, io: IO): Promise<int> {
    switch (e.kind) {
      case ExprTag.Cmd:
        return new Command(this, e.value, env, io).run();
      case ExprTag.Binary:
        return this.binary(e.value, env, io);
      case ExprTag.Pipeline:
        return this.pipeline(e.value, env, io);
      case ExprTag.Assign:
        return this.assign(e.value, env, false);
      case ExprTag.If:
        return this.ifClause(e.value, env, io);
      case ExprTag.CondExpr:
        return this.condition(e.value, env, io);
      case ExprTag.Subshell:
        return this.subshell(e.value.script, env, io);
      case ExprTag.Async:
        return this.expression(e.value[0], env, io);
    }
  }

  private async subshell(script: Script, parent: Env, io: IO): Promise<int> {
    const env = parent.forSubshell();
    if (env instanceof Failure) return this.fail(env);
    const code = await this.statements(script.stmts, env, io);
    env.close();
    return code;
  }

  private async binary(last: Binary, env: Env, io: IO): Promise<int> {
    const chain: Binary[] = [last];
    for (let left = last.left; left.kind === ExprTag.Binary; left = left.value.left) chain.push(left.value);
    let code = await this.expression(chain[chain.length - 1].left, env, io);
    for (let b = chain.pop(); b !== undefined && this.goesOn(env); b = chain.pop()) {
      if ((code === 0) === (b.op === BinaryOp.And)) code = await this.expression(b.right, env, io);
    }
    return code;
  }

  async assign(all: Gc<Assign[]>, env: Env, isForCommand: boolean): Promise<int> {
    for (let i = 0; i < all.length; i++) {
      const value = new Expansion(this, env, true);
      if (!value.atOnce(all[i].value)) await value.run(all[i].value, true);
      if (value.error !== null || this.hasFailed) return 1;
      if (isForCommand) env.forCommand.set(latin1(all[i].label), value.words.join(" "));
      else env.local.set(latin1(all[i].label), value.words.join(" "));
    }
    return 0;
  }

  private async ifClause(node: If, env: Env, io: IO): Promise<int> {
    if ((await this.statements(node.cond.slice(), env, io)) === 0) return await this.statements(node.then.slice(), env, io);
    let at = 0;
    for (; at + 1 < node.elseParts.length && this.goesOn(env); at += 2) {
      const code = await this.statements(node.elseParts[at].slice(), env, io);
      if (code === 0) return await this.statements(node.elseParts[at + 1].slice(), env, io);
    }
    return at < node.elseParts.length ? await this.statements(node.elseParts[at].slice(), env, io) : 0;
  }

  private async condition(node: CondExpr, env: Env, io: IO): Promise<int> {
    const args: string[] = [];
    for (let i = 0; i < node.args.value.length; i++) {
      const arg = new Expansion(this, env, false);
      if (!arg.atOnce(node.args.value[i])) await arg.run(node.args.value[i], false);
      if (this.hasFailed) return 1;
      if (arg.error !== null) return (await io.stderr.write(bytesOf(arg.error))) || 1;
      args.push(arg.words.join(""));
    }
    switch (node.op) {
      case CondExprOp.DashZ:
        return args[0] === "" ? 0 : 1;
      case CondExprOp.DashN:
        return args[0] !== "" ? 0 : 1;
      case CondExprOp.EqEq:
        return args[0] === args[1] ? 0 : 1;
      case CondExprOp.NotEq:
        return args[0] !== args[1] ? 0 : 1;
    }
    if (args[0] === "") return 1;
    await nextTurn();
    const about = statAt(env.fd, args[0]);
    const wanted = node.op === CondExprOp.DashF ? S.IFREG : node.op === CondExprOp.DashD ? S.IFDIR : S.IFCHR;
    return typeof about !== "number" && about.is(wanted) ? 0 : 1;
  }

  private pipelineItem(item: PipelineItem, env: Env, io: IO): Promise<int> {
    switch (item.kind) {
      case PipelineItemKind.Cmd:
        return new Command(this, item.value, env, io).run();
      case PipelineItemKind.Subshell:
        return this.statements(item.value.script.stmts, env, io);
      case PipelineItemKind.If:
        return this.ifClause(item.value, env, io);
      case PipelineItemKind.CondExpr:
        return this.condition(item.value, env, io);
      case PipelineItemKind.Assigns:
        return Promise.resolve<int>(0);
    }
  }

  private async stage(item: PipelineItem, env: Env, io: IO, from: File | null, to: File | null): Promise<int> {
    const code = this.hasFailed ? 1 : await this.pipelineItem(item, env, io);
    from?.close();
    to?.close();
    env.close();
    return code;
  }

  private async pipeline(node: Pipeline, parent: Env, io: IO): Promise<int> {
    const items = node.items.filter(item => item.kind !== PipelineItemKind.Assigns);
    const ends: File[] = [];
    const envs: Env[] = [];
    let errno = 0;
    for (let i = 0; i + 1 < items.length && errno === 0; i++) {
      const pair = socketPair(1);
      if (typeof pair === "number") errno = 0 - pair;
      else {
        const [read, write] = pair;
        ends.push(new File(read, FileKind.Socket));
        ends.push(new File(write, FileKind.Socket));
      }
    }
    for (let i = 0; i < items.length && errno === 0; i++) {
      const env = parent.forSubshell();
      if (env instanceof Failure) errno = env.errno;
      else envs.push(env);
    }
    if (errno !== 0) {
      for (const end of ends) end.close();
      for (const env of envs) env.close();
      await io.stderr.write(bytesOf("bun: " + messageOf(errno) + "\n"));
      return 1;
    }
    const running: Promise<int>[] = [];
    for (let i = 0; i < items.length; i++) {
      const from = i > 0 ? ends[2 * i - 2] : null;
      const to = i + 1 < items.length ? ends[2 * i + 1] : null;
      const itsIO = new IO(from ?? io.stdin, to === null ? io.stdout : new Out(to, null), io.stderr);
      envs[i].member = new Member();
      running.push(this.stage(items[i], envs[i], itsIO, from, to));
    }
    let code = 0;
    for (let i = 0; i < running.length; i++) code = await running[i];
    if (envs.at(-1)?.member?.isInterrupted === true) interrupt(parent);
    return items.length >= 2 ? code : 0;
  }
}
