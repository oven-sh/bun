"use dough";
// RFC 7838
import { lowered } from "../net/ascii.ts";

const MOST = 256;
const SHUNNED_FOR = 300000;

class Alternative {
  shunnedUntil: number = 0;

  constructor(
    readonly host: string,
    readonly port: u16,
    readonly until: number,
  ) {}
}
const known = new Map<string, Alternative>();

/** -1 if it is none */
function numberIn(text: string, most: number): number {
  return text !== "" && [...text].every(c => c >= "0" && c <= "9") && Number(text) <= most ? Number(text) : -1;
}

function firstIn(field: string, host: string): Alternative | null {
  for (const entry of field.split(",")) {
    const [what, ...parameters] = entry.split(";").map(part => part.trim());
    const where = what.slice(3).trim(), bare = where.length >= 2 && where.startsWith('"') && where.endsWith('"') ? where.slice(1, -1) : where;
    const port = lowered(what).startsWith("h3=") && bare.startsWith(":") ? numberIn(bare.slice(1), 65535) : -1;
    if (port <= 0) continue;
    let seconds: number = 86400;
    for (const each of parameters) {
      const given = lowered(each).startsWith("ma=") ? numberIn(each.slice(3), 4294967295) : -1;
      if (given >= 0) seconds = given;
    }
    return new Alternative(host, port & 65535, Date.now() + seconds * 1000);
  }
  return null;
}

export function noteAlternatives(host: string, port: u16, field: string): void {
  const key = host + ":" + port;
  if (lowered(field.trim()) === "clear") return void known.delete(key);
  const found = firstIn(field, host), before = known.get(key);
  if (found === null) return;
  if (known.size >= MOST) for (const [other, each] of [...known]) if (Date.now() >= each.until) known.delete(other);
  if (known.size >= MOST && before === undefined) return;
  if (before?.port === found.port) found.shunnedUntil = before.shunnedUntil;
  known.set(key, found);
}

/** The port, or 0 */
export function alternativeTo(host: string, port: u16): u16 {
  const found = known.get(host + ":" + port), now = Date.now();
  return found === undefined || now >= found.until || now < found.shunnedUntil ? 0 : found.port;
}

export function shun(host: string, port: u16): void {
  for (const each of known.values()) if (each.host === host && each.port === port) each.shunnedUntil = Date.now() + SHUNNED_FOR;
}
