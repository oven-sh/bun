// From ShellExecEnv in interpreter.rs
import { Descriptor } from "dough";
import { duplicate, E, Failure, join, O, openAt, withoutTrailingSlash } from "./paths.ts";

const MAX_CWD_BYTES = 4096;

/** Those that have been made from each other have the same table, until they change. */
export class Variables {
  constructor(
    public all: Gc<Map<string, string>> = new Map<string, string>(),
    private isShared: boolean = false,
  ) {}

  copy(): Variables {
    this.isShared = true;
    return new Variables(this.all, true);
  }

  set(name: string, value: string): void {
    if (this.isShared) this.all = new Map(this.all);
    this.isShared = false;
    this.all.set(name, value);
  }
}

/** Of a pipeline */
export class Member {
  isInterrupted = false;
}

export class Env {
  readonly forCommand = new Map<string, string>();
  member: Member | null = null;

  constructor(
    readonly local: Variables,
    readonly exported: Variables,
    public previousCwd: string,
    public cwd: string,
    private directory: Descriptor | null,
  ) {}

  get fd(): View<Descriptor> {
    return this.directory!;
  }

  get(name: string): string {
    return this.local.all.get(name) ?? this.exported.all.get(name) ?? "";
  }

  forSubshell(): Env | Failure {
    const fd = duplicate(this.fd.number);
    if (typeof fd === "number") return new Failure(0 - fd, "", "fcntl");
    const env = new Env(this.local.copy(), this.exported.copy(), this.previousCwd, this.cwd, fd);
    env.member = this.member;
    return env;
  }

  changeCwd(to: string, isFirst: boolean = false): Failure | null {
    const cwd = to.startsWith("/") ? to : withoutTrailingSlash(join(this.cwd, to));
    if (cwd.length >= MAX_CWD_BYTES) return new Failure(E.NAMETOOLONG, "", "chdir");
    const fd = openAt(this.fd, cwd, O.DIRECTORY);
    if (typeof fd === "number") return new Failure(0 - fd, cwd);
    const old = this.directory;
    this.directory = fd;
    old?.[Symbol.dispose]();
    this.previousCwd = this.cwd;
    this.cwd = cwd;
    if (!isFirst) this.exported.set("OLDPWD", this.previousCwd);
    this.exported.set("PWD", cwd);
    return null;
  }

  close(): void {
    const fd = this.directory;
    this.directory = null;
    fd?.[Symbol.dispose]();
  }
}
