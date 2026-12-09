"use on demand";
import { zeros } from "../../rust/buf.ts";
import { type Bytes, bytesOf, kept } from "../../rust/bytes.ts";
import { Ref, failureOf } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { saturatingSubU64 } from "../../rust/integers.ts";
import { nanoseconds } from "../../rust/system.ts";
import { Wide } from "../../rust/wide.ts";
import { copyOver, u64, wrapU64 } from "dough";
import { bunSysIsatty } from "../ahead.ts";
import { bufPrintLen } from "../bun-alloc/index.ts";
import { ThrownErrorError } from "./error.ts";
import { INITIAL_DELAY_NS, NodeId, Unit } from "./global.ts";
import { type File, fileStderr, fileWrite, fileWriteFmt } from "./output.ts";
import { truncateToCharBoundary } from "./string/immutable.ts";
import type { Winsize } from "./tty.ts";
import { NS_PER_MS } from "./util.ts";
import type { Instant } from "../model/std/time.ts";
import { bunSysTtyWinsize } from "../model/sys.ts";

/**
 * Whether ANSI escape codes are supported — on unix this is `isatty()`;
 * on Windows it requires `ENABLE_VIRTUAL_TERMINAL_PROCESSING` (set by
 * `Output.Source.init`). We route through `__bun_sys_isatty` so the platform check
 * lives in `bun_sys`.
 */
function fileSupportsAnsiEscapeCodes(self: File): boolean {
  "use inline";
  // Query the live console
  // mode for ENABLE_VIRTUAL_TERMINAL_PROCESSING — a *capability*
  // check. Do NOT proxy through ENABLE_ANSI_COLORS_STDERR: that is a
  // color-*preference* flag (NO_COLOR/FORCE_COLOR/tty) and never
  // inspects whether SetConsoleMode(VT) actually succeeded, so it
  // would pick the wrong branch in `Progress.start` on legacy
  // conhost (emit raw escapes) or under NO_COLOR on a VT terminal
  // (force the SetConsoleCursorPosition path).
  return bunSysIsatty(self);
}

export function fileWinsize(self: File): Winsize | null {
  return bunSysTtyWinsize(self);
}

export class Progress implements Value {
  constructor(
    /**
     * `null` if the current node (and its children) should
     * not print on update()
     */
    public terminal: File | null,
    /** Whether the terminal supports ANSI escape codes. */
    public supportsAnsiEscapeCodes: boolean,
    /** Indexed by `NodeId`. */
    readonly nodes: Inline<Lasting<Pinned<Node>[]>, 4>,
    /** The child that is shown after the root. */
    public recentlyUpdatedChild: NodeId | null,
    /**
     * Keeps track of how much time has passed since the beginning.
     * Used to compare with `INITIAL_DELAY_NS` and `refreshRateNs`.
     */
    public timer: Instant | null,
    /**
     * When the previous refresh was written to the terminal.
     * Used to compare with `refreshRateNs`.
     */
    public prevRefreshTimestamp: u64,
    /** How many nanoseconds between writing updates to the terminal. */
    public refreshRateNs: u64,
    public done: boolean,
    /**
     * Keeps track of how many columns in the terminal have been output, so that
     * we can move the cursor back later.
     */
    public columnsWritten: usize,
  ) {}

  become(this: Pinned<Progress>, other: Progress): void {
    this.terminal = other.terminal;
    this.supportsAnsiEscapeCodes = other.supportsAnsiEscapeCodes;
    copyOver(this.nodes, 0, other.nodes);
    this.recentlyUpdatedChild = other.recentlyUpdatedChild;
    this.timer = other.timer;
    this.prevRefreshTimestamp = other.prevRefreshTimestamp;
    this.refreshRateNs = other.refreshRateNs;
    this.done = other.done;
    this.columnsWritten = other.columnsWritten;
  }

  static default(): Pinned<Progress> {
    const node: [Pinned<Node>, Pinned<Node>, Pinned<Node>, Pinned<Node>] = [Node.default(), Node.default(), Node.default(), Node.default()];
    return new Progress(
      /* terminal */ null,
      /* supportsAnsiEscapeCodes */ false,
      [node[0], node[1], node[2], node[3]],
      /* recentlyUpdatedChild */ null,
      /* timer */ null,
      /* prevRefreshTimestamp */ 0n,
      /* refreshRateNs */ 50n * NS_PER_MS,
      /* done */ true,
      /* columnsWritten */ 0,
    );
  }

  /**
   * Start the root node. Call `end` when done.
   * `estimatedTotalItems` value of 0 means unknown.
   */
  start(this: Pinned<Progress>, name: Bytes, estimatedTotalItems: usize): void {
    const stderr = fileStderr();
    this.terminal = null as i32 | null;
    if (fileSupportsAnsiEscapeCodes(stderr)) {
      this.terminal = stderr;
      this.supportsAnsiEscapeCodes = true;
    } else {
      // we are in a "dumb" terminal like in acme or writing to a file
      this.terminal = stderr;
    }
    this.root().start(name, estimatedTotalItems);
    this.recentlyUpdatedChild = null;
    this.columnsWritten = 0;
    this.prevRefreshTimestamp = 0n;
    this.timer = nanoseconds(true);
    this.done = false;
  }

  /** `child` is shown after its first `activate` or `completeOne`. */
  startChild(this: Pinned<Progress>, child: NodeId, name: Bytes, estimatedTotalItems: usize): void {
    "use inline";
    this.node(child).start(name, estimatedTotalItems);
  }

  node(this: Pinned<Progress>, id: NodeId): Pinned<Node> {
    return this.nodes[id];
  }

  root(this: Pinned<Progress>): Pinned<Node> {
    return this.node(NodeId.Root);
  }

  completeOne(this: Pinned<Progress>, id: NodeId): void {
    "use inline";
    if (id !== NodeId.Root) this.recentlyUpdatedChild = id as NodeId | null;
    const result = this.node(id);
    result.completedItems += 1;
    this.maybeRefresh();
  }

  /** Finish the root node. */
  end(this: Pinned<Progress>): void {
    "use inline";
    this.maybeRefresh();
    this.done = true;
    this.refresh();
  }

  endChild(this: Pinned<Progress>, child: NodeId): void {
    this.maybeRefresh();
    if (this.recentlyUpdatedChild === child) this.recentlyUpdatedChild = null as NodeId | null;
    this.completeOne(NodeId.Root);
  }

  /** This node is actively being worked on. */
  activate(this: Pinned<Progress>, id: NodeId): void {
    "use inline";
    if (id !== NodeId.Root) {
      this.recentlyUpdatedChild = id as NodeId | null;
      this.maybeRefresh();
    }
  }

  /** Updates the terminal if enough time has passed since last update. */
  maybeRefresh(this: Pinned<Progress>): void {
    const timer = this.timer;
    if (timer === null) return;
    const now: u64 = new Wide(saturatingSubU64(nanoseconds(true), timer), 0n).low;
    if (now < INITIAL_DELAY_NS) return;
    // TODO I have observed this to happen sometimes. I think we need to follow Rust's
    // lead and guarantee monotonically increasing times in the std lib itself.
    if (now < this.prevRefreshTimestamp) return;
    if (wrapU64(now - this.prevRefreshTimestamp) < this.refreshRateNs) return;
    this.refresh();
  }

  clear(this: Pinned<Progress>, buf: Bytes, endPtr: Ref<usize>): void {
    const file = this.terminal;
    if (file === null) return;
    let end: usize = endPtr.value;
    if (this.columnsWritten > 0) {
      // restore the cursor position by moving the cursor
      // `columnsWritten` cells to the left, then clear the rest of the
      // line
      if (this.supportsAnsiEscapeCodes) {
        const more = bufPrintLen(buf.subarray(end, 100), `\u001b[${this.columnsWritten}D`)!;
        end += more;
        const more2 = bufPrintLen(buf.subarray(end, 100), "\u001b[0K")!;
        end += more2;
      } else {
        // stop trying to write to this file
        // stop trying to write to this file
        // stop trying to write to this file
        // stop trying to write to this file
        // we are in a "dumb" terminal like in acme or writing to a file
        buf[end] = 10;
        end++;
      }
      this.columnsWritten = 0;
    }
    endPtr.value = end;
  }

  /** Updates the terminal and resets `this.prevRefreshTimestamp`. */
  refresh(this: Pinned<Progress>): void {
    const file = this.terminal;
    if (file === null) return;
    const buf = zeros(100);
    let end: usize = 0;
    const ref = new Ref<usize>(end);
    this.clear(buf, ref);
    end = ref.value;
    if (!this.done) {
      let needEllipse: boolean = false;
      const all: Lasting<NodeId[]> = [NodeId.Root];
      const recentlyUpdatedChild = this.recentlyUpdatedChild;
      const nodeIds: Lasting<NodeId[]> = recentlyUpdatedChild !== null ? [recentlyUpdatedChild] : [];
      const count = 1 + nodeIds.length;
      for (let i = 0; i < count; i++) {
        const id = i < 1 ? all[i] : nodeIds[i - 1];
        const node = this.node(id);
        const name = kept(node.name);
        const name2 = name.subarray(0, node.nameLen);
        const { unit, estimatedTotalItems: eti, completedItems } = node;
        const currentItem = completedItems + 1;
        if (needEllipse) {
          const ref = new Ref<usize>(end);
          this.bufWrite(buf, ref, "... ");
          end = ref.value;
        }
        needEllipse = false;
        if (name2.length !== 0 || eti > 0) {
          if (name2.length !== 0) {
            const ref = new Ref<usize>(end);
            this.bufWrite(buf, ref, asUtf8(name2));
            end = ref.value;
            needEllipse = true;
          }
          if (eti > 0) {
            if (needEllipse) {
              const ref = new Ref<usize>(end);
              this.bufWrite(buf, ref, " ");
              end = ref.value;
            }
            switch (unit) {
              case Unit.None: {
                // Raw byte counts are printed until an IEC-units
                // (KiB/MiB) formatting helper lands.
                const ref = new Ref<usize>(end);
                this.bufWrite(buf, ref, `[${currentItem}/${eti}] `);
                end = ref.value;
                break;
              }
              case Unit.Files: {
                const ref = new Ref<usize>(end);
                this.bufWrite(buf, ref, `[${currentItem}/${eti} files] `);
                end = ref.value;
                break;
              }
              default: {
                const ref = new Ref<usize>(end);
                this.bufWrite(buf, ref, `[${currentItem}/${eti}] `);
                end = ref.value;
                break;
              }
            }
            needEllipse = false;
          } else if (completedItems !== 0) {
            if (needEllipse) {
              const ref = new Ref<usize>(end);
              this.bufWrite(buf, ref, " ");
              end = ref.value;
            }
            switch (unit) {
              case Unit.None: {
                // Raw byte counts; see the note above.
                const ref = new Ref<usize>(end);
                this.bufWrite(buf, ref, `[${currentItem}] `);
                end = ref.value;
                break;
              }
              case Unit.Files: {
                const ref = new Ref<usize>(end);
                this.bufWrite(buf, ref, `[${currentItem} files] `);
                end = ref.value;
                break;
              }
              default: {
                const ref = new Ref<usize>(end);
                this.bufWrite(buf, ref, `[${currentItem}] `);
                end = ref.value;
                break;
              }
            }
            needEllipse = false;
          }
        }
      }
      if (needEllipse) {
        const ref = new Ref<usize>(end);
        this.bufWrite(buf, ref, "... ");
        end = ref.value;
      }
    }
    // stop trying to write to this file
    let result: usize | ThrownErrorError;
    try {
      result = fileWrite(file, buf.subarray(0, end));
    } catch (e) {
      if (!(e instanceof ThrownErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownErrorError) this.terminal = null as i32 | null;
    const timer = this.timer;
    if (timer !== null) this.prevRefreshTimestamp = new Wide(saturatingSubU64(nanoseconds(true), timer), 0n).low;
  }

  log(this: Pinned<Progress>, args: string): void {
    const file = this.terminal;
    if (file === null) {
      failureOf(() => fileWriteFmt(fileStderr(), args), ThrownErrorError);
      return;
    }
    this.refresh();
    if (failureOf(() => fileWriteFmt(file, args), ThrownErrorError) instanceof ThrownErrorError) {
      this.terminal = null;
      return;
    }
    this.columnsWritten = 0;
  }

  bufWrite(this: Pinned<Progress>, buf: Bytes, end: Ref<usize>, args: string): void {
    let cursor = buf.subarray(end.value, 100);
    const before = cursor.length;
    const bytes = bytesOf(args);
    const fits = Math.min(bytes.length, cursor.length);
    cursor.set(bytes.subarray(0, fits));
    cursor = cursor.subarray(fits);
    if (fits === bytes.length) {
      const amt = before - cursor.length;
      end.value += amt;
      // error.NoSpaceLeft
      this.columnsWritten += amt;
      return;
    }
    this.columnsWritten += before;
    end.value = 100;
    const dstStart = 100 - SUFFIX.length;
    buf.set(SUFFIX, dstStart);
  }
}

/** Represents one unit of progress. */
export class Node implements Value {
  constructor(
    readonly name: Inline<Bytes, 128>,
    public nameLen: u8,
    public unit: Unit,
    /** 0 means unknown. */
    public estimatedTotalItems: usize,
    public completedItems: usize,
  ) {}

  static default(): Pinned<Node> {
    "use inline";
    return new Node(/* name */ new Uint8Array(128), /* nameLen */ 0, Unit.None, /* estimatedTotalItems */ 0, /* completedItems */ 0);
  }

  setName(this: Pinned<Node>, name: Bytes): void {
    "use inline";
    this.nameLen = 0;
    this.appendToName(name);
  }

  appendToName(this: Pinned<Node>, text: Bytes): void {
    const len = this.nameLen;
    const spare = this.name.subarray(len, 128);
    const text2 = truncateToCharBoundary(text, spare.length);
    const count = Math.min(spare.length, text2.length);
    for (let i = 0; i < count; i++) {
      const byte = text2[i];
      spare[i] = byte;
    }
    this.nameLen = (len + text2.length) & 255;
  }

  start(this: Pinned<Node>, name: Bytes, estimatedTotalItems: usize): void {
    "use inline";
    this.setName(name);
    this.unit = Unit.None;
    this.estimatedTotalItems = estimatedTotalItems;
    this.completedItems = 0;
  }
}

const SUFFIX: Bytes = bytesOf("... ");
