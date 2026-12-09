// From Bun's src/js/internal/sql/options by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $getByIdDirect, $inheritsBlob, $isCallable, $isObject, $putByValDirect } = require("internal/node-natives");
var { defineProperty: ObjectDefineProperty, getPrototypeOf: ObjectGetPrototypeOf, hasOwn: ObjectHasOwn, prototype: ObjectPrototype } = Object, kInspectCustom = Symbol.for("nodejs.util.inspect.custom"), env = Bun.env;
function envVar(name) {
  return ObjectHasOwn(env, name) ? env[name] : void 0;
}
var SQLITE_MEMORY = ":memory:", REDACTED = "[REDACTED]", SCHEME = /^[a-z][a-z0-9+.-]*$/i, SUPPORTED_ADAPTERS = '"postgres", "sqlite", "mysql", "mariadb"';
function decodeIfValid(value) {
  if (value)
    return decodeURIComponent(value);
  return null;
}
function normalizeSSLMode(value) {
  if (!value)
    return 0 /* disable */;
  switch (value = (value + "").toLowerCase(), value) {
    case "disable":
    case "disabled":
      return 0 /* disable */;
    case "allow":
    case "prefer":
    case "preferred":
      return 1 /* prefer */;
    case "require":
    case "required":
      return 2 /* require */;
    case "verify-ca":
    case "verify_ca":
      return 3 /* verify_ca */;
    case "verify-full":
    case "verify_full":
    case "verify-identity":
    case "verify_identity":
      return 4 /* verify_full */;
    default:
      break;
  }
  throw $ERR_INVALID_ARG_VALUE("sslmode", value, "must be one of: disable, allow, prefer, require, verify-ca, verify-full");
}
function adapterFromScheme(scheme) {
  switch (scheme) {
    case "postgres":
    case "postgresql":
      return "postgres";
    case "mysql":
    case "mysql2":
      return "mysql";
    case "mariadb":
      return "mariadb";
    case "file":
    case "sqlite":
      return "sqlite";
    default:
      return null;
  }
}
function isServer(adapter) {
  return adapter !== null && adapter !== "sqlite";
}
function isMySQL(adapter) {
  return adapter === "mysql" || adapter === "mariadb";
}
var SQLITE_PREFIXES = ["sqlite://", "sqlite:", "file://", "file:"];
function sqlitePrefix(value) {
  let start = value.slice(0, 9).toLowerCase();
  for (let prefix of SQLITE_PREFIXES)
    if (start.startsWith(prefix))
      return prefix;
  return "";
}
function schemeOf(target) {
  if (target instanceof URL)
    return target.protocol.slice(0, -1);
  if (target === SQLITE_MEMORY || sqlitePrefix(target))
    return "sqlite";
  let end = target.indexOf("://");
  return end === -1 ? "" : target.slice(0, end).trim().toLowerCase();
}
var ENVIRONMENT_URLS = [
  [null, "DATABASE_URL", "DATABASEURL", "TLS_DATABASE_URL"],
  ["postgres", "POSTGRES_URL", "PGURL", "PG_URL", "TLS_POSTGRES_DATABASE_URL"],
  ["mysql", "MYSQL_URL", "MYSQLURL", "TLS_MYSQL_DATABASE_URL"],
  ["mariadb", "MARIADB_URL", "MARIADBURL", "TLS_MARIADB_DATABASE_URL"],
  ["sqlite", "SQLITE_URL", "SQLITEURL"]
];
function urlFromEnvironment(adapter, server) {
  let requireTLS = !1, passedOver = null, empty, unset;
  for (let row of ENVIRONMENT_URLS) {
    let implied = row[0];
    if (implied && (adapter ? implied !== adapter : server && implied === "sqlite"))
      continue;
    for (let i = 1;i < row.length; i++) {
      let name = row[i], url = envVar(name);
      if (!url) {
        if (server)
          continue;
        if (url === "")
          empty ??= name;
        else if (i === 1)
          unset ??= name;
        continue;
      }
      let tls = name.startsWith("TLS_"), named = adapterFromScheme(schemeOf(url)), foreign = !server && !implied && adapter && named && named !== adapter && !(isMySQL(named) && isMySQL(adapter));
      if (foreign && adapter !== "sqlite" && named !== "sqlite") {
        if (URL.parse(url)?.hostname) {
          passedOver ??= [url, tls];
          continue;
        }
      } else if (foreign || server && named === "sqlite") {
        requireTLS ||= tls;
        continue;
      }
      return [url, named === "sqlite" ? named : implied, requireTLS || tls, passedOver];
    }
  }
  return [null, null, requireTLS, passedOver, empty ? empty + " is empty" : unset && unset + " is not set"];
}
function hasServerOption(options) {
  return !!(options.hostname || options.host || options.port || options.username || options.user || options.password || options.pass || options.database || options.db || options.path || options.socket || options.tls || options.ssl);
}
var TARGET_OPTIONS = ["adapter", "filename", "url"], SQLITE_OPTIONS = ["readonly", "create", "safeIntegers"], SERVER_OPTIONS = [
  "hostname",
  "host",
  "port",
  "username",
  "user",
  "password",
  "pass",
  "database",
  "db",
  "path",
  "socket",
  "tls",
  "ssl",
  "connection",
  "max",
  "idleTimeout",
  "idle_timeout",
  "connectionTimeout",
  "connection_timeout",
  "connectTimeout",
  "connect_timeout",
  "maxLifetime",
  "max_lifetime",
  "bigint",
  "prepare",
  "allowPublicKeyRetrieval",
  "foundRows",
  "channelBinding",
  "transform",
  "onconnect",
  "onclose"
];
function isFromObjectPrototype(object, name) {
  if (!ObjectHasOwn(ObjectPrototype, name))
    return !1;
  while (object && object !== ObjectPrototype && !ObjectHasOwn(object, name))
    object = ObjectGetPrototypeOf(object);
  return !object || object === ObjectPrototype;
}
function readInherited(options, source, names) {
  for (let name of names) {
    if (ObjectHasOwn(options, name) || isFromObjectPrototype(source, name))
      continue;
    let value = source[name];
    if (value !== void 0)
      options[name] = value;
  }
}
function textOfForeignURL(value) {
  if (typeof value !== "object" || value === null || value instanceof URL)
    return value;
  return require("internal/bun/url").isURL(value) ? value.href : value;
}
function resolveTarget(first, second) {
  let target = null;
  if (typeof first === "object" && first && !ObjectHasOwn(first, "href"))
    first = textOfForeignURL(first);
  if (typeof first === "string" || first instanceof URL)
    target = first, first = void 0;
  let readsEnvironment = target === null, options = { __proto__: null, ...first, ...second }, inherits = first ? null : second;
  if (inherits)
    readInherited(options, inherits, TARGET_OPTIONS);
  let adapterOption = options.adapter || null;
  if (adapterOption && adapterOption !== "postgres" && adapterOption !== "sqlite" && !isMySQL(adapterOption))
    throw Error(`Unsupported adapter: ${adapterOption}. Supported adapters: ${SUPPORTED_ADAPTERS}`);
  let filename = !adapterOption || adapterOption === "sqlite" ? options.filename : void 0;
  target = textOfForeignURL(filename || options.url || target || null);
  let adapter = adapterOption || target && adapterFromScheme(schemeOf(target));
  if (inherits) {
    if (adapterOption === "sqlite")
      readInherited(options, inherits, SQLITE_OPTIONS);
    else if (adapterOption || adapter !== "sqlite" && readsEnvironment && isServer(urlFromEnvironment(null, !1)[1]))
      readInherited(options, inherits, SERVER_OPTIONS);
  }
  if (!adapter && filename && !hasServerOption(options))
    adapter = "sqlite";
  let requireTLS = !1, passedOver = null, whyNoTarget = "the URL is empty";
  if (readsEnvironment) {
    let namesServer = adapter !== "sqlite" && !!(target || options.hostname || options.host || options.path || options.socket), url, implied;
    if ([url, implied, requireTLS, passedOver, whyNoTarget] = urlFromEnvironment(adapterOption, namesServer), target ||= url, target)
      passedOver = null;
    if (!adapter || !adapterOption && implied && isMySQL(adapter) && isMySQL(implied))
      adapter = implied;
  }
  if (!adapter) {
    let scheme = target === null ? "" : schemeOf(target);
    if (adapter = scheme === "" || scheme === "http" || scheme === "https" || scheme === "ftp" ? "postgres" : adapterFromScheme(scheme), !adapter) {
      let named = SCHEME.test(scheme) ? scheme : REDACTED;
      throw Error(`Unsupported protocol: ${named}. Supported adapters: ${SUPPORTED_ADAPTERS}`);
    }
  }
  return [adapter, options, target, requireTLS, passedOver, whyNoTarget];
}
function refuseRequiredChannelBinding(adapter, channelBinding) {
  if (channelBinding === "require")
    throw $ERR_INVALID_ARG_VALUE("channelBinding", channelBinding, `is not supported by the ${adapter} adapter: channel binding is a PostgreSQL feature`);
}
function parseSQLiteOptions(target, options) {
  if ("readOnly" in options)
    throw TypeError('Misspelled option "readOnly" should be "readonly"');
  let filename = (target instanceof URL ? target.href : target || "").trim(), prefix = sqlitePrefix(filename), access = 0, channelBinding = options.channelBinding, queryIndex = filename.indexOf("?");
  if (queryIndex !== -1) {
    let query = filename.slice(queryIndex + 1);
    filename = filename.slice(0, queryIndex);
    let fragmentIndex = query.indexOf("#");
    if (fragmentIndex !== -1) {
      if (new URLSearchParams(query.slice(fragmentIndex + 1)).getAll("mode").includes("ro"))
        access = 1;
      query = query.slice(0, fragmentIndex);
    }
    let parameters = new URLSearchParams(query);
    channelBinding ||= parameters.get("channel_binding");
    for (let mode of parameters.getAll("mode")) {
      if (mode === "memory")
        continue;
      let rank = mode === "ro" ? 1 : mode === "rw" ? 2 : mode === "rwc" ? 3 : 0;
      if (rank === 0)
        throw $ERR_INVALID_ARG_VALUE("mode", mode, "must be one of: ro, rw, rwc, memory");
      if (access === 0 || rank < access)
        access = rank;
    }
  }
  if (refuseRequiredChannelBinding("sqlite", channelBinding), filename.toLowerCase() === "sqlite:memory")
    filename = SQLITE_MEMORY;
  else if (prefix === "file://")
    try {
      filename = Bun.fileURLToPath(filename);
    } catch {
      filename = filename.slice(prefix.length);
    }
  else
    filename = filename.slice(prefix.length);
  let sqliteOptions = {
    ...options,
    adapter: "sqlite",
    filename: filename || SQLITE_MEMORY
  };
  if (access !== 0) {
    if (options.readonly === void 0)
      sqliteOptions.readonly = access === 1;
    if (access !== 1 && options.create === void 0)
      sqliteOptions.create = access === 3;
  }
  if (options.readwrite !== void 0 && !options.readwrite)
    sqliteOptions.readonly = !0;
  let safeIntegers = options.safeIntegers ?? options.bigint;
  if (safeIntegers !== void 0)
    sqliteOptions.safeIntegers = safeIntegers;
  let transform = options.transform;
  if (transform != null)
    sqliteOptions.transform = parseTransform(transform);
  return sqliteOptions;
}
function withoutSecrets(value) {
  let start = value.indexOf("://") + 3;
  if (!SCHEME.test(value.slice(0, start - 3)))
    return REDACTED;
  return value.slice(0, start) + (value.startsWith(SQLITE_MEMORY, start) ? SQLITE_MEMORY : REDACTED);
}
function parseServerUrl(target, adapter, adapterOption) {
  let url;
  if (target instanceof URL)
    url = target;
  else {
    let value = target.includes("://") ? target : `${adapter}://${target}`;
    try {
      url = new URL(value);
    } catch {
      let start = value.indexOf("://") + 3, end = start;
      while (end < value.length && value[end] !== "/" && value[end] !== "?" && value[end] !== "#")
        end++;
      let host = Math.max(start, value.lastIndexOf("@", end) + 1);
      if (end > start && (host === end || value[host] === ":")) {
        let withHost = URL.parse(`${value.slice(0, host)}localhost${value.slice(host)}`);
        if (withHost)
          return [withHost, ""];
      }
      let input = withoutSecrets(value);
      if (adapterOption && value.includes("sqlite"))
        throw Error(`Invalid URL '${input}' for ${adapterOption}. Did you mean to specify \`{ adapter: "sqlite" }\`?`);
      let error = TypeError("Invalid URL");
      throw $putByValDirect(error, "code", "ERR_INVALID_URL"), $putByValDirect(error, "input", input), error;
    }
  }
  let hostname = url.hostname;
  return [url, hostname.startsWith("%2F") || hostname.startsWith("%2f") ? decodeURIComponent(hostname) : hostname];
}
var QUERY_OPTIONS = {
  __proto__: null,
  path: "path",
  socket: "path",
  connect_timeout: "connectionTimeout",
  idle_timeout: "idleTimeout",
  max_lifetime: "maxLifetime",
  max: "max",
  prepare: "prepare",
  foundrows: "foundRows",
  channel_binding: "channelBinding"
}, LIBPQ_OPTIONS = {
  __proto__: null,
  host: "hostname",
  port: "port",
  user: "username",
  password: "password",
  dbname: "database"
}, LIBPQ_TLS_OPTIONS = {
  __proto__: null,
  sslrootcert: "caFile",
  sslcert: "certFile",
  sslkey: "keyFile",
  sslpassword: "passphrase"
};
function isLibpqClientKeyword(key, value) {
  switch (key) {
    case "keepalives":
    case "keepalives_idle":
    case "keepalives_interval":
    case "keepalives_count":
    case "tcp_user_timeout":
    case "target_session_attrs":
    case "load_balance_hosts":
    case "fallback_application_name":
    case "sslnegotiation":
    case "sslcompression":
      return !0;
    case "gssencmode":
      return value !== "require";
    default:
      return !1;
  }
}
function setStartupParameter(parameters, name, key, raw) {
  let value = `${raw}`;
  if (key.includes("\x00") || value.includes("\x00"))
    throw $ERR_INVALID_ARG_VALUE(name, REDACTED, "must not contain null bytes");
  parameters[key] = value;
}
function readUrlQuery(url, isPostgres, parameters) {
  let query = { __proto__: null }, queryObject = { __proto__: null, ...url.searchParams.toJSON() };
  for (let key in queryObject) {
    let value = `${queryObject[key]}`, lowerKey = key.toLowerCase(), option;
    if (lowerKey === "sslmode" || lowerKey === "ssl-mode" || lowerKey === "ssl_mode")
      query.sslMode = normalizeSSLMode(value);
    else if (lowerKey === "ssl" || lowerKey === "tls") {
      let lowerValue = value.toLowerCase();
      if (lowerValue === "true" || lowerValue === "1")
        query.tls ||= !0;
      else if (lowerValue === "false" || lowerValue === "0")
        query.sslMode = 0 /* disable */;
      else if (lowerValue)
        query.sslMode = normalizeSSLMode(lowerValue);
    } else if (option = QUERY_OPTIONS[lowerKey] || isPostgres && LIBPQ_OPTIONS[lowerKey]) {
      if (value)
        query[option] ||= value;
    } else if (isPostgres && (option = LIBPQ_TLS_OPTIONS[lowerKey])) {
      if (!value)
        continue;
      let tls = $isObject(query.tls) ? query.tls : query.tls = { __proto__: null };
      if (lowerKey === "sslrootcert" && value === "system")
        tls.rejectUnauthorized = !0;
      else
        tls[option] = value;
    } else if (!isPostgres || !isLibpqClientKeyword(lowerKey, value))
      setStartupParameter(parameters, `options.${key}`, key, queryObject[key]);
  }
  return query;
}
var NO_QUERY = { __proto__: null };
function envOf(prefix, name) {
  let value = envVar(`${prefix}_${name}`);
  return value || (envVar(prefix + name) ?? value);
}
function isDirectory(path) {
  try {
    return require("fs").statSync(path, { throwIfNoEntry: !1 })?.isDirectory() === !0;
  } catch {
    return !1;
  }
}
function queryFlag(value) {
  return value ? value !== "false" && value !== "0" : void 0;
}
function secondsToMilliseconds(name, value) {
  if (value == null)
    return;
  let seconds = Number(value);
  if (seconds > 2147483648 || seconds < 0 || seconds !== seconds)
    throw $ERR_INVALID_ARG_VALUE(name, seconds, "must be a non-negative integer less than 2^31");
  return seconds * 1000;
}
function parseTransform(transform) {
  let column = $isObject(transform) ? transform.column : void 0;
  if (!$isObject(transform) || $isCallable(transform) && column === void 0)
    throw $ERR_INVALID_ARG_TYPE("transform", "object", transform);
  let from, to;
  if ($isCallable(column))
    from = column;
  else if ($isObject(column))
    ({ from, to } = column);
  else if (column != null)
    throw $ERR_INVALID_ARG_TYPE("transform.column", ["function", "object"], column);
  if (from != null && !$isCallable(from))
    throw $ERR_INVALID_ARG_TYPE("transform.column.from", "function", from);
  if (to != null && !$isCallable(to))
    throw $ERR_INVALID_ARG_TYPE("transform.column.to", "function", to);
  return { undefined: transform.undefined, column: { from: from ?? void 0, to: to ?? void 0 } };
}
function inspectOptions() {
  let copy = { ...this };
  if (copy.password)
    copy.password = REDACTED;
  if ($isObject(copy.tls)) {
    let tls = { ...copy.tls };
    if (tls.key)
      tls.key = REDACTED;
    if (tls.passphrase)
      tls.passphrase = REDACTED;
    copy.tls = tls;
  }
  return copy;
}
var inspectOptionsDescriptor = {
  __proto__: null,
  value: inspectOptions,
  enumerable: !1,
  configurable: !0,
  writable: !0
};
function parseOptions(stringOrUrlOrOptions, definitelyOptionsButMaybeEmpty) {
  let [adapter, options, target, requireTLS, passedOver, whyNoTarget] = resolveTarget(stringOrUrlOrOptions, definitelyOptionsButMaybeEmpty);
  if (adapter === "sqlite")
    return parseSQLiteOptions(target, options);
  let isPostgres = adapter === "postgres", prefix = isPostgres ? "PG" : adapter === "mysql" ? "MYSQL" : "MARIADB", parameters = { __proto__: null };
  if (isPostgres) {
    let PGAPPNAME = envVar("PGAPPNAME"), PGOPTIONS = envVar("PGOPTIONS");
    if (PGAPPNAME)
      parameters.application_name = PGAPPNAME;
    if (PGOPTIONS)
      parameters.options = PGOPTIONS;
  }
  let url = null, urlHostname = "", query = NO_QUERY;
  if (target !== null)
    [url, urlHostname] = parseServerUrl(target, adapter, options.adapter), query = readUrlQuery(url, isPostgres, parameters);
  let urlPathname = url === null ? "" : url.pathname, isUnixUrl = url !== null && url.protocol === "unix:", connection = options.connection;
  if (connection && $isObject(connection))
    for (let key in connection) {
      if (isFromObjectPrototype(connection, key))
        continue;
      if (connection[key] !== void 0)
        setStartupParameter(parameters, `options.connection.${key}`, key, connection[key]);
    }
  let startupParameters = "";
  for (let key in parameters)
    startupParameters += `${key}\x00${parameters[key]}\x00`;
  let namedHost = options.hostname || options.host || query.hostname || urlHostname || envOf(prefix, "HOST"), hostname = namedHost || "localhost", port = Number(options.port || query.port || url?.port || envOf(prefix, "PORT") || (isPostgres ? 5432 : 3306));
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw $ERR_INVALID_ARG_VALUE("port", port, "must be a non-negative integer between 1 and 65535");
  let username = options.username || options.user || query.username || decodeIfValid(url?.username) || isPostgres && envVar("PGUSERNAME") || envOf(prefix, "USER") || envVar("USER") || envVar("USERNAME") || (isPostgres ? "postgres" : "root"), password = options.password || options.pass || query.password || decodeIfValid(url?.password) || envOf(prefix, "PASSWORD") || "", database = options.database || options.db || envOf(prefix, "DATABASE") || query.database || !isUnixUrl && decodeIfValid(urlPathname.slice(1)) || (isPostgres ? username : adapter === "mysql" ? "mysql" : ""), path = options.path || typeof options.socket === "string" && options.socket || query.path || isUnixUrl && urlPathname || "", hostIsPath = !path && hostname.startsWith("/");
  if (hostIsPath)
    path = hostname, hostname = "localhost";
  if (isPostgres && path && !path.includes("/.s.PGSQL.") && (hostIsPath || isDirectory(path)))
    path = `${path}/.s.PGSQL.${port}`;
  let idleTimeout = secondsToMilliseconds("options.idle_timeout", options.idleTimeout ?? options.idle_timeout ?? query.idleTimeout), connectionTimeout = secondsToMilliseconds("options.connection_timeout", options.connectionTimeout ?? options.connection_timeout ?? options.connectTimeout ?? options.connect_timeout ?? query.connectionTimeout ?? (isPostgres && envVar("PGCONNECT_TIMEOUT") || void 0)), maxLifetime = secondsToMilliseconds("options.max_lifetime", options.maxLifetime ?? options.max_lifetime ?? query.maxLifetime), max = Number(options.max ?? query.max ?? 10);
  if (max > 2147483648 || max < 1 || max !== max)
    throw $ERR_INVALID_ARG_VALUE("options.max", max, "must be a non-negative integer between 1 and 2^31");
  let prepare = (options.prepare ?? (isPostgres ? queryFlag(query.prepare) : void 0)) !== !1;
  if (!prepare && adapter === "mysql")
    throw $ERR_INVALID_ARG_VALUE("options.prepare", !1, "prepared: false is not supported in MySQL");
  let channelBinding = options.channelBinding || query.channelBinding || isPostgres && envVar("PGCHANNELBINDING") || "disable";
  if (channelBinding !== "disable" && channelBinding !== "prefer" && channelBinding !== "require")
    throw $ERR_INVALID_ARG_VALUE("channelBinding", channelBinding, "must be one of: disable, prefer, require");
  if (!isPostgres)
    refuseRequiredChannelBinding(adapter, channelBinding);
  let { onconnect, onclose, transform: transformOption } = options;
  if (onconnect !== void 0 && !$isCallable(onconnect))
    throw $ERR_INVALID_ARG_TYPE("onconnect", "function", onconnect);
  if (onclose !== void 0 && !$isCallable(onclose))
    throw $ERR_INVALID_ARG_TYPE("onclose", "function", onclose);
  let transform = transformOption != null ? parseTransform(transformOption) : void 0, sslMode = requireTLS ? 2 /* require */ : 0 /* disable */;
  if (isPostgres) {
    let envSslMode = normalizeSSLMode(envOf(prefix, "SSLMODE"));
    if (envSslMode > sslMode)
      sslMode = envSslMode;
  }
  sslMode = query.sslMode ?? sslMode;
  let passedOverMode = 0 /* disable */;
  if (passedOver !== null) {
    if (passedOver[1])
      passedOverMode = 2 /* require */;
    try {
      let unused = { __proto__: null }, asked = readUrlQuery(parseServerUrl(passedOver[0], adapter, adapter)[0], isPostgres, unused);
      if (passedOverMode = asked.sslMode ?? passedOverMode, asked.tls && passedOverMode <= 1 /* prefer */)
        passedOverMode = 2 /* require */;
    } catch {}
  }
  let tls, { tls: optionsTls, ssl: optionsSsl } = options, tlsOption = optionsTls || optionsSsl;
  if (typeof tlsOption === "string" && tlsOption)
    sslMode = normalizeSSLMode(tlsOption), passedOverMode = 0 /* disable */;
  else if (!tlsOption && (optionsTls === !1 || optionsSsl === !1))
    sslMode = 0 /* disable */, passedOverMode = 0 /* disable */;
  else if ($inheritsBlob(tlsOption))
    tls = { ca: tlsOption };
  else
    tls = tlsOption || query.tls;
  if (tls && sslMode <= 1 /* prefer */)
    sslMode = 2 /* require */;
  let tlsObject = {
    __proto__: null,
    ...query.tls,
    ...tls
  }, { rejectUnauthorized, checkServerIdentity } = tlsObject;
  if (checkServerIdentity !== void 0 && !$isCallable(checkServerIdentity))
    throw $ERR_INVALID_ARG_TYPE("tls.checkServerIdentity", "function", checkServerIdentity);
  if (sslMode !== 0 /* disable */ && sslMode < 3 /* verify_ca */) {
    if (rejectUnauthorized === !0 || rejectUnauthorized !== !1 && (tlsObject.ca || tlsObject.caFile || checkServerIdentity))
      sslMode = 4 /* verify_full */;
  }
  if (passedOverMode > sslMode)
    sslMode = passedOverMode;
  if (optionsTls && typeof optionsSsl === "string") {
    let aliasMode = normalizeSSLMode(optionsSsl);
    if (aliasMode > sslMode)
      sslMode = aliasMode;
  }
  if (isPostgres && path)
    sslMode = 0 /* disable */, tls = void 0;
  else if (sslMode !== 0 /* disable */ && (tls === void 0 || tls === !0 || $isObject(tls)))
    tlsObject.serverName ||= tlsObject.servername || hostname, tls = tlsObject;
  let ret = {
    adapter,
    hostname,
    port,
    username,
    password,
    database,
    tls,
    prepare,
    allowPublicKeyRetrieval: options.allowPublicKeyRetrieval === !0,
    foundRows: !!(options.foundRows ?? queryFlag(query.foundRows)),
    channelBinding,
    bigint: options.bigint,
    sslMode,
    query: startupParameters,
    max
  };
  if (ObjectDefineProperty(ret, kInspectCustom, inspectOptionsDescriptor), idleTimeout !== void 0)
    ret.idleTimeout = idleTimeout;
  if (connectionTimeout !== void 0)
    ret.connectionTimeout = connectionTimeout;
  if (maxLifetime !== void 0)
    ret.maxLifetime = maxLifetime;
  if (onconnect !== void 0)
    ret.onconnect = onconnect;
  if (onclose !== void 0)
    ret.onclose = onclose;
  if (transform !== void 0)
    ret.transform = transform;
  if (path)
    ret.path = path;
  else if (!namedHost && target === null) {
    let why = whyNoTarget;
    if (namedHost === "")
      why = `${prefix}${envVar(prefix + "HOST") === "" ? "" : "_"}HOST is empty`;
    if (options.hostname === "" || options.host === "")
      why = "the host name is empty";
    if (options.url === "")
      why = "the URL is empty";
    whyLocalhost.set(ret, why);
  }
  return ret;
}
var whyLocalhost = /* @__PURE__ */ new WeakMap;
function describeAddress(options) {
  let path = $getByIdDirect(options, "path");
  if (path)
    return path;
  let hostname = options.hostname, shown = /[@/=]|%40/.test(hostname) ? REDACTED : hostname, why = whyLocalhost.get(options);
  return `${shown}:${options.port}${why ? ` (${why})` : ""}`;
}
var in_default = {
  parseOptions,
  describeAddress
};
module.exports = in_default;
