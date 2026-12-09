"use on demand";
import { unreachable } from "../../rust/core.ts";
import { runAndFinish } from "../model/threading/thread-pool.ts";

/**
 * A Task represents the unit of Work / Job / Execution that the ThreadPool schedules.
 * The user provides a `callback` which is invoked when the *Task can run on a thread.
 */
export class Task implements Value {
  owner: unknown = null;

  constructor(public callback: (a: Pinned<Task> | null) => void) {}

  moved(): Task {
    return new Task(this.callback);
  }

  /**
   * Placeholder for fields where the callback is installed later
   * (e.g. by `Batch.fromOwned`). The
   * `unreachable` callback panics if scheduled un-initialized.
   */
  static default(): Pinned<Task> {
    "use inline";
    // Body has no unsafe op; a safe fn item coerces to the `callback`
    // field's unsafe-fn-pointer type, so the keyword adds nothing here.
    return new Task(unreachableCb);
  }
}

/**
 * A `Task` that counts itself out of a caller-owned `WaitGroup` when it finishes, so a
 * caller can schedule a batch on a shared pool and wait for *that batch* — not for the pool
 * to go idle, which on the runtime pool means waiting for every unrelated fs/crypto/etc.
 * task too (unboundedly, if one of them blocks). Embed this where you would embed `Task`
 * (it is `repr(C)` with `task` first, so a `*mut Task` handed to `run` is also the
 * `*mut CountedTask` and container-of over the embedding field still works), schedule
 * `&raw mut outer.counted.task` — a raw place projection through the *outer* struct, so the
 * callback's container-of keeps provenance over its sibling fields — then `wait()` on the group.
 */
export class CountedTask {
  owner: unknown = null;

  constructor(
    readonly task: Inline<Pinned<Task>>,
    readonly run: (a: Pinned<Task> | null) => void,
  ) {}

  /**
   * `group` must count this task before it runs and outlive its completion (`WaitGroup::wait()`
   * returning is that completion).
   */
  static new(run: (a: Pinned<Task> | null) => void): CountedTask {
    return new CountedTask(new Task(runAndFinish), run);
  }
}

function unreachableCb(given: Pinned<Task> | null): void {
  unreachable();
}

const DEFAULT: u32 = 4 * 0x400 * 0x400;
export const DEFAULT_THREAD_STACK_SIZE: u32 = DEFAULT;

// From src/threading/ThreadPool.rs:
// This file contains code derived from the following source:
//   https://github.com/kprotty/zap/blob/blog/src/thread_pool.zig
//
// That code is covered by the following copyright and license notice:
//   MIT License
//
//   Copyright (c) 2021 kprotty
//
//   Permission is hereby granted, free of charge, to any person obtaining a copy
//   of this software and associated documentation files (the "Software"), to deal
//   in the Software without restriction, including without limitation the rights
//   to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//   copies of the Software, and to permit persons to whom the Software is
//   furnished to do so, subject to the following conditions:
//
//   The above copyright notice and this permission notice shall be included in all
//   copies or substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//   IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//   FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//   AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//   SOFTWARE.
