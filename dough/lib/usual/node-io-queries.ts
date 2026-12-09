// What plain/dns-resolver.ts stands on
import { answers, Entry, isCutShort, lacksQuestion, queryFor, questionFor, Reading } from "../../bun/dns/message.ts";
import { namesInHosts, serviceAt, Settings } from "../../bun/dns/settings.ts";
import { Address } from "../../bun/net/address.ts";
import { Buffer } from "./bytes.ts";
import { $bytesFrom } from "./digests.ts";

type List = Gc<unknown[]>;

function listOf<T extends Copy>(all: T[]): List {
  const made: List = [];
  for (const it of all) made.push(it);
  return made;
}

export function question(name: string, type: number): string | null {
  return questionFor(name, type & 0xffff);
}

/** After two bytes for its length */
export function query(id: number, asked: string): Buffer {
  return Buffer.$of(queryFor(id & 0xffff, asked));
}

/** The number of a failure, or for each record its type, how long it lasts, its numbers and its texts. -1 if it is about something else, and -2 if it has been cut short. */
export function read(given: unknown, asked: string): List | number {
  const reply = $bytesFrom(given), found: Entry[] = [], all: List = [];
  if (!answers(reply, asked) && !lacksQuestion(reply)) return -1;
  if (isCutShort(reply)) return -2;
  const failure = new Reading().reply(reply, asked, found);
  if (failure !== 0) return failure;
  for (const e of found) all.push(listOf<unknown>([e.type, e.ttl, listOf(e.numbers), listOf(e.texts)]));
  return all;
}

/** Addresses, and after each its port */
export function servers(): List {
  const all: List = [];
  for (const it of new Settings(true).servers) all.push(it.ip, it.port);
  return all;
}

export function namesOf(address: string): List {
  return listOf(namesInHosts(Address.parse(address, 0)!));
}

export function serviceCalled(port: number): string {
  return serviceAt(port & 0xffff);
}
