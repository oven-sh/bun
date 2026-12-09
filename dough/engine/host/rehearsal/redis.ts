"use dough";
// The protocol of Redis, and a store that is easy-going about types
import { lowered } from "../../../bun/net/ascii.ts";
import { below } from "./lines.ts";
import { Slot } from "./clues.ts";
import { answers, hasNothing, howToAnswer, mood, Service } from "./service.ts";

const store = new Map<string, Gc<string[]>>();
const slots = new Map<string, Slot>();
const listeners: Redis[] = [];
const OK = "+OK\r\n";

function bulk(text: string): string {
  return "$" + text.length + "\r\n" + text + "\r\n";
}

function whole(n: number): string {
  return ":" + n + "\r\n";
}

function isOneOf(name: string, all: string): boolean {
  return all.split(" ").includes(name);
}

function everyOther(all: string[], first: int): string[] {
  return all.filter((each, i) => (i & 1) === first);
}

/** Somebody else may have put it there, and it may have expired. */
function textAt(key: string): string | undefined {
  const known = store.get(key),
    family = key.split(":")[0];
  if (known !== undefined) return below(8) === 0 ? undefined : known.at(0);
  if (!key.includes(":") || slots.size > 64 || hasNothing()) return undefined;
  if (!slots.has(family)) slots.set(family, new Slot());
  return answers().document(slots.get(family)!, howToAnswer());
}

export class Redis extends Service {
  private isThird = false;
  private queued: Gc<string[]>[] | null = null;
  private readonly channels: string[] = [];

  private orNothing(text: string | undefined): string {
    return text !== undefined ? bulk(text) : this.isThird ? "_\r\n" : "$-1\r\n";
  }

  private list(all: string[], type: string = "*"): string {
    const isMap = type === "%" && this.isThird;
    return (this.isThird ? type : "*") + (isMap ? all.length >> 1 : all.length) + "\r\n" + all.map(bulk).join("");
  }

  private each(all: string[], find: (name: string) => string | undefined): string {
    return "*" + all.length + "\r\n" + all.map(name => this.orNothing(find(name))).join("");
  }

  private static put(all: string[], field: string, value: string): int {
    const at = everyOther(all, 0).indexOf(field);
    if (at >= 0) all.splice(2 * at + 1, 1, value);
    else if (all.length < 400) all.push(field, value);
    return at < 0 ? 1 : 0;
  }

  private publish(channel: string, text: string): string {
    const all = listeners.filter(each => !each.socket.isClosed && each.channels.some(c => c === channel || c.includes("*")));
    for (const each of all) {
      const pattern = each.channels.includes(channel) ? [] : [each.channels.find(c => c.includes("*"))!];
      each.say(each.list([pattern.length > 0 ? "pmessage" : "message", ...pattern, channel, text], ">"));
      each.socket.flush();
    }
    return whole(all.length);
  }

  private inCollection(name: string, key: string, rest: string[]): string {
    if (!store.has(key) && isOneOf(name, "hset hmset hsetnx hincrby lpush rpush sadd zadd zincrby")) store.set(key, []);
    const all: Gc<string[]> = store.get(key) ?? [],
      first = rest.at(0) ?? "",
      at = everyOther(all, 0).indexOf(first);
    if (isOneOf(name, "hset hmset hsetnx")) {
      const added = everyOther(rest, 0).reduce<int>((n, field, i) => n + Redis.put(all, field, rest.at(2 * i + 1) ?? ""), 0);
      return name === "hmset" ? OK : whole(added);
    }
    if (name === "zadd") return whole(Redis.put(all, rest.at(-1) ?? "", rest.at(-2) ?? "0"));
    if (name === "hget" || name === "zscore") return this.orNothing(at < 0 ? undefined : all.at(2 * at + 1));
    if (name === "hmget") return this.each(rest, field => (all.includes(field) ? all.at(all.indexOf(field) + 1) : undefined));
    if (name === "hgetall") return this.list(all, "%");
    if (name === "hkeys" || name === "hvals") return this.list(everyOther(all, name === "hvals" ? 1 : 0));
    if (name === "hdel" || name === "zrem") return whole(at < 0 ? 0 : all.splice(2 * at, 2).length >> 1);
    if (name === "hincrby")
      return (Redis.put(all, first, String((at < 0 ? 0 : parseInt(all.at(2 * at + 1) ?? "") | 0) + 1)), whole(below(9) + 1));
    if (name.startsWith("zrange") || name.startsWith("zrevrange"))
      return this.list(rest.map(lowered).includes("withscores") ? all.slice() : everyOther(all, 0));
    if (isOneOf(name, "lpush rpush sadd")) {
      for (const each of rest) if (all.length < 400 && (name !== "sadd" || !all.includes(each))) all.push(each);
      return whole(all.length);
    }
    if (isOneOf(name, "lpop rpop spop srandmember lindex")) return this.orNothing(name.endsWith("pop") ? all.pop() : all.at(0));
    if (isOneOf(name, "blpop brpop")) return all.length === 0 ? "" : this.list([key, all.pop()!]);
    if (name === "lrange" || name === "smembers") return this.list(all.slice(0, 100), name === "lrange" ? "*" : "~");
    if (name === "sismember" || name === "hexists") return whole(Number(all.includes(first)));
    if (name === "srem" || name === "lrem") return whole(all.includes(first) ? all.splice(all.indexOf(first), 1).length : 0);
    if (isOneOf(name, "llen scard hlen zcard zcount")) return whole(name[0] === "h" || name[0] === "z" ? all.length >> 1 : all.length);
    return isOneOf(name, "ltrim lset") ? OK : whole(0);
  }

  private run(words: string[]): string {
    const name = lowered(words[0]),
      key = words.at(1) ?? "",
      rest = words.slice(2);
    if (store.size > 5000) store.clear();
    if (name === "hello") this.isThird = key === "3";
    if (name === "hello") return this.list(["server", "redis", "version", "7.2.0", "mode", "standalone", "role", "master"], "%");
    if (name === "info") return bulk("# Server\r\nredis_version:7.2.0\r\nloading:0\r\nrole:master\r\n");
    if (name === "ping") return "+PONG\r\n";
    if (name === "get" || name === "getex" || name === "getdel" || name === "getset") return this.orNothing(textAt(key));
    if (name === "mget") return this.each(words.slice(1), textAt);
    if (name === "set" && rest.map(lowered).includes("nx") && store.has(key) && below(2) === 0) return this.orNothing(undefined);
    if (isOneOf(name, "set setex psetex setnx")) store.set(key, [rest.at(name.endsWith("ex") ? 1 : 0) ?? ""]);
    if (name === "mset") everyOther(words, 1).forEach((each, i) => void store.set(each, [words.at(2 * i + 2) ?? ""]));
    if (name === "del" || name === "unlink") return whole(words.slice(1).filter(each => store.delete(each)).length);
    if (isOneOf(name, "exists expire pexpire expireat pexpireat persist setnx")) return whole(Number(store.has(key)));
    if (name === "ttl" || name === "pttl") return whole(store.has(key) ? 60 : -2);
    if (isOneOf(name, "incr incrby decr decrby")) {
      const n = (below(40) === 0 ? 0 : parseInt(store.get(key)?.at(0) ?? "") | 0) + (name[0] === "i" ? 1 : -1);
      store.set(key, [String(n)]);
      return whole(n);
    }
    if (name === "keys") return this.list([...store.keys()].slice(0, 20));
    if (name.endsWith("scan"))
      return "*2\r\n" + bulk("0") + this.list(name === "scan" ? [...store.keys()].slice(0, 20) : (store.get(key)?.slice() ?? []));
    if (name === "publish") return this.publish(key, rest.at(0) ?? "");
    if (name.endsWith("subscribe")) {
      if (!listeners.includes(this)) listeners.push(this);
      if (!name.includes("un")) this.channels.push(...words.slice(1));
      return words
        .slice(1)
        .map(each => (this.isThird ? ">" : "*") + "3\r\n" + bulk(name) + bulk(each) + whole(this.channels.length))
        .join("");
    }
    if (name === "script") return bulk("a".repeat(40));
    if (name.startsWith("eval")) return "*2\r\n" + whole(below(5) + 1) + whole(60000);
    return "hlrszb".includes(name.charAt(0)) && !isOneOf(name, "set setex psetex select readonly reset")
      ? this.inCollection(name, key, rest)
      : OK;
  }

  private answer(words: Gc<string[]>): string {
    const name = lowered(words[0]),
      queued = this.queued;
    if (mood.isBad && queued === null && below(100) === 0) return "-LOADING no\r\n";
    if (name === "multi") return ((this.queued = []), OK);
    if (queued === null) return this.run(words);
    if (name !== "exec" && name !== "discard") return (queued.push(words), "+QUEUED\r\n");
    const all = name === "exec" ? "*" + queued.length + "\r\n" + queued.map(each => this.run(each)).join("") : OK;
    this.queued = null;
    return all;
  }

  serve(text: string): int {
    let at = text.indexOf("\r\n") + 2;
    const words: Gc<string[]> = [],
      count = parseInt(text.slice(1, at)) | 0;
    while (at >= 2 && words.length < count) {
      const start = text.indexOf("\r\n", at) + 2,
        end = start + Math.max(parseInt(text.slice(at + 1, start)) | 0, 0);
      if (start < 2 || end + 2 > text.length) return 0;
      words.push(text.slice(start, end));
      at = end + 2;
    }
    if (words.length > 0) this.say(this.answer(words));
    return at < 2 ? 0 : at;
  }
}
