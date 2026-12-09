"use dough";
"use on demand";
// The methods of `Bun.RedisClient`, from runtime/valkey_jsc/{js_valkey_functions.rs,valkey.bind.ts}
import { asciiUpper, atom, latin1, validUtf8 } from "dough";
import { percentDecoded } from "../../../bun/http/url.ts";
import { Bytes } from "../../../bun/net/queue.ts";
import { Config, Reply, Wire } from "../../../bun/valkey/client.ts";
import * as E from "../../index.ts";
import { Args, JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { toWellFormed } from "../../builtins/string.ts";
import { inGraph } from "../graphs.ts";
import { bytesOf, errorWithCode, expose, newError } from "../system.ts";
import { wrongProperty } from "../validators.ts";
import { BlobObject } from "./blob.ts";
import { copyOf, isBinary, Native, option, outOfRange, refuse, resolved, typeErrorWith, variable } from "./shared.ts";
import { securityFrom, usualSecurity } from "./tls-options.ts";
import type { Security } from "./tls-options.ts";
import { parsed } from "./url.ts";
import { Listener, Place, RedisClient } from "./valkey.ts";
import type { Argument } from "./valkey.ts";
import { redisError } from "./valkey-replies.ts";
import { eachGlobal, former } from "../renewal.ts";

/**
 * The name, and the length. Then the shape: `f` has the arguments that follow, `v` any number, `k` and `p` a key and any number, `m` a key
 * and
 * members, `c` a key and a count, `h` an increment. Then the reply: `o` and `g` by option, `b`, `y` and `u` fixed. `!` is also for
 * subscribers.
 */
const COMMANDS =
  "append 0f key value|bitcount 0f key|bitfield 1v|bitop 3v|bitpos 2v|blmove 5vo|blmpop 3vo|blpop 2vo|brpop 2vo|" +
  "brpoplpush 3fo source destination timeout|bufferedAmount 0*|bzmpop 3vo|bzpopmax 2vo|bzpopmin 2vo|client 1vo!|close 0*|command 0vo|" +
  "config 1vo|connect 0*|connected 0*|copy 0v|dbsize 0f|debug 1v|decr 1f key|decrby 2f key decrement|del 1k|dump 0fy key|" +
  "duplicate 0*|echo 1fo message|eval 2vo|evalsha 2vo|exists 1fb key|expire 2*|expireat 2f key timestamp|expiretime 0f key|fcall 2vo|" +
  "flushall 0v|flushdb 0v|function 1vo|geoadd 4v|geodist 3v|geohash 2v|geopos 2v|geosearch 3vo|geosearchstore 4v|get 1fo key|" +
  "getbit 2f key offset|getBuffer 1fu key|getdel 0fo key|getex 0vo|getrange 3fo key start end|getset 0fo key value|hdel 2k|" +
  "hexists 2fb key field|hexpire 3v|hexpireat 3v|hexpiretime 2v|hget 2fo key field|hgetall 0fo key|hgetdel 2vo|hgetex 2vo|hincrby 3h|" +
  "hincrbyfloat 3h|hkeys 0fo key|hlen 0f key|hmget 2*|hmset 2*|hpersist 2v|hpexpire 3v|hpexpireat 3v|hpexpiretime 2v|hpttl 2v|" +
  "hrandfield 1ko|hscan 2kg|hset 2*|hsetex 3v|hsetnx 3fb key field value|hstrlen 0f key field|httl 2v|hvals 0fo key|incr 1f key|" +
  "incrby 2f key increment|incrbyfloat 2f key increment|increx 1k|info 0v|keys 0fo key|lastsave 0f|lcs 2vo|lindex 2fo key index|" +
  "linsert 4v|llen 0f key|lmove 4vo|lmpop 2vo|lpop 0ko|lpos 2v|lpush 0k|lpushx 0k|lrange 3fo key start stop|" +
  "lrem 3f key count element|lset 3f key index element|ltrim 3f key start stop|mget 0po|mset 0v|msetnx 0v|object 2v|onclose 0*|" +
  "onconnect 0*|persist 0f key|pexpire 2f key milliseconds|pexpireat 2f key milliseconds-timestamp|pexpiretime 0f key|" +
  "pfadd 0f key value|pfcount 1v|pfmerge 1v|ping 0*|psetex 3f key milliseconds value|psubscribe 0v!|pttl 0f key|publish 0*|" +
  "pubsub 0vo!|punsubscribe 0v!|randomkey 0fo|rename 2f key newkey|renamenx 2f key newkey|rpop 0ko|rpoplpush 2fo source destination|" +
  "rpush 0k|rpushx 0k|sadd 2m|scan 0vg|scard 0f key|script 0vo|sdiff 1vo|sdiffstore 2v|select 0v|send 2*|set 2*|" +
  "setbit 3f key offset value|setex 3f key seconds value|setnx 0f key value|setrange 3f key offset value|sinter 1vo|sintercard 1v|" +
  "sinterstore 2v|sismember 2fb key value|smembers 1fo key|smismember 2v|smove 0fb source destination member|sort 1vo|spop 1c|" +
  "spublish 0f channel message|srandmember 1c|srem 2m|sscan 2vg|strlen 0f key|subscribe 0*|substr 0fo key start end|sunion 1vo|" +
  "sunionstore 2v|time 0f|touch 0k|ttl 1f key|type 1f key|unlink 0k|unsubscribe 0*|wait 2f numreplicas timeout|xack 3v|xadd 3v|" +
  "xautoclaim 5vg|xclaim 5vo|xdel 2v|xgroup 2v|xinfo 2vo|xlen 1f key|xpending 2vo|xrange 3vo|xread 3vo|xreadgroup 6vo|xrevrange 3vo|" +
  "xsetid 2v|xtrim 3v|zadd 3v|zcard 0f key|zcount 3f key min max|zdiff 1vo|zdiffstore 2v|zincrby 3f key increment member|zinter 2vo|" +
  "zintercard 1v|zinterstore 3v|zlexcount 3f key min max|zmpop 2vo|zmscore 0p|zpopmax 0ko|zpopmin 0ko|zrandmember 0ko|zrange 3vo|" +
  "zrangebylex 3ko|zrangebyscore 3vo|zrangestore 4v|zrank 0k|zrem 2k|zremrangebylex 3f key min max|zremrangebyrank 3f key start stop|" +
  "zremrangebyscore 3f key min max|zrevrange 3vo|zrevrangebylex 3ko|zrevrangebyscore 3vo|zrevrank 0k|zscan 2vg|zscore 0f key value|" +
  "zunion 2vo|zunionstore 3v";
const SET_OPTIONS = "NX XX GET KEEPTTL EX PX EXAT PXAT IFEQ IFNE IFDEQ IFDNE".split(" ");
const PROTOCOLS = "redis valkey rediss valkeys redis+tls valkey+tls redis+unix valkey+unix redis+tls+unix valkey+tls+unix".split(" ");
const EITHER = "string or buffer";

function wrong(method: string, field: string, expected: string): never {
  refuse("Expected " + field + " to be a " + expected + " for '" + method + "'.");
}

function complain(message: string): never {
  throw newError(message);
}

function isText(v: JS): boolean {
  return typeof v === "string" || v instanceof E.StringObject;
}

/** Bytes are copied: what is made of a later argument can take them away. */
function argumentOf(v: JS): Argument | null {
  if (typeof v === "string") return v;
  if (typeof v === "number" || v instanceof E.StringObject) return E.toStr(v);
  if (isBinary(v)) return new Bytes(copyOf(bytesOf(v, "argument")));
  if (!(v instanceof BlobObject)) return null;
  return v.isInMemory ? new Bytes(v.view()) : refuse((v.file === null ? "S3" : "File") + " blob cannot be used here");
}

function required(v: JS, method: string, field: string, expected: string = EITHER): Argument {
  return argumentOf(v) ?? wrong(method, field, expected);
}

/** Of a write to a hash: anything but bytes as its text */
function bytesOrText(v: JS): Argument {
  const a = v instanceof JSObject ? argumentOf(v) : null;
  return a === null || (v instanceof E.BufferView && a instanceof Bytes && a.bytes.length === 0) ? E.toStr(v) : a;
}

function requiredBytesOrText(v: JS, method: string, field: string): Argument {
  return v == null ? wrong(method, field, EITHER) : bytesOrText(v);
}

/** What it asks for if it is `{ buffer }`, or -1 */
function replyOption(v: JS, binary: Reply): int {
  if (!(v instanceof JSObject) || isBinary(v) || isText(v) || v instanceof BlobObject || v instanceof E.JSArray) return -1;
  const buffer = option(v, "buffer");
  if (buffer === undefined && !v.hasOwn("buffer")) return -1;
  if (buffer !== undefined && typeof buffer !== "boolean") wrongProperty("options.buffer", "boolean", buffer);
  for (const key of E.enumerableKeys(v))
    if (key !== "buffer") refuse('Unknown option "' + E.keyInMessage(key) + '": only "buffer" is supported here');
  return buffer === true ? binary : Reply.Value;
}

function replyOr(options: JS, otherwise: Reply): Reply {
  const reply = options === undefined ? -1 : replyOption(options, Reply.Binary);
  return reply < 0 ? otherwise : (reply as Reply);
}

function countWithoutNullishEnd(values: JS[]): usize {
  return values.findLastIndex(v => v != null) + 1;
}

/** Takes `{ buffer }` off the end. */
function takeReply(values: JS[], binary: Reply): Reply {
  const count = countWithoutNullishEnd(values), reply = count === 0 ? -1 : replyOption(values[count - 1], binary);
  if (reply < 0) return Reply.Value;
  values.length = count - 1;
  return reply as Reply;
}

function elementsOf(list: JSObject, each: (v: JS, i: int) => void): void {
  for (let i = 0, count = E.lengthOf(list); i < count; i++) each(E.getIndex(list, i), i);
}

class Command {
  private readonly wire: Wire;
  private readonly byOption: Reply;
  private readonly reply: Reply;

  constructor(
    private readonly method: string,
    private readonly how: string,
    private readonly names: string[],
  ) {
    const letter = how.slice(2, 3);
    this.wire = new Wire(method === "getBuffer" ? "GET" : method.toUpperCase());
    this.byOption = letter === "o" ? Reply.Binary : letter === "g" ? Reply.Page : Reply.Value;
    this.reply = letter === "b" ? Reply.Bool : letter === "y" ? Reply.Binary : letter === "u" ? Reply.Buffer : Reply.Value;
  }

  private check(c: RedisClient): void {
    if (!c.client.isSubscriber || this.how.endsWith("!")) return;
    throw redisError("INVALID_STATE", "RedisClient.prototype." + this.method + " cannot be called while in subscriber mode.");
  }

  fixed(c: RedisClient, args: Args): JS {
    const { names } = this, values: Argument[] = [];
    this.check(c);
    const reply = this.byOption === Reply.Value ? this.reply : replyOr(args.at(names.length), this.reply);
    for (let i = 0; i < names.length; i++) values.push(required(args.at(i), this.method, names[i]));
    return c.send(this.wire, values, reply);
  }

  many(c: RedisClient, args: Args): JS {
    const given = args.toArray(), values: Argument[] = [], shape = this.how[1];
    this.check(c);
    const reply = this.byOption === Reply.Value ? this.reply : takeReply(given, this.byOption);
    if (shape !== "v" && given.at(0) == null) throw typeErrorWith("ERR_MISSING_ARGS", 'The "key" argument must be specified');
    if (shape === "p") given.length = countWithoutNullishEnd(given);
    for (const v of given) if (v != null || shape !== "k") values.push(required(v, this.method, "additional arguments"));
    return c.send(this.wire, values, reply);
  }

  members(c: RedisClient, args: Args): JS {
    this.check(c);
    if (args.length < 2) complain(this.wire.name + " requires at least a key and one member");
    const values = [required(args.at(0), this.method, "key")];
    for (const v of args.from(1).toArray()) if (v != null) values.push(required(v, this.method, "member"));
    return c.send(this.wire, values, Reply.Value);
  }

  count(c: RedisClient, args: Args): JS {
    this.check(c);
    const rest = [args.at(1), args.at(2)], reply = takeReply(rest, Reply.Binary), values = [required(args.at(0), this.method, "key")];
    if (rest.at(0) != null) values.push(required(rest[0], this.method, "count", "number or string"));
    return c.send(this.wire, values, reply);
  }

  increment(c: RedisClient, args: Args): JS {
    this.check(c);
    const values = [requiredBytesOrText(args.at(0), this.method, "key"), requiredBytesOrText(args.at(1), this.method, "field")];
    values.push(E.toStr(args.at(2) ?? wrong(this.method, "increment", "number or string")));
    return c.send(this.wire, values, Reply.Value);
  }

  set(c: RedisClient, args: Args): JS {
    this.check(c);
    const options = args.from(2).toArray(), reply = takeReply(options, Reply.Binary), gap = options.findIndex(v => v == null);
    const values = [required(args.at(0), "set", "key"), required(args.at(1), "set", "value", "string or buffer or number")];
    for (const [i, v] of options.entries()) {
      if (gap < 0 || i < gap) values.push(required(v, "set", "arguments"));
      // What follows a gap is not sent. That is fine for the `ttl` of `ttl ? "EX" : undefined, ttl`.
      else if (typeof v === "string" && SET_OPTIONS.includes(asciiUpper(v) ?? v))
        refuse("set() cannot send " + v.toUpperCase() + " after a null or undefined argument");
    }
    return c.send(this.wire, values, reply);
  }

  expire(c: RedisClient, args: Args): JS {
    this.check(c);
    const key = required(args.at(0), "expire", "key"), seconds = args.at(1);
    if (seconds !== seconds) refuse('The "seconds" property must be of type integer. Received number');
    return c.send(this.wire, [key, String(wholeNumber(seconds, "seconds", 2147483647))], Reply.Value);
  }

  hmget(c: RedisClient, args: Args): JS {
    this.check(c);
    const fields = args.from(1).toArray(), isList = args.at(1) instanceof E.JSArray;
    const reply = isList && fields.length > 1 ? replyOr(fields[1], Reply.Value) : takeReply(fields, Reply.Binary);
    if (fields.length === 0) complain("HMGET requires at least a key and one field");
    const values = [required(args.at(0), "hmget", "key")], first = fields[0];
    if (first instanceof E.JSArray && E.lengthOf(first) === 0) complain("HMGET requires at least one field");
    if (first instanceof E.JSArray) elementsOf(first, v => void values.push(required(v, "hmget", "field")));
    else for (const v of fields.slice(0, countWithoutNullishEnd(fields))) values.push(required(v, "hmget", "field"));
    return c.send(this.wire, values, reply);
  }

  hset(c: RedisClient, args: Args): JS {
    this.check(c);
    const values = [requiredBytesOrText(args.at(0), this.method, "key")], second = args.at(1);
    const add = (v: JS, i: int): void => void values.push(i % 2 === 0 ? requiredBytesOrText(v, this.method, "field") : bytesOrText(v));
    if (second instanceof E.JSArray) {
      if (E.lengthOf(second) % 2 !== 0) complain("Array must have an even number of elements (field-value pairs)");
      elementsOf(second, add);
    } else if (second instanceof JSObject && !isBinary(second) && !(second instanceof BlobObject)) {
      for (const key of E.enumerableKeys(second)) values.push(E.keyText(key), bytesOrText(second.getProp(key)));
    } else {
      if (args.length < 3) complain("HSET requires at least key, field, and value arguments");
      if (args.length % 2 === 0) complain("HSET requires field-value pairs (even number of arguments after key)");
      for (const [i, v] of args.from(1).toArray().entries()) add(v, i);
    }
    if (values.length === 1) complain("HSET requires at least one field-value pair");
    return c.send(this.wire, values, Reply.Value);
  }

  ping(c: RedisClient, args: Args): JS {
    const reply = replyOr(args.at(1), Reply.Value);
    return c.send(this.wire, args.at(0) == null ? [] : [required(args.at(0), "ping", "message")], reply);
  }

  publish(c: RedisClient, args: Args): JS {
    this.check(c);
    if (!isText(args.at(0))) wrong("publish", "channel", "string");
    return c.send(this.wire, [E.toStr(args.at(0)), required(args.at(1), "publish", "message")], Reply.Value);
  }

  subscribe(c: RedisClient, args: Args): JS {
    const to = args.at(0), listener = args.at(1), channels: Argument[] = [];
    if (!E.isCallable(listener)) wrong("subscribe", "listener", "function");
    if (!isText(to) && !(to instanceof E.JSArray)) wrong("subscribe", "channel", "string or array");
    // A client that refuses the command must not keep the listeners either.
    c.ensureDialing();
    const refusal = c.rejection();
    if (refusal !== null) return refusal;
    const add = (channel: JS): void => {
      channels.push(required(channel, "subscribe", "channel", "string"));
      const all = (c.listeners ??= new E.JSMap(realm.mapShape)), known = all.lookUp(channel);
      if (known instanceof E.JSArray) E.createIndex(known, known.elems.length, listener);
      else all.put(channel, E.newArray([listener]));
      c.sendNext();
      c.stayIfAwaited();
    };
    if (!(to instanceof E.JSArray)) add(to);
    else if (E.lengthOf(to) === 0) refuse("subscribe requires at least one channel");
    else elementsOf(to, (channel, i) => add(channel));
    return c.send(this.wire, channels, Reply.Value);
  }

  private removeListener(c: RedisClient, channel: JS, listener: JS): JS {
    if (!isText(channel)) wrong("unsubscribe", "channel", "string");
    if (!E.isCallable(listener)) wrong("unsubscribe", "listener", "function");
    const name = E.toStr(channel), known = c.listeners?.lookUp(channel);
    if (!(known instanceof E.JSArray)) return resolved(undefined);
    const others = E.newArray(known.elems.filter(f => f !== listener));
    c.listeners?.take(channel);
    if (others.elems.length === 0) return c.send(this.wire, [name], Reply.Value);
    c.listeners?.put(channel, others);
    return resolved(undefined);
  }

  unsubscribe(c: RedisClient, args: Args): JS {
    const from = args.at(0), channels: Argument[] = [];
    if (!c.client.isSubscriber)
      throw redisError("INVALID_STATE", "RedisClient.prototype.unsubscribe can only be called while in subscriber mode.");
    if (args.length === 2) return this.removeListener(c, from, args.at(1));
    const drop = (channel: JS): void => {
      channels.push(required(channel, "unsubscribe", "channel", "string"));
      c.listeners?.take(channel);
    };
    if (args.length === 0) c.listeners?.clear();
    else if (isText(from)) drop(from);
    else if (!(from instanceof E.JSArray)) wrong("unsubscribe", "channel", "string or array");
    else if (E.lengthOf(from) === 0) refuse("unsubscribe requires at least one channel");
    else elementsOf(from, (channel, i) => drop(channel));
    return c.send(this.wire, channels, Reply.Value);
  }

  run(c: RedisClient, args: Args): JS {
    switch (this.method) {
      case "set":
        return this.set(c, args);
      case "send":
        return send(c, args);
      case "hset":
      case "hmset":
        return this.hset(c, args);
      case "hmget":
        return this.hmget(c, args);
      case "expire":
        return this.expire(c, args);
      case "publish":
        return this.publish(c, args);
      case "ping":
        return this.ping(c, args);
      case "subscribe":
        return this.subscribe(c, args);
      case "unsubscribe":
        return this.unsubscribe(c, args);
      case "connect":
        return c.connect();
      case "close":
        return void c.close();
    }
    const copy = new RedisClient(shape, c.client.config, c.place, c.checkIdentity);
    copy.resolvesWithClient = c.client.isConnected;
    return c.client.isConnected ? copy.connect() : resolved(copy);
  }
}

function send(c: RedisClient, args: Args): JS {
  const reply = replyOr(args.at(2), Reply.Value), name = E.toStr(args.at(0)), list = args.at(1), values: Argument[] = [];
  if (!(list instanceof E.JSArray)) complain("Arguments must be an array");
  elementsOf(list, (v, i) => void values.push(required(v, "sendCommand", "argument")));
  return c.send(new Wire(name), values, reply);
}

// ── making one ──

function wholeNumber(v: JS, name: string, most: u32): u32 {
  if (typeof v !== "number") refuse('The "' + name + '" property must be of type number. Received ' + E.typeOf(v));
  if (v !== v) return 0;
  if (Math.floor(v) !== v) refuse('The "' + name + '" property must be of type integer. Received number');
  return v >= 0 && v <= most ? v >>> 0 : outOfRange(name, ">= 0 and <= " + most, v);
}

function credential(name: string, encoded: string): string {
  const bytes = percentDecoded(encoded, false)!;
  if (validUtf8(bytes) !== null) return latin1(bytes);
  const message = "The " + name + " in the Redis URL does not decode to UTF-8. Encode it with encodeURIComponent().";
  throw errorWithCode(realm.uriErrorProto, "ERR_INVALID_URI", message);
}

function readOptions(from: JSObject, into: Config): void {
  const amount = (name: Atom, otherwise: u32): u32 => {
    const v = option(from, name);
    return v === undefined ? otherwise : wholeNumber(v, name, 4294967295);
  };
  const flag = (name: Atom, otherwise: boolean): boolean => {
    const v = option(from, name);
    return v === undefined ? otherwise : E.toBoolean(v);
  };
  into.idleTimeout = amount("idleTimeout", into.idleTimeout);
  into.connectionTimeout = amount("connectionTimeout", into.connectionTimeout);
  into.reconnects = flag("autoReconnect", true);
  into.mostRetries = amount("maxRetries", into.mostRetries);
  into.queuesOffline = flag("enableOfflineQueue", true);
  into.pipelines = flag("enableAutoPipelining", into.pipelines);
}

function databaseIn(path: string): u32 {
  const digits = path.slice(path.startsWith("/+") ? 2 : 1);
  if (path.length <= 1) return 0;
  if (digits !== "" && [...digits].every(c => c >= "0" && c <= "9") && Number(digits) <= 4294967295) return Number(digits) >>> 0;
  return refuse('Invalid database number in Redis URL: "' + path.slice(1) + '"');
}

function noteOnDefault(): string {
  const all = E.toObject(E.getV(realm.global.getProp("process"), "env"));
  if (all.hasOwn("REDIS_URL")) return " (REDIS_URL is empty)";
  return all.hasOwn("VALKEY_URL") ? " (VALKEY_URL is empty)" : " (REDIS_URL is not set)";
}

function construct(given: JS, options: JS, into: E.Shape): RedisClient {
  const found = given == null ? variable("REDIS_URL") || variable("VALKEY_URL") : E.toStr(given), isDefault = given == null && found === "";
  const text = isDefault ? "valkey://localhost:6379" : found, hasScheme = text.includes("://");
  if (text === "") refuse("Invalid URL format");
  if (!hasScheme && text.length > 2048 - 9) refuse("URL is too long.");
  const url = parsed(toWellFormed(hasScheme ? text : "valkey://" + text), null) ?? refuse("Invalid URL format");
  const protocol = url.protocol.slice(0, -1), isPath = protocol.endsWith("unix"), config = new Config();
  if (!PROTOCOLS.includes(protocol)) complain("Expected url protocol to be one of " + PROTOCOLS.join(", "));
  config.username = credential("username", url.username);
  config.password = credential("password", url.password);
  if (isPath && url.pathname === "") refuse("Expected unix socket path after valkey+unix:// or valkey+tls+unix://");
  if (!isPath && url.port === "0") refuse("Port 0 is not valid for TCP connections");
  config.pipelines = ["", "0", "false"].includes(variable("BUN_FEATURE_FLAG_DISABLE_REDIS_AUTO_PIPELINING"));
  if (options instanceof JSObject) readOptions(options, config);
  const tls = options instanceof JSObject ? option(options, "tls") : undefined;
  if (tls != null && typeof tls !== "boolean" && !(tls instanceof JSObject)) wrong("tls", "tls", "boolean or object");
  const check = tls instanceof JSObject ? option(tls, "checkServerIdentity") : undefined;
  if (check != null && !E.isCallable(check))
    refuse('The "tls.checkServerIdentity" property must be of type function. Received ' + E.typeOf(check));
  const otherwise = (): Security => (check == null ? wrong("tls", "tls", "object") : usualSecurity(false));
  const security = tls instanceof JSObject ? (securityFrom(tls, false) ?? otherwise()) : null;
  config.database = isPath ? 0 : databaseIn(url.pathname);
  const isSecure = E.toBoolean(tls) || protocol.includes("tls") || protocol === "rediss" || protocol === "valkeys";
  const port = isPath ? 0 : url.port === "" ? 6379 : Number(url.port) & 0xffff;
  const place = new Place(isPath ? url.pathname : url.hostname, port, isDefault ? noteOnDefault() : "", isSecure, security);
  return new RedisClient(into, config, place, check == null ? null : new Listener(check));
}

function listenerFor(c: RedisClient, v: JS): Listener {
  c.client.isClaimed ||= E.isCallable(v);
  return new Listener(v);
}

let shape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(shape, (shape = it)), () => E.NO_SHAPE);

function defineClass(): JSObject {
  const c = new Native<RedisClient>("RedisClient", v => (v instanceof RedisClient ? v : null));
  for (const row of COMMANDS.split("|")) {
    const words = row.split(" "), name = atom(words[0]), how = words[1], arity = (how.charCodeAt(0) - 48) & 7;
    const command = new Command(name, how, words.slice(2));
    if (how[1] === "f") c.method(name, arity, (self, args) => command.fixed(self, args));
    else if (how[1] === "m") c.method(name, arity, (self, args) => command.members(self, args));
    else if (how[1] === "c") c.method(name, arity, (self, args) => command.count(self, args));
    else if (how[1] === "h") c.method(name, arity, (self, args) => command.increment(self, args));
    else if (how[1] !== "*") c.method(name, arity, (self, args) => command.many(self, args));
    else if (name === "bufferedAmount") c.getter(name, self => self.buffered);
    else if (name === "connected") c.getter(name, self => self.client.isConnected);
    else if (name === "onclose")
      c.field(name, self => self.onClose?.f, (self, v) => void ((self.onClose = listenerFor(self, v)), self.stayIfAwaited()));
    else if (name === "onconnect")
      c.field(name, self => self.onConnect?.f, (self, v) => void ((self.onConnect = listenerFor(self, v)), self.stayIfAwaited()));
    else c.method(name, arity, (self, args) => command.run(self, args));
  }
  const made = c.finish(0, (args, into) => construct(args.at(0), args.at(1), into));
  shape = E.rootShape(c.proto);
  return made;
}

export function defineValkey(into: JSObject): void {
  expose(into, "redisClass", 0, () => defineClass());
  // It is not for whichever graph asks first.
  expose(into, "newRedis", 0, () => inGraph<JS>(null, () => construct(undefined, undefined, shape)));
  expose(into, "preconnectRedis", 1, (self, args) => {
    const client = args.at(0);
    return void (client instanceof RedisClient && client.ensureDialing(false));
  });
}
