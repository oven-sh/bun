"use dough";
// `Bun.cron`, from runtime/api/{cron,cron_os}.rs
import { Invalid, Schedule } from "../../bun/cron/schedule.ts";
import { KeepAlive, Possession } from "../../bun/net/poller.ts";
import { DateObject, now } from "../builtins/date.ts";
import { atlas, offsetAt, zoneCalled } from "../builtins/date-zone.ts";
import type { Zone } from "../builtins/date-zone.ts";
import * as E from "../index.ts";
import { Args, JSObject, JSPromise, Loose, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { isBuiltin } from "./commonjs.ts";
import { expectNoZero, pathOfUrl } from "./fs/request.ts";
import { inGraph } from "./graphs.ts";
import { Alarm } from "./loop.ts";
import { crontab, Native, option, refuse, refuseThis } from "./net/shared.ts";
import { newUrl, UrlObject } from "./net/url.ts";
import { withGlobal } from "./renewal.ts";
import { Asker, resolvePlainly } from "./resolving.ts";
import { expose } from "./system.ts";

function isText(v: JS): boolean {
  return typeof v === "string" || v instanceof E.StringObject;
}

function textOf(v: JS, complaint: string): string {
  return isText(v) ? E.toStr(v) : refuse(complaint);
}

function scheduleOf(text: string): Schedule {
  try {
    return new Schedule(text);
  } catch (e) {
    if (e instanceof Invalid) refuse(e.message);
    throw e;
  }
}

function nameOfZone(options: JS): string | null {
  if (options == null) return null;
  const name = option(options instanceof JSObject ? options : refuse("Bun.cron: options must be an object"), "tz");
  return name == null ? null : textOf(name, "Bun.cron: options.tz must be a string");
}

/** Null is the local one. */
function zoneOf(name: string | null): Zone | null {
  if (name === null) return null;
  const both = atlas().find(name) ?? refuse("Bun.cron: unknown time zone '" + name + "'");
  return zoneCalled(both.slice(both.indexOf(" ") + 1));
}

function nextIn(zone: Zone | null, schedule: Schedule, from: number): number {
  return schedule.next(from, time => (zone === null ? offsetAt(time) : zone.at(time).offset));
}

const running: CronJob[] = [];
const ticking: CronJob[] = [];

function stopAll(): void {
  for (const job of [...running]) job.stop();
}

withGlobal(stopAll);

class Claim extends Possession {
  constructor(private readonly job: CronJob) {
    super();
  }

  abandon(): void {
    this.job.stop();
  }
}

class Bell extends Alarm {
  constructor(private readonly job: CronJob) {
    super();
  }

  ring(): void {
    ticking.push(this.job);
    this.job.tick();
    ticking.pop();
  }

  forget(): void {
    this.job.stop();
  }
}

/** One whose promise is pending, which holds it. So it must not hold a job that has stopped. */
class Tick {
  private readonly context: JS = E.asyncContext.current;

  constructor(public job: CronJob | null) {}

  settled(promise: JSPromise): void {
    E.inContext(this.context, () => {
      if (promise.state === E.State.Rejected && !E.host.isTakenIn(this.context, promise.value, "unhandledRejection")) {
        promise.handled = false;
        E.host.unhandled([promise]);
        promise.handled = true;
      }
      this.job?.arm();
    });
  }
}

class CronJob extends Loose {
  private readonly keep = new KeepAlive();
  private readonly claim = new Claim(this);
  private readonly bell = new Bell(this);
  private pending: Tick | null = null;
  private isRunning = false;
  /** The time last armed for. The timer can ring just before it, and must not be armed for it again. */
  private last: number = 0;

  constructor(
    shape: E.Shape,
    readonly written: JS,
    private readonly schedule: Schedule,
    private readonly zone: Zone | null,
    private handler: JS,
  ) {
    super(shape);
  }

  start(): void {
    running.push(this);
    this.isRunning = true;
    this.keep.set(true);
    this.claim.enlist();
  }

  /** For good */
  stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    running.splice(running.indexOf(this), 1);
    this.bell.silence();
    this.keep.set(false);
    this.claim.delist();
    this.handler = undefined;
    if (this.pending !== null) this.pending.job = null;
    this.pending = null;
  }

  reference(yes: boolean): void {
    this.keep.set(yes && this.isRunning);
  }

  /** Whether there is a next time */
  arm(): boolean {
    const time = now(), next = this.isRunning ? nextIn(this.zone, this.schedule, Math.max(time, this.last)) : NaN;
    this.pending = null;
    if (next !== next) return this.stop(), false;
    this.last = next;
    this.bell.setLikeTimeout(Math.max(Math.trunc(next - time), 1));
    return true;
  }

  tick(): void {
    const result = E.attempt<JS>(
      () => E.call0(this.handler, this),
      thrown => void E.host.report(thrown),
    );
    if (!(result instanceof JSPromise)) return void this.arm();
    const tick = new Tick(this.isRunning ? this : null);
    if (result.state !== E.State.Pending) return result.noteHandled(), tick.settled(result);
    if (tick.job !== null) this.pending = tick;
    inGraph(null, () =>
      result.whenSettled(
        value => tick.settled(result),
        reason => tick.settled(result),
      ),
    );
  }
}

function start(args: Args, shape: E.Shape): JS {
  const written = textOf(args.at(0), "Bun.cron() expects a string cron expression");
  if (!E.isCallable(args.at(1))) refuse("Bun.cron(schedule, handler) expects a function handler as the second argument");
  const zone = zoneOf(nameOfZone(args.at(2))), job = new CronJob(shape, args.at(0), scheduleOf(written), zone, args.at(1));
  job.start();
  return job.arm() ? job : refuse("Cron expression '" + written + "' has no future occurrences");
}

function checkedTitle(title: string): string {
  const isAllowed = (c: string): boolean =>
    (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c === "-" || c === "_";
  if (title !== "" && [...title].every(isAllowed)) return title;
  return refuse("Cron title must contain only alphanumeric characters, hyphens, and underscores");
}

function register(args: Args): JS {
  const to = args.at(0), path = to instanceof UrlObject ? "" : textOf(to, "Bun.cron() expects a string or URL path as the first argument");
  const written = textOf(args.at(1), "Bun.cron() expects a string schedule as the second argument");
  const title = checkedTitle(textOf(args.at(2), "Bun.cron() expects a string title as the third argument"));
  const schedule = scheduleOf(written).toString();
  const name = to instanceof UrlObject ? pathOfUrl(to) : path.startsWith("file://") ? pathOfUrl(newUrl(path) as UrlObject) : path;
  if (name !== path) expectNoZero(name);
  const script = resolvePlainly(name, E.runningSource()?.path ?? "", true, Asker.ImportResolve, null);
  if (typeof script !== "string" || isBuiltin(script)) refuse("Failed to resolve path");
  // It goes into a line of the table, in single quotes.
  const bad = [...script].find(c => "'%\n\r".includes(c));
  if (bad === "'") refuse("Path must not contain single quotes");
  if (bad === "%") refuse("Path must not contain percent signs (cron interprets % as newline)");
  if (bad !== undefined) refuse("Path must not contain line breaks");
  if (script.includes("\\\\") || script.endsWith("\\")) refuse("Path must not end with a backslash or contain two in a row");
  const self = E.toStr(E.getV(realm.global.getProp("process"), "execPath"));
  const unsafe = "' contains characters (', % or a line break) that cannot be safely embedded in a crontab entry";
  if ([...self].some(c => "'%\n\r".includes(c))) refuse("Bun executable path '" + self + unsafe);
  return crontab.call("install", title, `${schedule} '${self}' run --cron-title=${title} --cron-period='${schedule}' '${script}'`);
}

function parse(args: Args): JS {
  const written = textOf(args.at(0), "Bun.cron.parse() expects a string cron expression as the first argument"), given = args.at(1);
  if (given != null && typeof given !== "number" && !(given instanceof DateObject))
    refuse("Bun.cron.parse() expects the second argument to be a Date or number (ms since epoch)");
  const name = nameOfZone(args.at(2)), schedule = scheduleOf(written);
  const from = given instanceof DateObject ? given.time : typeof given === "number" ? given : Date.now();
  if (!(Math.abs(from) <= 8.64e15)) refuse("Invalid date value");
  const next = nextIn(zoneOf(name), schedule, from);
  return next === next ? new DateObject(E.rootShape(realm.intrinsic("Date.prototype")), next) : null;
}

function newCron(): JSObject {
  const c = new Native<CronJob>("CronJob", v => (v instanceof CronJob ? v : null));
  c.getter("cron", job => job.written);
  c.method("ref", 0, job => (job.reference(true), job));
  c.method("stop", 0, job => (job.stop(), job));
  c.method("unref", 0, job => (job.reference(false), job));
  const dispose = E.newNative("[Symbol.dispose]", 0, self => (self instanceof CronJob ? (self.stop(), self) : refuseThis("CronJob", self)));
  c.proto.append(E.symDispose, dispose, P.Hidden);
  const shape = c.seal();
  const cron = E.newNative("cron", 3, (self, args) => {
    const isForSystem = args.at(0) instanceof UrlObject || isText(args.at(1)) || (!E.isCallable(args.at(1)) && isText(args.at(2)));
    return isForSystem ? register(args) : start(args, shape);
  });
  const remove = (title: JS): JS => crontab.call("install", checkedTitle(textOf(title, "Bun.cron.remove() expects a string title")));
  cron.append("remove", E.newNative("remove", 1, (self, args) => remove(args.at(0))), P.All);
  cron.append("parse", E.newNative("parse", 1, (self, args) => parse(args)), P.All);
  return cron;
}

export function exposeCron(binding: JSObject): void {
  expose(binding, "newCron", 0, () => newCron());
  expose(binding, "stopCronJobs", 0, () => void stopAll());
}
