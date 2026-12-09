"use on demand";
import { i64 } from "dough";
import { Kind } from "./max-buf.ts";
import { Flags } from "./posix-event-loop.ts";

/** Closed set of `Owner` kinds, which `__bun_run_io` matches on. */
export const enum PollTag {
  Null,
  FileSink,
  SubprocessStdinWriter,
  ShellStdinWriter,
  SecurityScanWriter,
  DnsResolver,
  Process,
  ShellIoWriter,
  TerminalWriter,
  MemoryPressure,
  FdPipe,
  SubprocessPipeReader,
  ShellPipeReader,
  ShellIoReader,
  FileReader,
  FileResponseStream,
  TerminalReader,
  Cron,
  FilterRunHandle,
  MultiRunPipeReader,
  TestParallelWorker,
  LifecycleScript,
  InstallGit,
  SecurityScanReader,
}

/** The receiver of an `IoEvent`. Safe to build: `setOwner` and `OwnedFilePoll.new` carry the contract. */
export class Owner implements Value {
  constructor(
    readonly tag: PollTag,
    /** Tells the two readers of one owner apart. */
    readonly kind: Kind,
    readonly ptr: unknown,
  ) {}

  static new(tag: PollTag, ptr: unknown): Owner {
    return Owner.withKind(tag, Kind.Stdout, ptr);
  }

  static withKind(tag: PollTag, kind: Kind, ptr: unknown): Owner {
    return new Owner(tag, kind, ptr);
  }
}

export const OWNER_NULL: Owner = Owner.new(PollTag.Null, null);

/** What a poll that fired tells its owner. */
export class IoEvent implements Value {
  constructor(
    readonly flags: u32,
    readonly sizeOrOffset: i64,
  ) {}

  isHup(): boolean {
    "use inline";
    return (this.flags & (1 << Flags.Hup)) !== 0;
  }
}
