// The methods of Bun.RedisClient, as in js_valkey_functions.rs. The checks come in the same order.
// Each takes the client, its own "name" and the "wire" name of its command, and the arguments.
const { invalidArgument, outOfMemory } = require("./databases");
const { codedError } = require("./errors");
const { fulfilled, redisError } = require("./redis-clients");

/** Reply of command.rs, and what redisSend takes for "subscribe". */
const [VALUE, BOOL, BINARY, PAGE, BUFFER, SUBSCRIPTION] = [0, 1, 2, 3, 4, 5];
const USUAL = "string or buffer";
const OPTIONS_OF_SET = /^(NX|XX|GET|KEEPTTL|[EP]X(AT)?|IFD?(EQ|NE))$/i;

const types = () => require("node:util/types");
const isList = x => typeof x === "object" && !types().isProxy(x) && Array.isArray(x);
const isText = x => typeof x === "string" || (typeof x === "object" && types().isStringObject(x));
const isBytes = x => ArrayBuffer.isView(x) || types().isAnyArrayBuffer(x);
const wrongType = (method, field, expected = USUAL) =>
  invalidArgument(`Expected ${field} to be a ${expected} for '${method}'.`);
const wrongProperty = (name, expected, x) =>
  invalidArgument(`The "${name}" property must be of type ${expected}. Received ${typeof x}`);

/** As validate_integer_range. */
function integerIn(x, name, most) {
  if (typeof x !== "number") throw wrongProperty(name, "number", x);
  if (Math.floor(x) !== x) throw wrongProperty(name, "integer", x);
  if (x >= 0 && x <= most) return x;
  throw codedError(
    RangeError,
    "ERR_OUT_OF_RANGE",
    `The value of "${name}" is out of range. It must be >= 0 and <= ${most}. Received ${x}`,
  );
}

function bytesOfBlob(blob) {
  const part = $hasBlobBrand?.(blob) ? require("./blobs").partOf(blob) : require("./enginebodies").partOfBlob(blob);
  if (part?.bytes instanceof Uint8Array) return part.bytes;
  // It throws, and knows what kind of file this is. Without a value, it could not send anything either.
  new ($inEngine("Bun.RedisClient"))("redis://localhost").set(blob);
}
/** A string or bytes, if it can be sent. */
function argumentOf(x) {
  if (typeof x === "string") return x;
  if (typeof x === "number") return `${x}`;
  if (typeof x !== "object" || x === null) return;
  if ($prelude.tellsItsLength(x)) return x;
  if (isText(x)) return `${x}`;
  if (!isBytes(x)) return $inheritsBlob(x) ? bytesOfBlob(x) : undefined;
  const bytes = (ArrayBuffer.isView(x) ? x.buffer : x).detached ? "" : $readableBytes(x);
  if (bytes === undefined) throw outOfMemory();
  return bytes;
}
function add(client, x, method, field, expected) {
  const argument = argumentOf(x);
  if (argument === undefined) throw wrongType(method, field, expected);
  client.addArgument(argument);
}
/** For a hash, which takes the text of anything else. That throws for a typed array that is detached. */
function addAny(client, x) {
  const argument = argumentOf(x);
  const isEmptyArray = argument?.length === 0 && typeof x === "object" && types().isTypedArray(x);
  client.addArgument(argument === undefined || isEmptyArray ? `${x}` : argument);
}
function addPresent(client, x, method, field) {
  if (x == null) throw wrongType(method, field);
  addAny(client, x);
}

/** Whether { buffer } asks for bytes. Undefined if it is something else. */
function bufferOption(x) {
  if (!$isObject(x) || isBytes(x) || isText(x) || isList(x) || $inheritsBlob(x)) return;
  const { buffer } = $optionsIn(x);
  if (buffer === undefined && !Object.hasOwn(x, "buffer")) return;
  if (buffer !== undefined && typeof buffer !== "boolean")
    throw invalidArgument(
      `The "options.buffer" property must be of type boolean, got ${isList(buffer) ? "array" : typeof buffer}`,
    );
  for (const key of Object.keys(x))
    if (key !== "buffer") throw invalidArgument(`Unknown option "${key}": only "buffer" is supported here`);
  return !!buffer;
}
const replyFor = options => (bufferOption(options) ? BINARY : VALUE);
function presentLength(values) {
  let { length } = values;
  while (length && values[length - 1] == null) length--;
  return length;
}
/** Takes { buffer } off the end, unless that is before "from". */
function takeReply(values, from, binary) {
  const last = presentLength(values) - 1;
  const wantsBytes = last < from ? undefined : bufferOption(values[last]);
  if (wantsBytes !== undefined) values.length = last;
  return wantsBytes ? binary : VALUE;
}
/** The prototypes of arrays may have elements. */
const at = (values, n) => (n < values.length ? values[n] : undefined);

/** Without a reply, { buffer } follows the arguments. */
const replying =
  (usual, ...fields) =>
  (client, { name, wire }, values) => {
    const reply = usual ?? replyFor(at(values, fields.length));
    for (let n = 0; n < fields.length; n++) add(client, at(values, n), name, fields[n]);
    return client.send(wire, reply);
  };
const fixed = (...fields) => replying(VALUE, ...fields);
const withOption = (...fields) => replying(undefined, ...fields);

/** "binary" is the reply that { buffer } asks for, if the method takes that. */
const variadic =
  (binary, needsKey, skipsAbsent) =>
  (client, { name, wire }, values) => {
    const reply = binary ? takeReply(values, 0, binary) : VALUE;
    if (needsKey && at(values, 0) == null) throw $ERR_MISSING_ARGS("key");
    for (let n = 0, end = needsKey ? presentLength(values) : values.length; n < end; n++)
      if (!skipsAbsent || values[n] != null) add(client, values[n], name, "additional arguments");
    return client.send(wire, reply);
  };
const strings = binary => variadic(binary, false, false);
const positional = binary => variadic(binary, true, false);
const keyFirst = binary => variadic(binary, true, true);

function members(client, { name, wire }, values) {
  if (values.length < 2) throw new Error(`${wire} requires at least a key and one member`);
  add(client, values[0], name, "key");
  for (let n = 1; n < values.length; n++) if (values[n] != null) add(client, values[n], name, "member");
  return client.send(wire, VALUE);
}
function counted(client, { name, wire }, values) {
  const rest = [at(values, 1), at(values, 2)];
  const reply = takeReply(rest, 0, BINARY);
  refuseSubscriber(client, name);
  add(client, at(values, 0), name, "key");
  if (at(rest, 0) != null) add(client, rest[0], name, "count", "number or string");
  return client.send(wire, reply);
}
function increment(client, { name, wire }, values) {
  addPresent(client, at(values, 0), name, "key");
  addPresent(client, at(values, 1), name, "field");
  if (at(values, 2) == null) throw wrongType(name, "increment", "number or string");
  client.addArgument(`${values[2]}`);
  return client.send(wire, VALUE);
}

function send(client, _, values) {
  const reply = replyFor(at(values, 2));
  const [wire, list] = [`${at(values, 0)}`, at(values, 1)];
  if (!isList(list)) throw new Error("Arguments must be an array");
  for (let n = 0, { length } = list; n < length; n++) add(client, list[n], "sendCommand", "argument");
  return client.send(wire, reply);
}
function set(client, { name, wire }, values) {
  const reply = takeReply(values, 2, BINARY);
  add(client, at(values, 0), name, "key");
  add(client, at(values, 1), name, "value", "string or buffer or number");
  let n = 2;
  while (at(values, n) != null) add(client, values[n++], name, "arguments");
  for (; n < values.length; n++)
    if (typeof values[n] === "string" && OPTIONS_OF_SET.test(values[n]))
      throw invalidArgument(`set() cannot send ${values[n].toUpperCase()} after a null or undefined argument`);
  return client.send(wire, reply);
}
function expire(client, { name, wire }, values) {
  add(client, at(values, 0), name, "key");
  client.addArgument(`${integerIn(at(values, 1), "seconds", 2 ** 31 - 1)}`);
  return client.send(wire, VALUE);
}
function hmget(client, { name, wire }, values) {
  const list = isList(at(values, 1)) && values[1];
  const reply = list ? replyFor(at(values, 2)) : takeReply(values, 1, BINARY);
  if (values.length < 2) throw new Error("HMGET requires at least a key and one field");
  add(client, values[0], name, "key");
  if (!list) for (let n = 1, end = presentLength(values); n < end; n++) add(client, values[n], name, "field");
  else if (!list.length) throw new Error("HMGET requires at least one field");
  else for (let n = 0, { length } = list; n < length; n++) add(client, list[n], name, "field");
  return client.send(wire, reply);
}
function addPairs(client, list, from, method) {
  for (let n = from, { length } = list; n < length; n += 2)
    (addPresent(client, list[n], method, "field"), addAny(client, list[n + 1]));
}
function hset(client, { name, wire }, values) {
  addPresent(client, at(values, 0), name, "key");
  const fields = at(values, 1);
  if (isList(fields)) {
    if (fields.length % 2) throw new Error("Array must have an even number of elements (field-value pairs)");
    addPairs(client, fields, 0, name);
  } else if ($isObject(fields) && !isBytes(fields) && !$inheritsBlob(fields)) {
    for (const key of Object.keys(fields)) {
      const value = fields[key];
      // A getter may have deleted it.
      if (value !== undefined || key in fields) (client.addArgument(key), addAny(client, value));
    }
  } else {
    if (values.length < 3) throw new Error("HSET requires at least key, field, and value arguments");
    if (!(values.length % 2)) throw new Error("HSET requires field-value pairs (even number of arguments after key)");
    addPairs(client, values, 1, name);
  }
  if (client.gathered.length === 1) throw new Error("HSET requires at least one field-value pair");
  return client.send(wire, VALUE);
}
function ping(client, { name, wire }, values) {
  const reply = replyFor(at(values, 1));
  if (at(values, 0) != null) add(client, values[0], name, "message");
  return client.send(wire, reply);
}

function publish(client, { name, wire }, values) {
  if (!isText(at(values, 0))) throw wrongType(name, "channel", "string");
  add(client, values[0], name, "channel");
  add(client, at(values, 1), name, "message");
  return client.send(wire, VALUE);
}
/** A string, or else bytes that are no UTF-8. */
function textOf(bytes) {
  const text = bytes.toString();
  return Buffer.from(text).equals(bytes) ? text : bytes;
}
function channelOf(x, method) {
  const channel = argumentOf(x);
  if (channel === undefined) throw wrongType(method, "channel", "string");
  return typeof channel === "string"
    ? channel.toWellFormed()
    : textOf(Buffer.concat([new Uint8Array(channel.buffer, channel.byteOffset, channel.byteLength)]));
}
function channelsOf(x, method) {
  if (!isList(x)) return [channelOf(x, method)];
  const channels = [];
  for (let n = 0, { length } = x; n < length; n++) $arrayPush(channels, channelOf(x[n], method));
  if (!channels.length) throw invalidArgument(`${method} requires at least one channel`);
  return channels;
}
function subscribe(client, { name, wire }, values) {
  const [given, listener] = [at(values, 0), at(values, 1)];
  if (typeof listener !== "function") throw wrongType(name, "listener", "function");
  if (!isText(given) && !isList(given)) throw wrongType(name, "channel", "string or array");
  // A client that refuses the command must not keep the listener either.
  client.ensureDialing();
  let refusal = client.refusal();
  if (refusal) return refusal;
  const channels = channelsOf(given, name);
  if (channels.some(channel => typeof channel !== "string")) throw wrongType(name, "channel", "UTF-8 string");
  if ((refusal = client.refusal())) return refusal;
  for (const channel of channels) client.addArgument(channel);
  for (const channel of channels) client.addListener(channel, listener);
  return client.send(wire, SUBSCRIPTION);
}
function unsubscribe(client, { name, wire }, values) {
  if (!client.mayUnsubscribe)
    throw redisError("INVALID_STATE", "RedisClient.prototype.unsubscribe can only be called while in subscriber mode.");
  const [given, listener] = [at(values, 0), at(values, 1)];
  if (!values.length) client.removeAllListeners();
  else if (values.length === 2 ? listener !== undefined : isText(given) && typeof listener === "function") {
    if (!isText(given)) throw wrongType(name, "channel", "string");
    if (typeof listener !== "function") throw wrongType(name, "listener", "function");
    const channel = channelOf(given, name);
    if (!client.removeListener(channel, listener)) return fulfilled();
    client.addArgument(channel);
  } else {
    if (!isText(given) && !isList(given)) throw wrongType(name, "channel", "string or array");
    for (const channel of channelsOf(given, name)) {
      if (typeof channel === "string") client.removeListeners(channel);
      client.addArgument(channel);
    }
  }
  return client.send(wire, VALUE);
}

const connect = client => client.connect(false);
const close = client => void client.close();
function duplicate(client) {
  const other = require("./redis").clientWith(client.settings);
  return client.isConnected ? other.connect(true) : fulfilled(other.wrapper);
}

const FOR_SUBSCRIBERS = /^(client|close|connect|duplicate|ping|pubsub|send|p?(un)?subscribe)$/;
function refuseSubscriber(client, name) {
  if (client.isSubscriber)
    throw redisError("INVALID_STATE", `RedisClient.prototype.${name} cannot be called while in subscriber mode.`);
}

/** The length of each, what it does, and its command if that has another name. */
const METHODS = {
  append: [0, fixed("key", "value")],
  bitcount: [0, fixed("key")],
  bitfield: [1, strings()],
  bitop: [3, strings()],
  bitpos: [2, strings()],
  blmove: [5, strings(BINARY)],
  blmpop: [3, strings(BINARY)],
  blpop: [2, strings(BINARY)],
  brpop: [2, strings(BINARY)],
  brpoplpush: [3, withOption("source", "destination", "timeout")],
  bzmpop: [3, strings(BINARY)],
  bzpopmax: [2, strings(BINARY)],
  bzpopmin: [2, strings(BINARY)],
  client: [1, strings(BINARY)],
  close: [0, close],
  command: [0, strings(BINARY)],
  config: [1, strings(BINARY)],
  connect: [0, connect],
  copy: [0, strings()],
  dbsize: [0, fixed()],
  debug: [1, strings()],
  decr: [1, fixed("key")],
  decrby: [2, fixed("key", "decrement")],
  del: [1, keyFirst()],
  dump: [0, replying(BINARY, "key")],
  duplicate: [0, duplicate],
  echo: [1, withOption("message")],
  eval: [2, strings(BINARY)],
  evalsha: [2, strings(BINARY)],
  exists: [1, replying(BOOL, "key")],
  expire: [2, expire],
  expireat: [2, fixed("key", "timestamp")],
  expiretime: [0, fixed("key")],
  fcall: [2, strings(BINARY)],
  flushall: [0, strings()],
  flushdb: [0, strings()],
  function: [1, strings(BINARY)],
  geoadd: [4, strings()],
  geodist: [3, strings()],
  geohash: [2, strings()],
  geopos: [2, strings()],
  geosearch: [3, strings(BINARY)],
  geosearchstore: [4, strings()],
  get: [1, withOption("key")],
  getbit: [2, fixed("key", "offset")],
  getBuffer: [1, replying(BUFFER, "key"), "GET"],
  getdel: [0, withOption("key")],
  getex: [0, strings(BINARY)],
  getrange: [3, withOption("key", "start", "end")],
  getset: [0, withOption("key", "value")],
  hdel: [2, keyFirst()],
  hexists: [2, replying(BOOL, "key", "field")],
  hexpire: [3, strings()],
  hexpireat: [3, strings()],
  hexpiretime: [2, strings()],
  hget: [2, withOption("key", "field")],
  hgetall: [0, withOption("key")],
  hgetdel: [2, strings(BINARY)],
  hgetex: [2, strings(BINARY)],
  hincrby: [3, increment],
  hincrbyfloat: [3, increment],
  hkeys: [0, withOption("key")],
  hlen: [0, fixed("key")],
  hmget: [2, hmget],
  hmset: [2, hset],
  hpersist: [2, strings()],
  hpexpire: [3, strings()],
  hpexpireat: [3, strings()],
  hpexpiretime: [2, strings()],
  hpttl: [2, strings()],
  hrandfield: [1, keyFirst(BINARY)],
  hscan: [2, keyFirst(PAGE)],
  hset: [2, hset],
  hsetex: [3, strings()],
  hsetnx: [3, replying(BOOL, "key", "field", "value")],
  hstrlen: [0, fixed("key", "field")],
  httl: [2, strings()],
  hvals: [0, withOption("key")],
  incr: [1, fixed("key")],
  incrby: [2, fixed("key", "increment")],
  incrbyfloat: [2, fixed("key", "increment")],
  increx: [1, keyFirst()],
  info: [0, strings()],
  keys: [0, withOption("key")],
  lastsave: [0, fixed()],
  lcs: [2, strings(BINARY)],
  lindex: [2, withOption("key", "index")],
  linsert: [4, strings()],
  llen: [0, fixed("key")],
  lmove: [4, strings(BINARY)],
  lmpop: [2, strings(BINARY)],
  lpop: [0, keyFirst(BINARY)],
  lpos: [2, strings()],
  lpush: [0, keyFirst()],
  lpushx: [0, keyFirst()],
  lrange: [3, withOption("key", "start", "stop")],
  lrem: [3, fixed("key", "count", "element")],
  lset: [3, fixed("key", "index", "element")],
  ltrim: [3, fixed("key", "start", "stop")],
  mget: [0, positional(BINARY)],
  mset: [0, strings()],
  msetnx: [0, strings()],
  object: [2, strings()],
  persist: [0, fixed("key")],
  pexpire: [2, fixed("key", "milliseconds")],
  pexpireat: [2, fixed("key", "milliseconds-timestamp")],
  pexpiretime: [0, fixed("key")],
  pfadd: [0, fixed("key", "value")],
  pfcount: [1, strings()],
  pfmerge: [1, strings()],
  ping: [0, ping],
  psetex: [3, fixed("key", "milliseconds", "value")],
  psubscribe: [0, strings()],
  pttl: [0, fixed("key")],
  publish: [0, publish],
  pubsub: [0, strings(BINARY)],
  punsubscribe: [0, strings()],
  randomkey: [0, withOption()],
  rename: [2, fixed("key", "newkey")],
  renamenx: [2, fixed("key", "newkey")],
  rpop: [0, keyFirst(BINARY)],
  rpoplpush: [2, withOption("source", "destination")],
  rpush: [0, keyFirst()],
  rpushx: [0, keyFirst()],
  sadd: [2, members],
  scan: [0, strings(PAGE)],
  scard: [0, fixed("key")],
  script: [0, strings(BINARY)],
  sdiff: [1, strings(BINARY)],
  sdiffstore: [2, strings()],
  select: [0, strings()],
  send: [2, send],
  set: [2, set],
  setbit: [3, fixed("key", "offset", "value")],
  setex: [3, fixed("key", "seconds", "value")],
  setnx: [0, fixed("key", "value")],
  setrange: [3, fixed("key", "offset", "value")],
  sinter: [1, strings(BINARY)],
  sintercard: [1, strings()],
  sinterstore: [2, strings()],
  sismember: [2, replying(BOOL, "key", "value")],
  smembers: [1, withOption("key")],
  smismember: [2, strings()],
  smove: [0, replying(BOOL, "source", "destination", "member")],
  sort: [1, strings(BINARY)],
  spop: [1, counted],
  spublish: [0, fixed("channel", "message")],
  srandmember: [1, counted],
  srem: [2, members],
  sscan: [2, strings(PAGE)],
  strlen: [0, fixed("key")],
  subscribe: [0, subscribe],
  substr: [0, withOption("key", "start", "end")],
  sunion: [1, strings(BINARY)],
  sunionstore: [2, strings()],
  time: [0, fixed()],
  touch: [0, keyFirst()],
  ttl: [1, fixed("key")],
  type: [1, fixed("key")],
  unlink: [0, keyFirst()],
  unsubscribe: [0, unsubscribe],
  wait: [2, fixed("numreplicas", "timeout")],
  xack: [3, strings()],
  xadd: [3, strings()],
  xautoclaim: [5, strings(PAGE)],
  xclaim: [5, strings(BINARY)],
  xdel: [2, strings()],
  xgroup: [2, strings()],
  xinfo: [2, strings(BINARY)],
  xlen: [1, fixed("key")],
  xpending: [2, strings(BINARY)],
  xrange: [3, strings(BINARY)],
  xread: [3, strings(BINARY)],
  xreadgroup: [6, strings(BINARY)],
  xrevrange: [3, strings(BINARY)],
  xsetid: [2, strings()],
  xtrim: [3, strings()],
  zadd: [3, strings()],
  zcard: [0, fixed("key")],
  zcount: [3, fixed("key", "min", "max")],
  zdiff: [1, strings(BINARY)],
  zdiffstore: [2, strings()],
  zincrby: [3, fixed("key", "increment", "member")],
  zinter: [2, strings(BINARY)],
  zintercard: [1, strings()],
  zinterstore: [3, strings()],
  zlexcount: [3, fixed("key", "min", "max")],
  zmpop: [2, strings(BINARY)],
  zmscore: [0, positional()],
  zpopmax: [0, keyFirst(BINARY)],
  zpopmin: [0, keyFirst(BINARY)],
  zrandmember: [0, keyFirst(BINARY)],
  zrange: [3, strings(BINARY)],
  zrangebylex: [3, keyFirst(BINARY)],
  zrangebyscore: [3, strings(BINARY)],
  zrangestore: [4, strings()],
  zrank: [0, keyFirst()],
  zrem: [2, keyFirst()],
  zremrangebylex: [3, fixed("key", "min", "max")],
  zremrangebyrank: [3, fixed("key", "start", "stop")],
  zremrangebyscore: [3, fixed("key", "min", "max")],
  zrevrange: [3, strings(BINARY)],
  zrevrangebylex: [3, keyFirst(BINARY)],
  zrevrangebyscore: [3, strings(BINARY)],
  zrevrank: [0, keyFirst()],
  zscan: [2, strings(PAGE)],
  zscore: [0, fixed("key", "value")],
  zunion: [2, strings(BINARY)],
  zunionstore: [3, strings()],
};

class Method {
  constructor(name, length, body, wire = name.toUpperCase()) {
    [this.name, this.length, this.body, this.wire] = [name, length, body, wire];
    this.isForSubscribers = FOR_SUBSCRIBERS.test(name);
  }
  run(client, values) {
    if (!this.isForSubscribers) refuseSubscriber(client, this.name);
    const { gathered, given } = client;
    ((client.gathered = undefined), (client.given = values));
    try {
      return this.body(client, this, values);
    } finally {
      ((client.gathered = gathered), (client.given = given));
    }
  }
}
const methods = () => Object.keys(METHODS).map(name => new Method(name, ...METHODS[name]));

module.exports = { integerIn, methods, textOf };
