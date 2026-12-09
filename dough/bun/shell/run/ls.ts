// From builtin/ls.rs
import { Descriptor, int, latin1 } from "dough";
import { Entries, Kind } from "../../sys/files.ts";
import type { Builtin } from "./builtin.ts";
import { nextTurn } from "./io.ts";
import { below, E, Failure, lstatAt, O, openAt, S, Stat, statAt } from "./paths.ts";

const IGNORED = "r1bBcCDfFgGhHiIkLmnNopqQsStTuUvwxXZ";
const MONTHS = "JanFebMarAprMayJunJulAugSepOctNovDec";
const SIX_MONTHS = 180 * 24 * 60 * 60;

function typeOf(about: Stat): string {
  const at = [S.IFDIR, S.IFLNK, S.IFBLK, S.IFCHR, S.IFIFO, S.IFSOCK].findIndex(type => about.is(type));
  return at < 0 ? "-" : "dlbcps"[at];
}

function permissions(mode: u32): string {
  let all = "";
  for (let who = 2; who >= 0; who--) {
    const bits = mode >>> (who * 3);
    const isSpecial = ((mode >>> (9 + who)) & 1) !== 0;
    const last = !isSpecial ? "-x" : who === 0 ? "Tt" : "Ss";
    all += ((bits & 4) !== 0 ? "r" : "-") + ((bits & 2) !== 0 ? "w" : "-") + last[bits & 1];
  }
  return all;
}

/** The year, the month and the day */
function civilFromDays(days: int): [int, int, int] {
  const era = Math.floor((days + 719468) / 146097);
  const ofEra = days + 719468 - era * 146097;
  const year = Math.floor((ofEra - Math.floor(ofEra / 1460) + Math.floor(ofEra / 36524) - Math.floor(ofEra / 146096)) / 365);
  const ofYear = ofEra - (365 * year + Math.floor(year / 4) - Math.floor(year / 100));
  const fromMarch = Math.floor((5 * ofYear + 2) / 153);
  const month = fromMarch < 10 ? fromMarch + 3 : fromMarch - 9;
  return [year + era * 400 + (month <= 2 ? 1 : 0), month, ofYear - Math.floor((153 * fromMarch + 2) / 5) + 1];
}

const twoDigits = (n: int): string => String(n).padStart(2, "0");

function timeOf(modified: i64): string {
  const seconds = modified < 0n ? 0 : modified > 253402300799n ? 253402300799 : int(modified);
  const now = Math.floor(Date.now() / 1000);
  const [year, month, day] = civilFromDays(Math.floor(seconds / 86400));
  const isRecent = seconds > now - SIX_MONTHS && seconds <= now + SIX_MONTHS;
  const time = twoDigits(Math.floor(seconds / 3600) % 24) + ":" + twoDigits(Math.floor(seconds / 60) % 60);
  return MONTHS.slice(month * 3 - 3, month * 3) + " " + twoDigits(day) + " " + (isRecent ? time : " " + year);
}

class Listing {
  showsHidden = false;
  showsDots = false;
  listsDirectories = false;
  isLong = false;
  isRecursive = false;
  output = "";
  readonly todo: string[] = [];

  private addLong(name: string, about: Stat): void {
    const numbers = [
      String(about.links).padStart(3),
      String(about.user).padStart(5),
      String(about.group).padStart(5),
      String(about.size).padStart(8),
    ];
    this.output += typeOf(about) + permissions(about.mode) + " " + numbers.join(" ") + " " + timeOf(about.modified) + " " + name + "\n";
  }

  private addEntry(name: string, directory: Descriptor): void {
    if (name === "." || name === ".." ? !this.showsDots : name.startsWith(".") && !this.showsHidden) return;
    if (!this.isLong) return void (this.output += name + "\n");
    const about = lstatAt(directory, name);
    if (typeof about === "number") this.output += "?????????? ? ? ? ?            ? " + name + "\n";
    else this.addLong(name, about);
  }

  private listOther(cwd: Descriptor, path: string, notOpened: int): int {
    const followed = statAt(cwd, path);
    if (typeof followed !== "number" && followed.is(S.IFDIR)) return notOpened;
    if (typeof followed === "number" && followed !== -E.NOENT && followed !== -E.LOOP) return followed;
    const about = lstatAt(cwd, path);
    if (typeof about === "number") return about;
    if (this.isLong) this.addLong(path, about);
    else this.output += path + "\n";
    return 0;
  }

  list(cwd: Descriptor, path: string, isNamed: boolean): int {
    const opened = openAt(cwd, path, O.DIRECTORY);
    if (typeof opened === "number") return this.listOther(cwd, path, opened);
    using directory = opened;
    if (this.listsDirectories) return ((this.output += path + "\n"), 0);
    if (isNamed) this.output += path + ":\n";
    this.addEntry(".", directory);
    this.addEntry("..", directory);
    const entries = new Entries();
    for (;;) {
      const more = entries.advance(directory);
      if (more <= 0) return more;
      const name = latin1(entries.name);
      this.addEntry(name, directory);
      if (entries.kind === Kind.Directory && this.isRecursive) this.todo.push(below(path, name));
    }
  }
}

export async function ls(command: Builtin): Promise<int> {
  const listing = new Listing();
  for (const flag of command.flags.slice()) {
    if (flag.length < 2) return await command.illegal(flag);
    for (const c of flag.slice(1)) {
      if (c === "a" || c === "A") {
        listing.showsHidden = true;
        listing.showsDots = c === "a";
      } else if (c === "d") listing.listsDirectories = true;
      else if (c === "l") listing.isLong = true;
      else if (c === "R") listing.isRecursive = true;
      else if (!IGNORED.includes(c)) return await command.illegal(flag[1]);
    }
  }
  for (const path of command.operands) listing.todo.push(path);
  if (listing.todo.length === 0) listing.todo.push(".");
  const given = listing.todo.length;
  await nextTurn();
  let held = "";
  for (let i = 0; i < listing.todo.length; i++) {
    const path = listing.todo[i];
    const result = listing.list(command.env.fd, path, given > 1 || i > 0);
    if (result < 0 || held.length > 32768) {
      await command.report("", held);
      held = "";
    }
    if (result < 0) await command.report(command.describe(new Failure(0 - result, path)), "");
    held += listing.output;
    listing.output = "";
  }
  await command.report("", held);
  return command.hasFailed ? 1 : 0;
}
