"use on demand";
import { Ref } from "../../rust/core.ts";
import { setMode } from "../model/core/tty.ts";

/** Terminal size as reported by the tty (`struct winsize` on POSIX). */
export class Winsize implements Value {
  constructor(
    readonly row: u16,
    readonly col: u16,
  ) {}
}

export const enum Mode {
  Normal,
  Raw,
  Io,
}

/**
 * `tcsetattr` timing for `State.setMode`. `Drain` (`TCSADRAIN`, libuv's
 * behavior) waits for pending output before applying, which is right for a
 * real tty. A PTY master must use `Now` (`TCSANOW`): draining waits on the
 * slave's write lock, and a child blocked in `write()` holds that lock
 * until the master's owner (the very thread calling `setMode`) reads the
 * master, deadlocking both.
 */
export const enum SetAttrWhen {
  Drain,
  Now,
}

/**
 * Per-handle raw-mode state (libuv's `uv_tty_t` fields): the mode this handle
 * last applied plus the termios it captured when leaving `Mode.Normal`.
 * `#[repr(C)]` layout matches C++ `BunTTYState`.
 */
export class State implements Value {
  static new(): State {
    return new State();
  }
}

/**
 * RAII guard: sets `fd` to `Mode.Raw` on construction and restores
 * `Mode.Normal` on `Drop`.
 */
export class RawModeGuard implements Value {
  constructor(
    public fd: i32,
    public state: State,
  ) {}

  static new(fd: i32): Pinned<RawModeGuard> {
    "use inline";
    let state = State.new();
    const ref = new Ref<State>(state);
    setMode(ref, fd, Mode.Raw, SetAttrWhen.Drain);
    state = ref.value;
    return new RawModeGuard(fd, state);
  }

  drop(this: Pinned<RawModeGuard>): void {
    "use inline";
    const ref = new Ref<State>(this.state);
    setMode(ref, this.fd, Mode.Normal, SetAttrWhen.Drain);
    this.state = ref.value;
  }

  [Symbol.dispose](this: Pinned<RawModeGuard>): void {
    "use inline";
    this.drop();
  }
}
