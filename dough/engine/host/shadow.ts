"use dough";
import { getenv } from "dough";
import { watchesNothingUrgent } from "../../bun/net/bell.ts";
import { imagination } from "../../bun/net/imagined.ts";
import { away, beforeWaiting, loop, Task } from "../../bun/net/poller.ts";
import { goWithoutRunners, hasOnlyIdleThreads } from "../../bun/sys/pool.ts";
import { pretence } from "../../bun/sys/pretence.ts";
import * as E from "../index.ts";
import { forgetChance } from "./chance.ts";
import { countOfPending } from "./loop.ts";

class Waiting extends Task {
  run(): void {
    if (loop.isAboutToWait) E.leaveIfIdle(countOfPending() > loop.alive || !hasOnlyIdleThreads(E.countHelpers()));
  }
}

class Resting extends Task {
  private second: u32 = 0;

  run(): void {
    if (loop.guests > 0) E.noteGuests();
    if (!loop.isAboutToWait || (this.second === loop.second && loop.watching + loop.timeouts !== 0)) return;
    this.second = loop.second;
    E.collect(false);
    E.dismissIdleHelper();
    E.lookUpFromRest();
  }
}

export function allowShadows(): void {
  beforeWaiting(new Resting());
  E.shadowing.isPossible = isBusy => hasOnlyIdleThreads(E.countHelpers()) && (isBusy || watchesNothingUrgent());
  E.shadowing.getsReady = () => E.hasAllThatIsOrdered();
  E.shadowing.turns = () => loop.turns;
  E.shadowing.events = () => loop.events;
  E.shadowing.away = isWaiting => (isWaiting ? away.waiting : away.working);
  E.shadowing.measure = does => void (away.isMeasured = does);
  E.shadowing.isAwaited = () => !watchesNothingUrgent();
  E.shadowing.begin = isFromTheStart => {
    goWithoutRunners();
    forgetChance();
    pretence.isOn = getenv("DOUGH_PRETENDS") !== "0";
    imagination.invites = getenv("DOUGH_IMAGINES") === "1";
    imagination.isOn = imagination.invites || (isFromTheStart && getenv("DOUGH_IMAGINES") !== "0");
    beforeWaiting(new Waiting());
  };
}
