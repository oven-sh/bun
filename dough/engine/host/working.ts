"use dough";
// What the thread of a Worker does.
import { atOnce, getenv, isPreserved, nanoseconds, pathOfProgram, whenResumed } from "dough";
import type { Port } from "dough";
import { isMainThread } from "node:worker_threads";
import { hangBell } from "../../bun/net/bell.ts";
import { openPollAtStart } from "../../bun/net/poller.ts";
import * as E from "../index.ts";
import type { Packet } from "../web/packet.ts";
import { builtin, failToRun, finish, furnish, installHost, tellBinding } from "./builtins.ts";
import { origin } from "./clocks.ts";
import { Holder, setParent } from "./lines.ts";

/** It is the same for all, and may be copied. */
export function getReady(): void {
  if (isMainThread) return;
  E.conventions.errorsOwnStacks = E.conventions.ignoresAttributes = E.conventions.goesByBun = true;
  E.installBuiltins(E.realm);
  furnish();
  for (const name of ["internal/workers", "internal/object-urls"]) builtin(name);
  if (isPreserved()) E.leaveBlank(), E.forgetSteps();
  whenResumed(() => void (getenv("DOUGH_TELL_IMAGE") !== undefined && console.error("The pattern is used")));
}

export function work(parent: Own<Port<Packet, Packet>>): void {
  const held = new Holder(parent);
  setParent(held);
  installHost([pathOfProgram()]);
  tellBinding();
  E.attempt(
    () => {
      const begin = E.getV(builtin("internal/workers"), "begin");
      // It has no descriptor before it has its orders.
      held.view()?.wait();
      if (held.view()?.isOver !== false) return;
      origin.at = nanoseconds();
      E.call1(begin, undefined, atOnce(() => openPollAtStart() || hangBell()));
    },
    failToRun,
  );
  finish();
}
