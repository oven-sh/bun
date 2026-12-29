import { dlopen } from "bun:ffi";
import { estimateShallowMemoryUsageOf, jscDescribe } from "bun:jsc";
import {
  bunEnv,
  bunExe,
  expectToEndAtThrow,
  isASAN,
  isCI,
  isDebug,
  isLinux,
  libcPathForDlopen,
  nodeExe,
  nodeExeAtLeast,
  tempDir,
} from "harness";
import { createTest } from "node-harness";
import { AsyncLocalStorage } from "node:async_hooks";
import dc from "node:diagnostics_channel";
import { once } from "node:events";
import fs from "node:fs";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { PerformanceObserver } from "node:perf_hooks";
import tls from "node:tls";
import util from "node:util";
import { Worker } from "node:worker_threads";
import { Duplex, duplexPair, finished, Writable } from "stream";
import http2utils from "./helpers";
import { nodeEchoServer, TLS_CERT, TLS_OPTIONS } from "./http2-helpers";
const { describe, expect, it, beforeAll, afterAll, beforeEach, createCallCheckCtx, mock } = createTest(
  import.meta.path,
);
// bun-debug ships with ASAN but isn't named bun-asan, so isASAN is false there. Scale for either.
const ASAN_MULTIPLIER = isDebug ? 15 : isASAN ? 3 : 1;

function invalidArgTypeHelper(input) {
  if (input === null) return " Received null";

  if (typeof input == "symbol") return ` Received type symbol`;
  if (typeof input == "object")
    return ` Received an instance of ${Object.prototype.toString.call(input).split(" ")[1]?.replace("]", "")?.replace("[", "")}`;
  if (typeof input == "string") return ` Received type string ('${input}')`;
  return ` Received type ${typeof input} (${input})`;
}

function paddingStrategyName(paddingStrategy) {
  switch (paddingStrategy) {
    case http2.constants.PADDING_STRATEGY_NONE:
      return "none";
    case http2.constants.PADDING_STRATEGY_MAX:
      return "max";
    case http2.constants.PADDING_STRATEGY_ALIGNED:
      return "aligned";
  }
}

const PADDING_STRATEGIES = [
  http2.constants.PADDING_STRATEGY_NONE,
  http2.constants.PADDING_STRATEGY_MAX,
  http2.constants.PADDING_STRATEGY_ALIGNED,
];

// The runner finishes a describe that has beforeAll/afterAll hooks before it starts the next one.
// Starting the echo servers here lets the six "Client Basics" groups run as one concurrent pool.
const echoServers = new Map();
beforeAll(async () => {
  await Promise.all(
    PADDING_STRATEGIES.map(async paddingStrategy => {
      echoServers.set(paddingStrategy, await nodeEchoServer(paddingStrategy));
    }),
  );
});
afterAll(() => {
  for (const server of echoServers.values()) server.subprocess.kill(9);
});

for (const nodeExecutable of [nodeExe(), bunExe()]) {
  for (const paddingStrategy of PADDING_STRATEGIES) {
    describe.concurrent(`${path.basename(nodeExecutable)} ${paddingStrategyName(paddingStrategy)}`, () => {
      async function nodeDynamicServer(test_name, code) {
        if (!nodeExecutable) throw new Error("node executable not found");

        const tmp_dir = path.join(fs.realpathSync(tmpdir()), "http.nodeDynamicServer");
        if (!fs.existsSync(tmp_dir)) {
          fs.mkdirSync(tmp_dir, { recursive: true });
        }

        const file_name = path.join(
          tmp_dir,
          `${path.basename(nodeExecutable)}.${paddingStrategyName(paddingStrategy)}.${test_name}`,
        );
        const contents = Buffer.from(`const http2 = require("http2");
    const server = http2.createServer({ paddingStrategy: ${paddingStrategy} });
  ${code}
  server.listen(0);
  server.on("listening", () => {
    process.stdout.write(JSON.stringify(server.address()));
  });`);
        fs.writeFileSync(file_name, contents);

        const subprocess = Bun.spawn([nodeExecutable, file_name, JSON.stringify(TLS_CERT)], {
          stdout: "pipe",
          stdin: "inherit",
          stderr: "inherit",
          env: bunEnv,
        });
        subprocess.unref();
        const reader = subprocess.stdout.getReader();
        const data = await reader.read();
        const decoder = new TextDecoder("utf-8");
        const text = decoder.decode(data.value);
        const address = JSON.parse(text);
        const url = `http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}`;
        return { address, url, subprocess };
      }

      function doHttp2Request(HTTPS_SERVER, url, headers, payload, options, request_options) {
        const { promise, resolve, reject: promiseReject } = Promise.withResolvers();
        if (url.startsWith(HTTPS_SERVER)) {
          options = { ...(options || {}), rejectUnauthorized: true, ...TLS_OPTIONS };
        }

        const client = options ? http2.connect(url, options) : http2.connect(url);
        client.on("error", promiseReject);
        function reject(err) {
          promiseReject(err);
          client.close();
        }

        const req = request_options ? client.request(headers, request_options) : client.request(headers);

        let response_headers = null;
        req.on("response", (headers, flags) => {
          response_headers = headers;
        });

        req.setEncoding("utf8");
        let data = "";
        req.on("data", chunk => {
          data += chunk;
        });
        req.on("error", reject);
        req.on("end", () => {
          resolve({ data, headers: response_headers });
          client.close();
        });

        if (payload) {
          req.write(payload);
        }
        req.end();
        return promise;
      }

      function doMultiplexHttp2Request(url, requests) {
        const { promise, resolve, reject: promiseReject } = Promise.withResolvers();
        const client = http2.connect(url, TLS_OPTIONS);

        client.on("error", promiseReject);
        function reject(err) {
          promiseReject(err);
          client.close();
        }
        let completed = 0;
        const results = [];
        for (let i = 0; i < requests.length; i++) {
          const { headers, payload } = requests[i];

          const req = client.request(headers, {
            paddingStrategy: paddingStrategy,
          });

          let response_headers = null;
          req.on("response", (headers, flags) => {
            response_headers = headers;
          });

          req.setEncoding("utf8");
          let data = "";
          req.on("data", chunk => {
            data += chunk;
          });
          req.on("error", reject);
          req.on("end", () => {
            results.push({ data, headers: response_headers });
            completed++;
            if (completed === requests.length) {
              resolve(results);
              client.close();
            }
          });

          if (payload) {
            req.write(payload);
          }
          req.end();
        }
        return promise;
      }

      describe("Client Basics", () => {
        let HTTPS_SERVER;
        beforeEach(() => {
          HTTPS_SERVER = echoServers.get(paddingStrategy).url;
        });

        // we dont support server yet but we support client
        it("should be able to send a GET request", async () => {
          const result = await doHttp2Request(HTTPS_SERVER, HTTPS_SERVER, {
            ":path": "/get",
            "test-header": "test-value",
          });
          let parsed;
          expect(() => (parsed = JSON.parse(result.data))).not.toThrow();
          expect(parsed.url).toBe(`${HTTPS_SERVER}/get`);
          expect(parsed.headers["test-header"]).toBe("test-value");
        });
        it("should be able to send a POST request", async () => {
          const payload = JSON.stringify({ "hello": "bun" });
          const result = await doHttp2Request(
            HTTPS_SERVER,
            HTTPS_SERVER,
            { ":path": "/post", "test-header": "test-value", ":method": "POST" },
            payload,
          );
          let parsed;
          expect(() => (parsed = JSON.parse(result.data))).not.toThrow();
          expect(parsed.url).toBe(`${HTTPS_SERVER}/post`);
          expect(parsed.headers["test-header"]).toBe("test-value");
          expect(parsed.json).toEqual({ "hello": "bun" });
          expect(parsed.data).toEqual(payload);
        });
        it("should be able to send data using end", async () => {
          const payload = JSON.stringify({ "hello": "bun" });
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          const req = client.request({ ":path": "/post", "test-header": "test-value", ":method": "POST" });
          let response_headers = null;
          req.on("response", (headers, flags) => {
            response_headers = headers;
          });
          req.setEncoding("utf8");
          let data = "";
          req.on("data", chunk => {
            data += chunk;
          });
          req.on("end", () => {
            resolve({ data, headers: response_headers });
            client.close();
          });
          req.end(payload);
          const result = await promise;
          let parsed;
          expect(() => (parsed = JSON.parse(result.data))).not.toThrow();
          expect(parsed.url).toBe(`${HTTPS_SERVER}/post`);
          expect(parsed.headers["test-header"]).toBe("test-value");
          expect(parsed.json).toEqual({ "hello": "bun" });
          expect(parsed.data).toEqual(payload);
        });
        it("should be able to mutiplex GET requests", async () => {
          const results = await doMultiplexHttp2Request(HTTPS_SERVER, [
            { headers: { ":path": "/get" } },
            { headers: { ":path": "/get" } },
            { headers: { ":path": "/get" } },
            { headers: { ":path": "/get" } },
            { headers: { ":path": "/get" } },
          ]);
          expect(results.length).toBe(5);
          for (let i = 0; i < results.length; i++) {
            let parsed;
            expect(() => (parsed = JSON.parse(results[i].data))).not.toThrow();
            expect(parsed.url).toBe(`${HTTPS_SERVER}/get`);
          }
        });
        it("http2 should receive remoteSettings when receiving default settings frame", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const session = http2.connect(HTTPS_SERVER, TLS_OPTIONS);

          session.once("remoteSettings", resolve);
          session.once("close", () => {
            reject(new Error("Failed to receive remoteSettings"));
          });
          try {
            const settings = await promise;
            expect(settings).toBeDefined();
            expect(settings).toEqual({
              headerTableSize: 4096,
              enablePush: true,
              maxConcurrentStreams: 4294967295,
              initialWindowSize: 65535,
              maxFrameSize: 16384,
              maxHeaderListSize: 65535,
              maxHeaderSize: 65535,
              enableConnectProtocol: false,
            });
          } finally {
            session.close();
          }
        });
        it("should be able to mutiplex POST requests", async () => {
          const results = await doMultiplexHttp2Request(HTTPS_SERVER, [
            { headers: { ":path": "/post", ":method": "POST" }, payload: JSON.stringify({ "request": 1 }) },
            { headers: { ":path": "/post", ":method": "POST" }, payload: JSON.stringify({ "request": 2 }) },
            { headers: { ":path": "/post", ":method": "POST" }, payload: JSON.stringify({ "request": 3 }) },
            { headers: { ":path": "/post", ":method": "POST" }, payload: JSON.stringify({ "request": 4 }) },
            { headers: { ":path": "/post", ":method": "POST" }, payload: JSON.stringify({ "request": 5 }) },
          ]);
          const parsed = results.map(result => JSON.parse(result.data));
          expect(parsed.map(p => p.url)).toEqual(Array(5).fill(`${HTTPS_SERVER}/post`));
          // The responses can complete in any order.
          expect(parsed.map(p => p.json.request).sort()).toEqual([1, 2, 3, 4, 5]);
        });
        it("constants", () => {
          expect(http2.constants).toEqual({
            "NGHTTP2_ERR_FRAME_SIZE_ERROR": -522,
            "NGHTTP2_SESSION_SERVER": 0,
            "NGHTTP2_SESSION_CLIENT": 1,
            "NGHTTP2_STREAM_STATE_IDLE": 1,
            "NGHTTP2_STREAM_STATE_OPEN": 2,
            "NGHTTP2_STREAM_STATE_RESERVED_LOCAL": 3,
            "NGHTTP2_STREAM_STATE_RESERVED_REMOTE": 4,
            "NGHTTP2_STREAM_STATE_HALF_CLOSED_LOCAL": 5,
            "NGHTTP2_STREAM_STATE_HALF_CLOSED_REMOTE": 6,
            "NGHTTP2_STREAM_STATE_CLOSED": 7,
            "NGHTTP2_FLAG_NONE": 0,
            "NGHTTP2_FLAG_END_STREAM": 1,
            "NGHTTP2_FLAG_END_HEADERS": 4,
            "NGHTTP2_FLAG_ACK": 1,
            "NGHTTP2_FLAG_PADDED": 8,
            "NGHTTP2_FLAG_PRIORITY": 32,
            "DEFAULT_SETTINGS_HEADER_TABLE_SIZE": 4096,
            "DEFAULT_SETTINGS_ENABLE_PUSH": 1,
            "DEFAULT_SETTINGS_MAX_CONCURRENT_STREAMS": 4294967295,
            "DEFAULT_SETTINGS_INITIAL_WINDOW_SIZE": 65535,
            "DEFAULT_SETTINGS_MAX_FRAME_SIZE": 16384,
            "DEFAULT_SETTINGS_MAX_HEADER_LIST_SIZE": 65535,
            "DEFAULT_SETTINGS_ENABLE_CONNECT_PROTOCOL": 0,
            "MAX_MAX_FRAME_SIZE": 16777215,
            "MIN_MAX_FRAME_SIZE": 16384,
            "MAX_INITIAL_WINDOW_SIZE": 2147483647,
            "NGHTTP2_SETTINGS_HEADER_TABLE_SIZE": 1,
            "NGHTTP2_SETTINGS_ENABLE_PUSH": 2,
            "NGHTTP2_SETTINGS_MAX_CONCURRENT_STREAMS": 3,
            "NGHTTP2_SETTINGS_INITIAL_WINDOW_SIZE": 4,
            "NGHTTP2_SETTINGS_MAX_FRAME_SIZE": 5,
            "NGHTTP2_SETTINGS_MAX_HEADER_LIST_SIZE": 6,
            "NGHTTP2_SETTINGS_ENABLE_CONNECT_PROTOCOL": 8,
            "PADDING_STRATEGY_NONE": 0,
            "PADDING_STRATEGY_ALIGNED": 1,
            "PADDING_STRATEGY_MAX": 2,
            "PADDING_STRATEGY_CALLBACK": 1,
            "NGHTTP2_NO_ERROR": 0,
            "NGHTTP2_PROTOCOL_ERROR": 1,
            "NGHTTP2_INTERNAL_ERROR": 2,
            "NGHTTP2_FLOW_CONTROL_ERROR": 3,
            "NGHTTP2_SETTINGS_TIMEOUT": 4,
            "NGHTTP2_STREAM_CLOSED": 5,
            "NGHTTP2_FRAME_SIZE_ERROR": 6,
            "NGHTTP2_REFUSED_STREAM": 7,
            "NGHTTP2_CANCEL": 8,
            "NGHTTP2_COMPRESSION_ERROR": 9,
            "NGHTTP2_CONNECT_ERROR": 10,
            "NGHTTP2_ENHANCE_YOUR_CALM": 11,
            "NGHTTP2_INADEQUATE_SECURITY": 12,
            "NGHTTP2_HTTP_1_1_REQUIRED": 13,
            "NGHTTP2_DEFAULT_WEIGHT": 16,
            "HTTP2_HEADER_STATUS": ":status",
            "HTTP2_HEADER_METHOD": ":method",
            "HTTP2_HEADER_AUTHORITY": ":authority",
            "HTTP2_HEADER_SCHEME": ":scheme",
            "HTTP2_HEADER_PATH": ":path",
            "HTTP2_HEADER_PROTOCOL": ":protocol",
            "HTTP2_HEADER_ACCEPT_ENCODING": "accept-encoding",
            "HTTP2_HEADER_ACCEPT_LANGUAGE": "accept-language",
            "HTTP2_HEADER_ACCEPT_RANGES": "accept-ranges",
            "HTTP2_HEADER_ACCEPT": "accept",
            "HTTP2_HEADER_ACCESS_CONTROL_ALLOW_CREDENTIALS": "access-control-allow-credentials",
            "HTTP2_HEADER_ACCESS_CONTROL_ALLOW_HEADERS": "access-control-allow-headers",
            "HTTP2_HEADER_ACCESS_CONTROL_ALLOW_METHODS": "access-control-allow-methods",
            "HTTP2_HEADER_ACCESS_CONTROL_ALLOW_ORIGIN": "access-control-allow-origin",
            "HTTP2_HEADER_ACCESS_CONTROL_EXPOSE_HEADERS": "access-control-expose-headers",
            "HTTP2_HEADER_ACCESS_CONTROL_REQUEST_HEADERS": "access-control-request-headers",
            "HTTP2_HEADER_ACCESS_CONTROL_REQUEST_METHOD": "access-control-request-method",
            "HTTP2_HEADER_AGE": "age",
            "HTTP2_HEADER_AUTHORIZATION": "authorization",
            "HTTP2_HEADER_CACHE_CONTROL": "cache-control",
            "HTTP2_HEADER_CONNECTION": "connection",
            "HTTP2_HEADER_CONTENT_DISPOSITION": "content-disposition",
            "HTTP2_HEADER_CONTENT_ENCODING": "content-encoding",
            "HTTP2_HEADER_CONTENT_LENGTH": "content-length",
            "HTTP2_HEADER_CONTENT_TYPE": "content-type",
            "HTTP2_HEADER_COOKIE": "cookie",
            "HTTP2_HEADER_DATE": "date",
            "HTTP2_HEADER_ETAG": "etag",
            "HTTP2_HEADER_FORWARDED": "forwarded",
            "HTTP2_HEADER_HOST": "host",
            "HTTP2_HEADER_IF_MODIFIED_SINCE": "if-modified-since",
            "HTTP2_HEADER_IF_NONE_MATCH": "if-none-match",
            "HTTP2_HEADER_IF_RANGE": "if-range",
            "HTTP2_HEADER_LAST_MODIFIED": "last-modified",
            "HTTP2_HEADER_LINK": "link",
            "HTTP2_HEADER_LOCATION": "location",
            "HTTP2_HEADER_RANGE": "range",
            "HTTP2_HEADER_REFERER": "referer",
            "HTTP2_HEADER_SERVER": "server",
            "HTTP2_HEADER_SET_COOKIE": "set-cookie",
            "HTTP2_HEADER_STRICT_TRANSPORT_SECURITY": "strict-transport-security",
            "HTTP2_HEADER_TRANSFER_ENCODING": "transfer-encoding",
            "HTTP2_HEADER_TE": "te",
            "HTTP2_HEADER_UPGRADE_INSECURE_REQUESTS": "upgrade-insecure-requests",
            "HTTP2_HEADER_UPGRADE": "upgrade",
            "HTTP2_HEADER_USER_AGENT": "user-agent",
            "HTTP2_HEADER_VARY": "vary",
            "HTTP2_HEADER_X_CONTENT_TYPE_OPTIONS": "x-content-type-options",
            "HTTP2_HEADER_X_FRAME_OPTIONS": "x-frame-options",
            "HTTP2_HEADER_KEEP_ALIVE": "keep-alive",
            "HTTP2_HEADER_PROXY_CONNECTION": "proxy-connection",
            "HTTP2_HEADER_X_XSS_PROTECTION": "x-xss-protection",
            "HTTP2_HEADER_ALT_SVC": "alt-svc",
            "HTTP2_HEADER_CONTENT_SECURITY_POLICY": "content-security-policy",
            "HTTP2_HEADER_EARLY_DATA": "early-data",
            "HTTP2_HEADER_EXPECT_CT": "expect-ct",
            "HTTP2_HEADER_ORIGIN": "origin",
            "HTTP2_HEADER_PURPOSE": "purpose",
            "HTTP2_HEADER_TIMING_ALLOW_ORIGIN": "timing-allow-origin",
            "HTTP2_HEADER_X_FORWARDED_FOR": "x-forwarded-for",
            "HTTP2_HEADER_PRIORITY": "priority",
            "HTTP2_HEADER_ACCEPT_CHARSET": "accept-charset",
            "HTTP2_HEADER_ACCESS_CONTROL_MAX_AGE": "access-control-max-age",
            "HTTP2_HEADER_ALLOW": "allow",
            "HTTP2_HEADER_CONTENT_LANGUAGE": "content-language",
            "HTTP2_HEADER_CONTENT_LOCATION": "content-location",
            "HTTP2_HEADER_CONTENT_MD5": "content-md5",
            "HTTP2_HEADER_CONTENT_RANGE": "content-range",
            "HTTP2_HEADER_DNT": "dnt",
            "HTTP2_HEADER_EXPECT": "expect",
            "HTTP2_HEADER_EXPIRES": "expires",
            "HTTP2_HEADER_FROM": "from",
            "HTTP2_HEADER_IF_MATCH": "if-match",
            "HTTP2_HEADER_IF_UNMODIFIED_SINCE": "if-unmodified-since",
            "HTTP2_HEADER_MAX_FORWARDS": "max-forwards",
            "HTTP2_HEADER_PREFER": "prefer",
            "HTTP2_HEADER_PROXY_AUTHENTICATE": "proxy-authenticate",
            "HTTP2_HEADER_PROXY_AUTHORIZATION": "proxy-authorization",
            "HTTP2_HEADER_REFRESH": "refresh",
            "HTTP2_HEADER_RETRY_AFTER": "retry-after",
            "HTTP2_HEADER_TRAILER": "trailer",
            "HTTP2_HEADER_TK": "tk",
            "HTTP2_HEADER_VIA": "via",
            "HTTP2_HEADER_WARNING": "warning",
            "HTTP2_HEADER_WWW_AUTHENTICATE": "www-authenticate",
            "HTTP2_HEADER_HTTP2_SETTINGS": "http2-settings",
            "HTTP2_METHOD_ACL": "ACL",
            "HTTP2_METHOD_BASELINE_CONTROL": "BASELINE-CONTROL",
            "HTTP2_METHOD_BIND": "BIND",
            "HTTP2_METHOD_CHECKIN": "CHECKIN",
            "HTTP2_METHOD_CHECKOUT": "CHECKOUT",
            "HTTP2_METHOD_CONNECT": "CONNECT",
            "HTTP2_METHOD_COPY": "COPY",
            "HTTP2_METHOD_DELETE": "DELETE",
            "HTTP2_METHOD_GET": "GET",
            "HTTP2_METHOD_HEAD": "HEAD",
            "HTTP2_METHOD_LABEL": "LABEL",
            "HTTP2_METHOD_LINK": "LINK",
            "HTTP2_METHOD_LOCK": "LOCK",
            "HTTP2_METHOD_MERGE": "MERGE",
            "HTTP2_METHOD_MKACTIVITY": "MKACTIVITY",
            "HTTP2_METHOD_MKCALENDAR": "MKCALENDAR",
            "HTTP2_METHOD_MKCOL": "MKCOL",
            "HTTP2_METHOD_MKREDIRECTREF": "MKREDIRECTREF",
            "HTTP2_METHOD_MKWORKSPACE": "MKWORKSPACE",
            "HTTP2_METHOD_MOVE": "MOVE",
            "HTTP2_METHOD_OPTIONS": "OPTIONS",
            "HTTP2_METHOD_ORDERPATCH": "ORDERPATCH",
            "HTTP2_METHOD_PATCH": "PATCH",
            "HTTP2_METHOD_POST": "POST",
            "HTTP2_METHOD_PRI": "PRI",
            "HTTP2_METHOD_PROPFIND": "PROPFIND",
            "HTTP2_METHOD_PROPPATCH": "PROPPATCH",
            "HTTP2_METHOD_PUT": "PUT",
            "HTTP2_METHOD_REBIND": "REBIND",
            "HTTP2_METHOD_REPORT": "REPORT",
            "HTTP2_METHOD_SEARCH": "SEARCH",
            "HTTP2_METHOD_TRACE": "TRACE",
            "HTTP2_METHOD_UNBIND": "UNBIND",
            "HTTP2_METHOD_UNCHECKOUT": "UNCHECKOUT",
            "HTTP2_METHOD_UNLINK": "UNLINK",
            "HTTP2_METHOD_UNLOCK": "UNLOCK",
            "HTTP2_METHOD_UPDATE": "UPDATE",
            "HTTP2_METHOD_UPDATEREDIRECTREF": "UPDATEREDIRECTREF",
            "HTTP2_METHOD_VERSION_CONTROL": "VERSION-CONTROL",
            "HTTP_STATUS_CONTINUE": 100,
            "HTTP_STATUS_SWITCHING_PROTOCOLS": 101,
            "HTTP_STATUS_PROCESSING": 102,
            "HTTP_STATUS_EARLY_HINTS": 103,
            "HTTP_STATUS_OK": 200,
            "HTTP_STATUS_CREATED": 201,
            "HTTP_STATUS_ACCEPTED": 202,
            "HTTP_STATUS_NON_AUTHORITATIVE_INFORMATION": 203,
            "HTTP_STATUS_NO_CONTENT": 204,
            "HTTP_STATUS_RESET_CONTENT": 205,
            "HTTP_STATUS_PARTIAL_CONTENT": 206,
            "HTTP_STATUS_MULTI_STATUS": 207,
            "HTTP_STATUS_ALREADY_REPORTED": 208,
            "HTTP_STATUS_IM_USED": 226,
            "HTTP_STATUS_MULTIPLE_CHOICES": 300,
            "HTTP_STATUS_MOVED_PERMANENTLY": 301,
            "HTTP_STATUS_FOUND": 302,
            "HTTP_STATUS_SEE_OTHER": 303,
            "HTTP_STATUS_NOT_MODIFIED": 304,
            "HTTP_STATUS_USE_PROXY": 305,
            "HTTP_STATUS_TEMPORARY_REDIRECT": 307,
            "HTTP_STATUS_PERMANENT_REDIRECT": 308,
            "HTTP_STATUS_BAD_REQUEST": 400,
            "HTTP_STATUS_UNAUTHORIZED": 401,
            "HTTP_STATUS_PAYMENT_REQUIRED": 402,
            "HTTP_STATUS_FORBIDDEN": 403,
            "HTTP_STATUS_NOT_FOUND": 404,
            "HTTP_STATUS_METHOD_NOT_ALLOWED": 405,
            "HTTP_STATUS_NOT_ACCEPTABLE": 406,
            "HTTP_STATUS_PROXY_AUTHENTICATION_REQUIRED": 407,
            "HTTP_STATUS_REQUEST_TIMEOUT": 408,
            "HTTP_STATUS_CONFLICT": 409,
            "HTTP_STATUS_GONE": 410,
            "HTTP_STATUS_LENGTH_REQUIRED": 411,
            "HTTP_STATUS_PRECONDITION_FAILED": 412,
            "HTTP_STATUS_PAYLOAD_TOO_LARGE": 413,
            "HTTP_STATUS_URI_TOO_LONG": 414,
            "HTTP_STATUS_UNSUPPORTED_MEDIA_TYPE": 415,
            "HTTP_STATUS_RANGE_NOT_SATISFIABLE": 416,
            "HTTP_STATUS_EXPECTATION_FAILED": 417,
            "HTTP_STATUS_TEAPOT": 418,
            "HTTP_STATUS_MISDIRECTED_REQUEST": 421,
            "HTTP_STATUS_UNPROCESSABLE_ENTITY": 422,
            "HTTP_STATUS_LOCKED": 423,
            "HTTP_STATUS_FAILED_DEPENDENCY": 424,
            "HTTP_STATUS_TOO_EARLY": 425,
            "HTTP_STATUS_UPGRADE_REQUIRED": 426,
            "HTTP_STATUS_PRECONDITION_REQUIRED": 428,
            "HTTP_STATUS_TOO_MANY_REQUESTS": 429,
            "HTTP_STATUS_REQUEST_HEADER_FIELDS_TOO_LARGE": 431,
            "HTTP_STATUS_UNAVAILABLE_FOR_LEGAL_REASONS": 451,
            "HTTP_STATUS_INTERNAL_SERVER_ERROR": 500,
            "HTTP_STATUS_NOT_IMPLEMENTED": 501,
            "HTTP_STATUS_BAD_GATEWAY": 502,
            "HTTP_STATUS_SERVICE_UNAVAILABLE": 503,
            "HTTP_STATUS_GATEWAY_TIMEOUT": 504,
            "HTTP_STATUS_HTTP_VERSION_NOT_SUPPORTED": 505,
            "HTTP_STATUS_VARIANT_ALSO_NEGOTIATES": 506,
            "HTTP_STATUS_INSUFFICIENT_STORAGE": 507,
            "HTTP_STATUS_LOOP_DETECTED": 508,
            "HTTP_STATUS_BANDWIDTH_LIMIT_EXCEEDED": 509,
            "HTTP_STATUS_NOT_EXTENDED": 510,
            "HTTP_STATUS_NETWORK_AUTHENTICATION_REQUIRED": 511,
          });
        });
        it("getDefaultSettings", () => {
          const settings = http2.getDefaultSettings();
          expect(settings).toEqual({
            enableConnectProtocol: false,
            headerTableSize: 4096,
            enablePush: true,
            initialWindowSize: 65535,
            maxFrameSize: 16384,
            maxConcurrentStreams: 4294967295,
            maxHeaderListSize: 65535,
            maxHeaderSize: 65535,
          });
        });
        it("getPackedSettings/getUnpackedSettings", () => {
          const settings = {
            headerTableSize: 1,
            enablePush: false,
            initialWindowSize: 2,
            maxFrameSize: 32768,
            maxConcurrentStreams: 4,
            maxHeaderListSize: 5,
            maxHeaderSize: 5,
            enableConnectProtocol: false,
          };
          const buffer = http2.getPackedSettings(settings);
          expect(buffer.byteLength).toBe(42);
          expect(http2.getUnpackedSettings(buffer)).toEqual(settings);
        });
        it("getUnpackedSettings should throw if buffer is too small", () => {
          const buffer = Buffer.alloc(1);
          expect(() => http2.getUnpackedSettings(buffer)).toThrow(/Packed settings length must be a multiple of six/);
        });
        it("getUnpackedSettings should throw if buffer is not a multiple of 6 bytes", () => {
          const buffer = Buffer.alloc(7);
          expect(() => http2.getUnpackedSettings(buffer)).toThrow(/Packed settings length must be a multiple of six/);
        });
        it("getUnpackedSettings should throw if buffer is not a buffer", () => {
          const buffer = {};
          expect(() => http2.getUnpackedSettings(buffer)).toThrow();
        });
        it("headers cannot be bigger than 65536 bytes", async () => {
          try {
            await doHttp2Request(HTTPS_SERVER, HTTPS_SERVER, { ":path": "/", "test-header": "A".repeat(90000) });
            expect("unreachable").toBe(true);
          } catch (err) {
            // nghttp2 refuses a block over the default maxSendHeaderBlockLength before it encodes it.
            expect(err.code).toBe("ERR_HTTP2_STREAM_ERROR");
            expect(err.message).toBe("Stream closed with error code NGHTTP2_REFUSED_STREAM");
          }
        });
        it("should be destroyed after close", async () => {
          const { promise, resolve, reject: promiseReject } = Promise.withResolvers();
          const client = http2.connect(`${HTTPS_SERVER}/get`, TLS_OPTIONS);
          client.on("error", promiseReject);
          client.on("close", resolve);
          function reject(err) {
            promiseReject(err);
            client.close();
          }
          const req = client.request({
            ":path": "/get",
          });
          req.resume();
          req.on("error", reject);
          req.on("end", () => {
            client.close();
          });
          req.end();
          await promise;
          expect(client.destroyed).toBe(true);
        });
        it("should be destroyed after destroy", async () => {
          const { promise, resolve, reject: promiseReject } = Promise.withResolvers();
          const client = http2.connect(`${HTTPS_SERVER}/get`, TLS_OPTIONS);
          client.on("error", promiseReject);
          client.on("close", resolve);
          function reject(err) {
            promiseReject(err);
            client.destroy();
          }
          const req = client.request({
            ":path": "/get",
          });
          req.on("error", reject);
          req.resume();
          req.on("end", () => {
            client.destroy();
          });
          req.end();
          await promise;
          expect(client.destroyed).toBe(true);
        });
        it("should fail to connect over HTTP/1.1", async () => {
          const tlsCert = TLS_CERT;
          using server = Bun.serve({
            port: 0,
            hostname: "127.0.0.1",
            tls: {
              ...tlsCert,
              ca: TLS_CERT.ca,
            },
            fetch() {
              return new Response("hello");
            },
          });
          const url = `https://127.0.0.1:${server.port}`;
          try {
            await doHttp2Request(HTTPS_SERVER, url, { ":path": "/" }, null, TLS_OPTIONS);
            expect("unreachable").toBe(true);
          } catch (err) {
            expect(err.code).toBe("ERR_HTTP2_ERROR");
          }
        });
        it("works with Duplex", async () => {
          class JSSocket extends Duplex {
            constructor(socket) {
              super({ emitClose: true });
              socket.on("close", () => this.destroy());
              socket.on("data", data => this.push(data));
              this.socket = socket;
            }
            _write(data, encoding, callback) {
              this.socket.write(data, encoding, callback);
            }
            _read(size) {}
            _final(cb) {
              cb();
            }
          }
          const { promise, resolve, reject } = Promise.withResolvers();
          const socket = tls
            .connect(
              {
                rejectUnauthorized: false,
                host: new URL(HTTPS_SERVER).hostname,
                port: new URL(HTTPS_SERVER).port,
                ALPNProtocols: ["h2"],
                ...TLS_OPTIONS,
              },
              () => {
                doHttp2Request(HTTPS_SERVER, `${HTTPS_SERVER}/get`, { ":path": "/get" }, null, {
                  createConnection: () => {
                    return new JSSocket(socket);
                  },
                }).then(resolve, reject);
              },
            )
            .on("error", reject);
          const result = await promise;
          let parsed;
          expect(() => (parsed = JSON.parse(result.data))).not.toThrow();
          expect(parsed.url).toBe(`${HTTPS_SERVER}/get`);
          socket.destroy();
        });
        it("close callback", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(`${HTTPS_SERVER}/get`, TLS_OPTIONS);
          client.on("error", reject);
          client.close(resolve);
          await promise;
          expect(client.destroyed).toBe(true);
        });
        it("is possible to abort request", async () => {
          const abortController = new AbortController();
          const promise = doHttp2Request(HTTPS_SERVER, `${HTTPS_SERVER}/get`, { ":path": "/get" }, null, null, {
            signal: abortController.signal,
          });
          abortController.abort();
          try {
            await promise;
            expect("unreachable").toBe(true);
          } catch (err) {
            expect({ name: err.name, code: err.code, message: err.message, cause: err.cause }).toEqual({
              name: "AbortError",
              code: "ABORT_ERR",
              message: "The operation was aborted",
              cause: abortController.signal.reason,
            });
          }
        });
        it("aborted event should work with abortController", async () => {
          const abortController = new AbortController();
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          const req = client.request({ ":path": "/post", ":method": "POST" }, { signal: abortController.signal });
          req.on("aborted", resolve);
          req.on("error", err => {
            if (err.code !== "ABORT_ERR") {
              reject(err);
            }
          });
          req.on("end", () => {
            reject();
            client.close();
          });
          abortController.abort();
          const result = await promise;
          expect(result).toBeUndefined();
          expect(req.aborted).toBeTrue();
          expect(req.rstCode).toBe(http2.constants.NGHTTP2_CANCEL);
        });

        it("aborted event should work with aborted signal", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          const req = client.request({ ":path": "/post", ":method": "POST" }, { signal: AbortSignal.abort() });
          req.on("aborted", reject); // will not be emited because we could not start the request at all
          req.on("error", err => {
            if (err.name !== "AbortError") {
              reject(err);
            } else {
              resolve();
            }
          });
          req.on("end", () => {
            client.close();
          });
          const result = await promise;
          expect(result).toBeUndefined();
          expect(req.rstCode).toBe(http2.constants.NGHTTP2_CANCEL);
          expect(req.aborted).toBeTrue(); // will be true in this case
        });

        it("signal validation matches node: non-signal objects throw, duck-typed { aborted } is accepted", async () => {
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", () => {});
          try {
            // node's validateAbortSignal accepts any object with an 'aborted'
            // property ('aborted' in signal), so a duck-typed { aborted: true }
            // takes the pre-aborted fast path instead of throwing...
            const { promise, resolve, reject } = Promise.withResolvers();
            const req = client.request({ ":path": "/" }, { signal: { aborted: true } });
            req.on("error", err => (err.name === "AbortError" ? resolve() : reject(err)));
            await promise;
            // ...while objects without 'aborted' (and non-objects) throw
            // ERR_INVALID_ARG_TYPE synchronously, before the fast path.
            expect(() => client.request({ ":path": "/" }, { signal: {} })).toThrow(
              expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
            );
            expect(() => client.request({ ":path": "/" }, { signal: 42 })).toThrow(
              expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
            );
          } finally {
            client.close();
          }
        });

        it("state should work", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          const req = client.request({ ":path": "/", "test-header": "test-value" });
          {
            // Like node, the stream has no id (and an empty state object) until the session
            // finishes connecting; the populated shape is asserted from the 'response' handler.
            expect(req.state).toEqual({});
          }
          // Test Session State.
          {
            const state = client.state;
            expect(typeof state).toBe("object");
            expect(typeof state.effectiveLocalWindowSize).toBe("number");
            expect(typeof state.effectiveRecvDataLength).toBe("number");
            expect(typeof state.nextStreamID).toBe("number");
            expect(typeof state.localWindowSize).toBe("number");
            expect(typeof state.lastProcStreamID).toBe("number");
            expect(typeof state.remoteWindowSize).toBe("number");
            expect(typeof state.outboundQueueSize).toBe("number");
            expect(typeof state.deflateDynamicTableSize).toBe("number");
            expect(typeof state.inflateDynamicTableSize).toBe("number");
          }
          let response_headers = null;
          let response_state = null;
          req.on("response", (headers, flags) => {
            response_headers = headers;
            response_state = req.state;
          });
          req.resume();
          req.on("end", () => {
            resolve();
            client.close();
          });
          await promise;
          expect(response_headers[":status"]).toBe(200);
          {
            const state = response_state;
            expect(typeof state).toBe("object");
            expect(typeof state.state).toBe("number");
            expect(typeof state.weight).toBe("number");
            expect(typeof state.sumDependencyWeight).toBe("number");
            expect(typeof state.localClose).toBe("number");
            expect(typeof state.remoteClose).toBe("number");
            expect(typeof state.localWindowSize).toBe("number");
          }
        });
        it("settings and properties should work", async () => {
          const assertSettings = settings => {
            expect(settings).toBeDefined();
            expect(typeof settings).toBe("object");
            expect(typeof settings.headerTableSize).toBe("number");
            expect(typeof settings.enablePush).toBe("boolean");
            expect(typeof settings.initialWindowSize).toBe("number");
            expect(typeof settings.maxFrameSize).toBe("number");
            expect(typeof settings.maxConcurrentStreams).toBe("number");
            expect(typeof settings.maxHeaderListSize).toBe("number");
            expect(typeof settings.maxHeaderSize).toBe("number");
          };
          const h2Server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: false });
          h2Server.on("stream", (stream, headers) => {
            stream.respond({ ":status": 200 });
            stream.end("OK");
          });
          const { promise: listenPromise, resolve: listenResolve } = Promise.withResolvers();
          h2Server.listen(0, () => listenResolve());
          await listenPromise;
          const serverAddress = h2Server.address();
          const serverUrl = `https://localhost:${serverAddress.port}`;
          try {
            const { promise, resolve, reject } = Promise.withResolvers();
            const client = http2.connect(serverUrl, TLS_OPTIONS);
            client.on("error", reject);
            expect(client.connecting).toBeTrue();
            expect(client.alpnProtocol).toBeUndefined();
            expect(client.encrypted).toBeTrue();
            expect(client.closed).toBeFalse();
            expect(client.destroyed).toBeFalse();
            expect(client.originSet.length).toBe(1);
            expect(client.pendingSettingsAck).toBeTrue();
            // node: while `connecting || destroyed` both getters return a fresh empty object; the
            // first SETTINGS ACK populates localSettings, the peer's first SETTINGS frame populates
            // remoteSettings.
            expect(client.localSettings).toEqual({});
            expect(client.remoteSettings).toEqual({});
            const headers = { ":path": "/" };
            const req = client.request(headers);
            expect(req.closed).toBeFalse();
            expect(req.destroyed).toBeFalse();
            // node: the stream stays pending (no id) until the session finishes connecting; the
            // HEADERS frame is submitted on 'connect'.
            expect(req.pending).toBeTrue();
            expect(req.id).toBeUndefined();
            expect(req.session).toBeDefined();
            expect(req.sentHeaders).toEqual({
              ":authority": `localhost:${serverAddress.port}`,
              ":method": "GET",
              ":path": "/",
              ":scheme": "https",
            });
            expect(req.sentTrailers).toBeUndefined();
            expect(req.sentInfoHeaders.length).toBe(0);
            expect(req.scheme).toBe("https");
            let response_headers = null;
            req.on("response", (headers, flags) => {
              response_headers = headers;
            });
            req.resume();
            req.on("end", () => {
              resolve();
            });
            await promise;
            expect(response_headers[":status"]).toBe(200);
            const settings = client.remoteSettings;
            const localSettings = client.localSettings;
            assertSettings(settings);
            assertSettings(localSettings);
            expect(settings).toEqual(client.remoteSettings);
            expect(localSettings).toEqual(client.localSettings);
            client.destroy();
            expect(client.connecting).toBeFalse();
            expect(client.alpnProtocol).toBe("h2");
            expect(client.pendingSettingsAck).toBeFalse();
            expect(client.destroyed).toBeTrue();
            // node: destroy() does NOT set `closed` - only close() does (verified on
            // node v26.3.0 against a connected session).
            expect(client.closed).toBeFalse();
            expect(req.closed).toBeTrue();
            expect(req.destroyed).toBeTrue();
            expect(req.rstCode).toBe(http2.constants.NGHTTP2_NO_ERROR);
          } finally {
            h2Server.close();
          }
        });
        it("ping events should work", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          client.on("connect", () => {
            client.ping(Buffer.from("12345678"), (err, duration, payload) => {
              if (err) {
                reject(err);
              } else {
                resolve({ duration, payload });
              }
              client.close();
            });
          });
          let received_ping;
          client.on("ping", payload => {
            received_ping = payload;
          });
          const result = await promise;
          expect(typeof result.duration).toBe("number");
          expect(result.payload).toBeInstanceOf(Buffer);
          expect(result.payload.byteLength).toBe(8);
          expect(result.payload).toEqual(Buffer.from("12345678"));
          // node emits 'ping' only for peer-initiated pings, never for the ACK of our
          // own ping (verified against node v26.3.0) - the ack already resolved above,
          // so the absence here is settled, not racy.
          expect(received_ping).toBeUndefined();
        });
        it("ping without events should work", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          client.on("connect", () => {
            client.ping((err, duration, payload) => {
              if (err) {
                reject(err);
              } else {
                resolve({ duration, payload });
              }
              client.close();
            });
          });
          let received_ping;
          client.on("ping", payload => {
            received_ping = payload;
          });
          const result = await promise;
          expect(typeof result.duration).toBe("number");
          expect(result.payload).toBeInstanceOf(Buffer);
          expect(result.payload.byteLength).toBe(8);
          // See above: no 'ping' event for ACKs of our own pings (node parity).
          expect(received_ping).toBeUndefined();
        });
        it("ping with wrong payload length events should error", async () => {
          // Node v26.3.0: ping() throws ERR_HTTP2_PING_LENGTH synchronously for a non-8-byte
          // payload (lib/internal/http2/core.js:1462) — it never reaches the callback.
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          client.on("connect", () => {
            try {
              client.ping(Buffer.from("oops"), () => reject("unreachable"));
              reject("did not throw");
            } catch (err) {
              resolve(err);
            }
            client.close();
          });
          const result = await promise;
          expect(result).toBeDefined();
          expect(result.code).toBe("ERR_HTTP2_PING_LENGTH");
        });
        it("ping with wrong payload type events should throw", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          client.on("connect", () => {
            try {
              client.ping("oops", (err, duration, payload) => {
                reject("unreachable");
                client.close();
              });
            } catch (err) {
              resolve(err);
              client.close();
            }
          });
          const result = await promise;
          expect(result).toBeDefined();
          expect(result.code).toBe("ERR_INVALID_ARG_TYPE");
        });
        it("stream event should work", async () => {
          // node: a client session emits 'stream' only for peer-initiated (push) streams,
          // never for its own requests (verified on node v26.3.0). Assert the request
          // stream directly and that no spurious session 'stream' event fires.
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          let sessionStreamEvents = 0;
          client.on("stream", () => {
            sessionStreamEvents++;
          });
          const req = client.request({ ":path": "/" });
          req.on("error", reject);
          req.on("response", () => {
            resolve(req);
            client.close();
          });
          req.resume();
          req.end();
          const stream = await promise;
          expect(stream).toBeDefined();
          expect(stream.id).toBe(1);
          expect(sessionStreamEvents).toBe(0);
        });

        it("wantTrailers should work", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS);
          client.on("error", reject);
          const headers = { ":path": "/", ":method": "POST", "x-wait-trailer": "true" };
          const req = client.request(headers, {
            waitForTrailers: true,
          });
          req.setEncoding("utf8");
          let response_headers;
          req.on("response", headers => {
            response_headers = headers;
          });
          let trailers = { "x-trailer": "hello" };
          req.on("wantTrailers", () => {
            req.sendTrailers(trailers);
          });
          let data = "";
          req.on("data", chunk => {
            data += chunk;
            client.close();
          });
          req.on("error", reject);
          req.on("end", () => {
            resolve({ data, headers: response_headers });
            client.close();
          });
          req.end("hello");
          const response = await promise;
          let parsed;
          expect(() => (parsed = JSON.parse(response.data))).not.toThrow();
          expect(parsed.headers[":method"]).toEqual(headers[":method"]);
          expect(parsed.headers[":path"]).toEqual(headers[":path"]);
          expect(parsed.headers["x-wait-trailer"]).toEqual(headers["x-wait-trailer"]);
          expect(parsed.trailers).toEqual(trailers);
          expect(response.headers[":status"]).toBe(200);
          expect(response.headers["set-cookie"]).toEqual([
            "a=b",
            "c=d; Wed, 21 Oct 2015 07:28:00 GMT; Secure; HttpOnly",
            "e=f",
          ]);
        });

        it.skipIf(!isCI)(
          "should not leak memory",
          async () => {
            // Use a dedicated server: this test floods it with requests for ~100s
            // and would contend with other concurrent tests sharing the same server.
            await using server = await nodeEchoServer(paddingStrategy);
            await using proc = Bun.spawn({
              cmd: [bunExe(), "--smol", "run", path.join(import.meta.dir, "node-http2-memory-leak.js")],
              env: {
                ...bunEnv,
                BUN_JSC_forceRAMSize: (1024 * 1024 * 64).toString("10"),
                HTTP2_SERVER_INFO: JSON.stringify(server),
                HTTP2_SERVER_TLS: JSON.stringify(TLS_OPTIONS),
              },
              stderr: "pipe",
              stdin: "inherit",
              stdout: "pipe",
            });
            const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
            // The script logs a wrong echo response or a failed write to stdout and still exits 0.
            expect(stdout).toBe("");
            expect(stderr).toMatch(/^Memory delta -?\d+ MB\n$/);
            expect(exitCode).toBe(0);
          },
          100000,
        );

        it("should receive goaway", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const server = await nodeDynamicServer(
            "http2.away.1.js",
            `
      server.on("stream", (stream, headers, flags) => {
        stream.session.goaway(http2.constants.NGHTTP2_CONNECT_ERROR, 0, Buffer.from("123456"));
      });
    `,
          );
          try {
            const client = http2.connect(server.url);
            client.on("goaway", (...params) => resolve(params));
            client.on("error", reject);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", err => {
                if (err.errno !== http2.constants.NGHTTP2_CONNECT_ERROR) {
                  reject(err);
                }
              });
              req.end();
            });
            const result = await promise;
            expect(result).toBeDefined();
            const [code, lastStreamID, opaqueData] = result;
            expect(code).toBe(http2.constants.NGHTTP2_CONNECT_ERROR);
            expect(lastStreamID).toBe(1);
            expect(opaqueData.toString()).toBe("123456");
          } finally {
            server.subprocess.kill();
          }
        });
        it("should receive goaway without debug data", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const server = await nodeDynamicServer(
            "http2.away.2.js",
            `
      server.on("stream", (stream, headers, flags) => {
        stream.session.goaway(http2.constants.NGHTTP2_CONNECT_ERROR, 0);
      });
    `,
          );
          try {
            const client = http2.connect(server.url);
            client.on("goaway", (...params) => resolve(params));
            client.on("error", reject);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", err => {
                if (err.errno !== http2.constants.NGHTTP2_CONNECT_ERROR) {
                  reject(err);
                }
              });
              req.end();
            });
            const result = await promise;
            expect(result).toBeDefined();
            const [code, lastStreamID, opaqueData] = result;
            expect(code).toBe(http2.constants.NGHTTP2_CONNECT_ERROR);
            expect(lastStreamID).toBe(1);
            expect(opaqueData.toString()).toBe("");
          } finally {
            server.subprocess.kill();
          }
        });
        it("should not be able to write on socket", async () => {
          const { promise, resolve, reject } = Promise.withResolvers();
          const client = http2.connect(HTTPS_SERVER, TLS_OPTIONS, (session, socket) => {
            try {
              client.socket.write("hello");
              client.socket.end();
              reject(new Error("unreachable"));
            } catch (err) {
              try {
                expect(err.code).toBe("ERR_HTTP2_NO_SOCKET_MANIPULATION");
                resolve();
              } catch (err2) {
                reject(err2);
              }
            }
          });
          await promise;
        });
        it("should handle bad GOAWAY server frame size", async () => {
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(socket => {
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            const frame = new http2utils.Frame(7, 7, 0, 0).data;
            socket.write(Buffer.concat([frame, Buffer.alloc(7)]));
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.end();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });
        it("client tolerates a late RST_STREAM for a stream it already closed and evicted", async () => {
          // RFC 9113 §5.1 (nghttp2 session_detect_idle_stream): a stream this client started and
          // closed is closed, not idle, even once its state is evicted — a late peer RST_STREAM
          // for it must be ignored, never answered with GOAWAY(PROTOCOL_ERROR).
          const { promise: rawSocket, resolve: onRawSocket } = Promise.withResolvers();
          const server = net.createServer(socket => {
            socket.on("error", () => {});
            socket.on("data", () => {});
            // Server preface: our (empty) SETTINGS plus an ACK of the client's.
            socket.write(new http2utils.SettingsFrame(false).data);
            socket.write(new http2utils.SettingsFrame(true).data);
            onRawSocket(socket);
          });
          await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
          const rstFrame = (id, code) => {
            const payload = Buffer.alloc(4);
            payload.writeUInt32BE(code, 0);
            return Buffer.concat([new http2utils.Frame(4, 3, 0, id).data, payload]);
          };
          try {
            const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
            const sessionErrors = [];
            client.on("error", err => sessionErrors.push(err));
            const req = client.request({ ":path": "/" });
            req.on("error", () => {});
            const closed = new Promise(resolve => req.on("close", resolve));
            const socket = await rawSocket;
            // Close the client's only stream, then wait until the client has fully processed it.
            socket.write(rstFrame(1, http2.constants.NGHTTP2_CANCEL));
            await closed;
            // Late frame for the evicted stream, then a PING the session must still answer.
            const pinged = new Promise((resolve, reject) => {
              client.once("ping", resolve);
              client.once("error", reject);
              client.once("close", () => reject(new Error("session closed before the ping arrived")));
            });
            socket.write(rstFrame(1, http2.constants.NGHTTP2_NO_ERROR));
            socket.write(Buffer.concat([new http2utils.Frame(8, 6, 0, 0).data, Buffer.alloc(8, 7)]));
            await pinged;
            expect(sessionErrors).toEqual([]);
            expect(client.destroyed).toBe(false);
            client.destroy();
          } finally {
            server.close();
          }
        });
        it("should handle bad DATA_FRAME server frame size", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(async socket => {
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;
            const frame = new http2utils.DataFrame(1, Buffer.alloc(16384 * 2), 0, 1).data;
            socket.write(frame);
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });
        it("should handle bad RST_FRAME server frame size (no stream)", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(async socket => {
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;
            const frame = new http2utils.Frame(4, 3, 0, 0).data;
            socket.write(Buffer.concat([frame, Buffer.alloc(4)]));
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });
        it("should handle bad RST_FRAME server frame size (less than allowed)", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(async socket => {
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;
            const frame = new http2utils.Frame(3, 3, 0, 1).data;
            socket.write(Buffer.concat([frame, Buffer.alloc(3)]));
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });
        it("should handle bad RST_FRAME server frame size (more than allowed)", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(async socket => {
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;
            const buffer = Buffer.alloc(16384 * 2);
            const frame = new http2utils.Frame(buffer.byteLength, 3, 0, 1).data;
            socket.write(Buffer.concat([frame, buffer]));
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });

        it("should handle bad CONTINUATION_FRAME server frame size", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(async socket => {
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;

            const frame = new http2utils.HeadersFrame(1, http2utils.kFakeResponseHeaders, 0, true, false);
            socket.write(frame.data);
            const continuationFrame = new http2utils.ContinuationFrame(
              1,
              http2utils.kFakeResponseHeaders,
              0,
              true,
              false,
            );
            socket.write(continuationFrame.data);
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });

        it("reassembles a header block split mid-instruction across HEADERS + CONTINUATION", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const block = http2utils.kFakeResponseHeaders;
          const server = net.createServer(async socket => {
            socket.on("error", () => {});
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;

            // Split the HPACK block 2 bytes into the cache-control literal so
            // neither fragment is independently decodable.
            const headersFrame = new http2utils.HeadersFrame(1, block.subarray(0, 7), 0, /* EOH */ false, false);
            socket.write(headersFrame.data);
            const continuationFrame = new http2utils.ContinuationFrame(1, block.subarray(7), 0, false);
            socket.write(continuationFrame.data);
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          const client = http2.connect(url);
          try {
            const { promise, resolve, reject } = Promise.withResolvers();
            client.on("error", reject);
            let sawTrailers = false;
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", reject);
              req.on("trailers", () => {
                sawTrailers = true;
              });
              req.on("response", headers => {
                queueMicrotask(() => resolve(headers));
              });
              req.end();
              allowWrite();
            });
            const headers = await promise;
            expect(headers[":status"]).toBe(302);
            expect(headers["cache-control"]).toBe("private");
            expect(headers["date"]).toBe("Mon, 21 Oct 2013 20:13:21 GMT");
            expect(headers["location"]).toBe("https://www.example.com");
            expect(sawTrailers).toBe(false);
          } finally {
            client.destroy();
            server.close();
          }
        });

        it("treats an HPACK decode error in a complete header block as COMPRESSION_ERROR", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const block = http2utils.kFakeResponseHeaders;
          const server = net.createServer(async socket => {
            socket.on("error", () => {});
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;

            // END_HEADERS is set, so this truncated block is "complete" and
            // must fail HPACK decoding as a connection error.
            const headersFrame = new http2utils.HeadersFrame(1, block.subarray(0, 7), 0, /* EOH */ true, false);
            socket.write(headersFrame.data);
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.on("response", headers => resolve({ response: headers }));
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });

        it("rejects a non-CONTINUATION frame while a header block is being reassembled", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const block = http2utils.kFakeResponseHeaders;
          const server = net.createServer(async socket => {
            socket.on("error", () => {});
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;

            // RFC 9113 4.3: only CONTINUATION frames for the same stream may
            // follow a HEADERS frame without END_HEADERS.
            const headersFrame = new http2utils.HeadersFrame(1, block.subarray(0, 7), 0, /* EOH */ false, false);
            socket.write(headersFrame.data);
            socket.write(new http2utils.PingFrame(false).data);
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            // If the interleaved PING is accepted the session pings back and no
            // error ever fires; surface that as a failure instead of hanging.
            client.on("ping", () => resolve({ ping: true }));
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.on("response", headers => resolve({ response: headers }));
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });

        it("rejects a header block whose compressed size exceeds maxHeaderListSize", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(async socket => {
            socket.on("error", () => {});
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;

            // 5 x 16384 = 81920 compressed bytes > the default 65535
            // maxHeaderListSize; the connection must be torn down before the
            // block is ever decoded.
            const chunk = Buffer.alloc(16384, 0x41);
            socket.write(Buffer.concat([new http2utils.HeadersFrame(1, chunk, 0, /* EOH */ false, false).data]));
            for (let i = 0; i < 4; i++) {
              // raw CONTINUATION frame without END_HEADERS
              socket.write(Buffer.concat([new http2utils.Frame(chunk.byteLength, 9, 0, 1).data, chunk]));
            }
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.on("response", headers => resolve({ response: headers }));
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });

        it("should handle bad PRIOTITY_FRAME server frame size", async () => {
          const { promise: waitToWrite, resolve: allowWrite } = Promise.withResolvers();
          const { promise: serverListening, resolve: serverResolve } = Promise.withResolvers();
          const server = net.createServer(async socket => {
            const settings = new http2utils.SettingsFrame(true);
            socket.write(settings.data);
            await waitToWrite;

            const frame = new http2utils.Frame(4, 2, 0, 1).data;
            socket.write(Buffer.concat([frame, Buffer.alloc(4)]));
          });
          server.listen(0, "127.0.0.1", () => serverResolve());
          await serverListening;

          const url = `http://127.0.0.1:${server.address().port}`;
          try {
            const { promise, resolve } = Promise.withResolvers();
            const client = http2.connect(url);
            client.on("error", resolve);
            client.on("connect", () => {
              const req = client.request({ ":path": "/" });
              req.on("error", () => {});
              req.end();
              allowWrite();
            });
            const result = await promise;
            expect(result).toBeDefined();
            expect(result.code).toBe("ERR_HTTP2_ERROR");
            // node: a violation nghttp2 detects locally surfaces as NghttpError ("Protocol error"),
            // not as ERR_HTTP2_SESSION_ERROR (that one is reserved for a GOAWAY received from the peer).
            expect(result.message).toBe("Protocol error");
          } finally {
            server.close();
          }
        });
      });
    });
  }
}

// A stream's events run in the async context captured when request() was called (Node's
// Http2Stream is an async resource), even when that context is empty and the session's
// own socket callbacks carry the connect-time store.
it("client stream events observe the request-time async context, not the session's", async () => {
  const als = new AsyncLocalStorage();
  const server = http2.createServer();
  let client;
  try {
    server.on("stream", stream => {
      stream.respond({ ":status": 200 });
      stream.end("ok");
    });
    await new Promise(resolve => server.listen(0, resolve));
    const { promise: connected, resolve: onConnect, reject } = Promise.withResolvers();
    client = als.run({ id: "connect" }, () => http2.connect(`http://localhost:${server.address().port}`));
    client.on("error", reject);
    client.on("connect", onConnect);
    await connected;
    // The await above resumed the test's own (empty) async context: this request
    // captures an empty snapshot while the socket's callbacks carry { id: "connect" }.
    const stores = [];
    const { promise: closed, resolve: onClose, reject: onStreamError } = Promise.withResolvers();
    const req = client.request({ ":path": "/" });
    req.on("response", () => stores.push(als.getStore()));
    req.on("data", () => stores.push(als.getStore()));
    req.on("end", () => stores.push(als.getStore()));
    req.on("close", onClose);
    req.on("error", onStreamError);
    req.end();
    await closed;
    expect(stores.length).toBeGreaterThanOrEqual(3);
    expect(stores).toEqual(new Array(stores.length).fill(undefined));
  } finally {
    client?.close?.();
    server.close();
  }
});

// Like Node, session.destroy(err) tears open streams down synchronously from the caller's
// stack: their 'error'/'close' run in the destroy() caller's async context (not the
// request()-time one), while the session's own 'error'/'close' keep the connect-time context.
it("client session.destroy() emits open streams' error/close in the caller's async context", async () => {
  const als = new AsyncLocalStorage();
  const CONNECT = { id: "connect" };
  const REQUEST = { id: "request" };
  const DESTROY = { id: "destroy" };
  const server = http2.createServer();
  let client;
  try {
    const { promise: streamsOpened, resolve: onStreamsOpened } = Promise.withResolvers();
    let openStreams = 0;
    server.on("stream", stream => {
      stream.on("error", () => {});
      if (++openStreams === 2) onStreamsOpened();
    });
    await new Promise(resolve => server.listen(0, resolve));
    const { promise: connected, resolve: onConnect } = Promise.withResolvers();
    client = als.run(CONNECT, () => http2.connect(`http://localhost:${server.address().port}`));
    client.on("connect", onConnect);
    const sessionEvents = { error: null, close: null };
    const { promise: sessionClosed, resolve: onSessionClose } = Promise.withResolvers();
    client.on("error", () => (sessionEvents.error = als.getStore()));
    client.on("close", () => {
      sessionEvents.close = als.getStore();
      onSessionClose();
    });
    await connected;
    const streamEvents = [];
    als.run(REQUEST, () => {
      for (let i = 0; i < 2; i++) {
        const req = client.request({ ":path": `/${i}` });
        req.on("error", () => streamEvents.push({ i, event: "error", store: als.getStore() }));
        req.on("close", () => streamEvents.push({ i, event: "close", store: als.getStore() }));
      }
    });
    await streamsOpened;
    als.run(DESTROY, () => client.destroy(new Error("boom")));
    await sessionClosed;
    // Emission order across the two streams is not the contract; the context each ran in is.
    streamEvents.sort((a, b) => a.i - b.i || a.event.localeCompare(b.event));
    expect(streamEvents).toEqual([
      { i: 0, event: "close", store: DESTROY },
      { i: 0, event: "error", store: DESTROY },
      { i: 1, event: "close", store: DESTROY },
      { i: 1, event: "error", store: DESTROY },
    ]);
    expect(sessionEvents).toEqual({ error: CONNECT, close: CONNECT });
  } finally {
    client?.destroy?.();
    server.close();
  }
});

it("sensitive headers should work", async () => {
  const server = http2.createServer();
  let client;
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    server.on("stream", stream => {
      stream.respond({
        ":status": 200,
        "content-type": "application/json",
        "x-custom-header": "some-value",

        [http2.sensitiveHeaders]: ["x-custom-header"],
      });

      stream.end(JSON.stringify({ message: "Hello from h2c server!" }));
    });

    server.listen(0, () => {
      const port = server.address().port;
      client = http2.connect(`http://localhost:${port}`);

      client.on("error", reject);

      const req = client.request({ ":path": "/" });
      req.on("response", resolve);
      req.on("error", reject);
      req.end();
    });
    const res = await promise;

    expect(res["x-custom-header"]).toBe("some-value");
    expect(res[http2.sensitiveHeaders]).toEqual(["x-custom-header"]);
  } finally {
    server.close();
    client?.close?.();
  }
});

// The never-index list lives under a Symbol key of the headers object. The
// native header walk must skip Symbol keys. It used to send them as headers
// named by the symbol description ("nodejs.http2.sensitiveheaders: cookie").
it("Symbol keys of the headers object are not sent as headers", async () => {
  const server = http2.createServer((req, res) => {
    res.end(JSON.stringify(Object.keys(req.headers).filter(name => !name.startsWith(":"))));
  });
  let client;
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    server.listen(0, () => {
      client = http2.connect(`http://localhost:${server.address().port}`);
      client.on("error", reject);
      const req = client.request({
        ":path": "/",
        cookie: "a=b",
        [http2.sensitiveHeaders]: ["cookie"],
        [Symbol("local")]: "v",
      });
      let body = "";
      req.setEncoding("utf8");
      req.on("data", chunk => (body += chunk));
      req.on("end", () => resolve(body));
      req.on("error", reject);
      req.end();
    });
    expect(JSON.parse(await promise)).toEqual(["cookie"]);
  } finally {
    server.close();
    client?.close?.();
  }
});

it("http2 session.goaway() validates input types", async done => {
  const { mustCall } = createCallCheckCtx(done);
  const server = http2.createServer((req, res) => {
    res.end();
  });
  const types = [true, {}, [], null, new Date()];
  return await new Promise(resolve => {
    server.on(
      "stream",
      mustCall(stream => {
        const session = stream.session;

        for (const input of types) {
          const received = invalidArgTypeHelper(input);

          // Test code argument
          expect(() => session.goaway(input)).toThrow('The "code" argument must be of type number.' + received);

          // Test lastStreamID argument
          expect(() => session.goaway(0, input)).toThrow(
            'The "lastStreamID" argument must be of type number.' + received,
          );

          // Test opaqueData argument
          expect(() => session.goaway(0, 0, input)).toThrow(
            'The "opaqueData" argument must be an instance of Buffer, ' + `TypedArray, or DataView.${received}`,
          );
        }

        server.close();
        resolve();
      }),
    );

    server.listen(0, () => {
      const port = server.address().port;
      const client = http2.connect(`http://localhost:${port}`);
      const req = client.request();

      req.resume();
      req.end();
    });
  });
});

it("http2 stream.close() validates input types and ranges", async () => {
  const server = http2.createServer();

  return await new Promise(resolve => {
    server.on("stream", stream => {
      // Test string input
      expect(() => stream.close("string")).toThrow(
        'The "code" argument must be of type number. ' + "Received type string ('string')",
      );

      // Test non-integer number
      expect(() => stream.close(1.01)).toThrow(
        'The value of "code" is out of range. It must be an integer. ' + "Received 1.01",
      );

      // Test out of range values
      [-1, 2 ** 32].forEach(code => {
        expect(() => stream.close(code)).toThrow(
          `The value of "code" is out of range. It must be >= 0 && <= 4294967295. Received ${code}`,
        );
      });

      // Complete the stream
      stream.respond();
      stream.end("ok");
    });

    server.listen(0, () => {
      const port = server.address().port;
      const client = http2.connect(`http://localhost:${port}`);
      const req = client.request();

      req.resume();
      req.on("close", () => {
        server.close();
        client.close();
        resolve();
      });
    });
  });
});

it("http2 session.goaway() sends custom data", async done => {
  const { mustCall } = createCallCheckCtx(done);

  const data = Buffer.from([0x1, 0x2, 0x3, 0x4, 0x5]);

  let session;

  const server = http2.createServer();

  return await new Promise(resolve => {
    server.on("stream", stream => {
      session = stream.session;
      session.on("close", () => {});

      // Send GOAWAY frame with custom data
      session.goaway(0, 0, data);

      // Complete the stream
      stream.respond();
      stream.end();
    });

    server.on("close", mustCall());

    server.listen(0, () => {
      const port = server.address().port;
      const client = http2.connect(`http://localhost:${port}`);

      client.once("goaway", (code, lastStreamID, buf) => {
        // Verify the GOAWAY frame parameters
        expect(code).toBe(0);
        expect(lastStreamID).toBe(1);
        expect(buf).toEqual(data);

        // Clean up
        session.close();
        server.close();
        resolve();
      });

      const req = client.request();
      req.resume();
      req.on("end", mustCall());
      req.on("close", mustCall());
      req.end();
    });
  });
});

it("http2 session.goaway() opaqueData survives re-entrant buffer detach over a JS Duplex", async () => {
  // The cork-flush path re-enters JS (onWrite → Duplex _write) when the transport is a JS
  // stream. If that JS detaches the opaqueData ArrayBuffer mid-write, the GOAWAY payload must
  // still be the bytes the caller passed, not whatever later occupies that heap block.
  const fixture = `
    const http2 = require("node:http2");
    const { Duplex } = require("node:stream");
    const N = 64 * 1024;
    const GOAWAY_WIRE_SIZE = 9 + 8 + N;
    let opaque = new Uint8Array(N).fill(0x41);
    const spray = [], received = [];
    let armed = false, fired = false, total = 0, onComplete;
    const duplex = new Duplex({
      read() {},
      write(chunk, enc, cb) {
        if (armed) {
          received.push(Buffer.from(chunk));
          total += chunk.length;
          if (!fired && chunk.length >= 16384) {
            fired = true;
            opaque.buffer.transfer(0);
            opaque = null;
            Bun.gc(true);
            for (let i = 0; i < 16; i++) spray.push(new Uint8Array(N).fill(0x5a));
          }
          if (total >= GOAWAY_WIRE_SIZE && onComplete) onComplete();
        }
        cb();
      },
    });
    const session = http2.connect("http://127.0.0.1:1", { createConnection: () => duplex });
    session.on("error", () => {});
    await new Promise(r => session.once("connect", r));
    await new Promise(r => setImmediate(r));
    armed = true;
    const complete = new Promise(r => (onComplete = r));
    session.goaway(0, 0, opaque);
    if (total < GOAWAY_WIRE_SIZE) await complete;
    const all = Buffer.concat(received);
    let off = 0;
    while (off + 9 <= all.length && all[off + 3] !== 7) off += 9 + all.readUIntBE(off, 3);
    const len = all.readUIntBE(off, 3);
    const payload = all.subarray(off + 17, off + 9 + len);
    let ok = 0;
    for (const b of payload) if (b === 0x41) ok++;
    console.log(JSON.stringify({ fired, declared: payload.length, ok }));
    process.exit(0);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const result = JSON.parse(stdout.trim());
  expect(result).toEqual({ fired: true, declared: 64 * 1024, ok: 64 * 1024 });
  expect(exitCode).toBe(0);
}, 15_000);

it("http2 padded DATA write survives a re-entrant stream write from a JS Duplex _write", async () => {
  // With padding enabled, a single-frame DATA write that crosses the 16 KiB cork boundary
  // flushes the cork into the JS transport mid-frame (onWrite → Duplex _write). A transport
  // that writes to another padded stream from inside its _write re-enters the same padded
  // send path while the outer frame is still being assembled. That must neither abort the
  // process nor clobber the outer frame's bytes: every payload byte of all three writes has
  // to reach the transport (same totals as node).
  const fixture = `
    const http2 = require("node:http2");
    const { Duplex } = require("node:stream");
    // fill: 13000 -> 9+13256 corked; outer: 12000 -> 9+12256, crosses the cork boundary;
    // side: 3000 -> 9+3256, written from inside the transport _write during that flush.
    const EXPECTED_WIRE = 9 + 13256 + 9 + 12256 + 9 + 3256;
    let side, armed = false, reentered = false, total = 0, onComplete;
    const counts = { 0x41: 0, 0x42: 0, 0x43: 0 };
    const fail = what => err => {
      console.error(what, err);
      process.exit(1);
    };
    const duplex = new Duplex({
      read() {},
      write(chunk, enc, cb) {
        if (armed) {
          for (const b of chunk) if (b in counts) counts[b]++;
          total += chunk.length;
          // The first chunk carrying outer's payload is the mid-frame cork flush.
          if (!reentered && chunk.includes(0x41)) {
            reentered = true;
            side.write(Buffer.alloc(3000, 0x42));
          }
          if (total >= EXPECTED_WIRE && onComplete) onComplete();
        }
        cb();
      },
    });
    const session = http2.connect("http://127.0.0.1:1", {
      createConnection: () => duplex,
      paddingStrategy: http2.constants.PADDING_STRATEGY_MAX,
    });
    session.on("error", fail("session error"));
    await new Promise(r => session.once("connect", r));
    const frame = (type, flags) => Buffer.from([0, 0, 0, type, flags, 0, 0, 0, 0]);
    // server preface by hand: empty SETTINGS, then the ACK for the client's SETTINGS
    duplex.push(Buffer.concat([frame(4, 0), frame(4, 1)]));
    await new Promise(r => setImmediate(r));
    side = session.request({ ":method": "POST", ":path": "/side" }, { endStream: false });
    const outer = session.request({ ":method": "POST", ":path": "/outer" }, { endStream: false });
    const fill = session.request({ ":method": "POST", ":path": "/fill" }, { endStream: false });
    for (const s of [side, outer, fill]) s.on("error", fail("stream error"));
    // The three HEADERS frames leave the cork in this tick's deferred auto-flush, which runs
    // before the loop reaches the next immediate.
    await new Promise(r => setImmediate(r));
    const complete = new Promise(r => (onComplete = r));
    fill.write(Buffer.alloc(13000, 0x43));
    armed = true;
    outer.write(Buffer.alloc(12000, 0x41));
    if (total < EXPECTED_WIRE) await complete;
    console.log(JSON.stringify({ reentered, total, A: counts[0x41], B: counts[0x42], C: counts[0x43] }));
    process.exit(0);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout.trim())).toEqual({ reentered: true, total: 28795, A: 12000, B: 3000, C: 13000 });
  expect(exitCode).toBe(0);
});

it("http2 server sends protocol-error GOAWAY on stream 0", async () => {
  // RFC 9113 section 6.8: GOAWAY frames MUST be sent with a stream identifier
  // of 0 in the frame header; the last processed stream id lives in the
  // payload. Trigger a connection-level protocol violation (a PING addressed
  // to stream 1) from a raw socket and inspect the GOAWAY frame the server
  // writes back.
  const server = http2.createServer();
  server.on("error", () => {});
  server.on("session", session => session.on("error", () => {}));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  try {
    const chunks = [];
    const { promise: closed, resolve: onClose } = Promise.withResolvers();
    const socket = net.connect(server.address().port, "127.0.0.1", () => {
      socket.write(http2utils.kClientMagic);
      socket.write(new http2utils.SettingsFrame().data);
      // PING frame (type 0x6) addressed to stream 1 is a connection error.
      socket.write(Buffer.concat([new http2utils.Frame(8, 0x6, 0, 1).data, Buffer.alloc(8)]));
    });
    socket.on("error", () => {});
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("close", onClose);
    await closed;

    const data = Buffer.concat(chunks);
    let offset = 0;
    let goaway = null;
    while (offset + 9 <= data.length) {
      const length = data.readUIntBE(offset, 3);
      const type = data.readUInt8(offset + 3);
      if (type === 0x07) {
        goaway = data.subarray(offset, offset + 9 + length);
        break;
      }
      offset += 9 + length;
    }

    expect(goaway).not.toBeNull();
    // Frame header stream identifier must be 0 (the connection stream).
    expect(goaway.readUInt32BE(5) & 0x7fffffff).toBe(0);
    // Payload: last-stream-id (no stream was ever opened) followed by the
    // error code, which must still be PROTOCOL_ERROR.
    expect(goaway.readUInt32BE(9) & 0x7fffffff).toBe(0);
    expect(goaway.readUInt32BE(13)).toBe(http2.constants.NGHTTP2_PROTOCOL_ERROR);
  } finally {
    server.close();
  }
});

it("http2 client receives 'goaway' when the server rejects a stream", async () => {
  // When the server rejects a stream and gives up on the session, the GOAWAY
  // it sends must be readable by a conforming client: the client should emit
  // 'goaway' with the server's error code instead of treating the frame
  // itself as a protocol error.
  const server = http2.createServer({ maxSessionRejectedStreams: 0, settings: { maxHeaderListSize: 100 } });
  server.on("error", () => {});
  server.on("session", session => session.on("error", () => {}));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  try {
    const { promise: goawayReceived, resolve: onGoaway } = Promise.withResolvers();
    const { promise: clientClosed, resolve: onClientClose } = Promise.withResolvers();
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    let sessionError = null;
    client.on("error", err => {
      sessionError = err;
    });
    client.on("close", onClientClose);
    client.on("goaway", (code, lastStreamID, opaqueData) => {
      onGoaway({ code, lastStreamID, opaqueData });
    });

    // The header block exceeds the server's maxHeaderListSize, so the server
    // rejects the stream; with maxSessionRejectedStreams: 0 it answers with a
    // GOAWAY carrying NGHTTP2_ENHANCE_YOUR_CALM.
    const req = client.request({ ":path": "/", "x-filler": Buffer.alloc(256, "a").toString() });
    req.on("error", () => {});
    req.end();

    const { code } = await goawayReceived;
    expect(code).toBe(http2.constants.NGHTTP2_ENHANCE_YOUR_CALM);

    await clientClosed;
    // Like Node, a non-NO_ERROR GOAWAY destroys the session with
    // ERR_HTTP2_SESSION_ERROR (verified against Node 26: a server-sent
    // ENHANCE_YOUR_CALM goaway yields exactly this error on the client).
    expect(sessionError?.code).toBe("ERR_HTTP2_SESSION_ERROR");
    expect(sessionError?.message).toBe("Session closed with error code 11");
  } finally {
    server.close();
  }
});

it("stream.close(NGHTTP2_REFUSED_STREAM) in a handler doesn't count against maxSessionRejectedStreams", async () => {
  const server = http2.createServer({ maxSessionRejectedStreams: 2 });
  server.on("stream", stream => {
    stream.on("error", () => {});
    stream.close(http2.constants.NGHTTP2_REFUSED_STREAM);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  client.on("error", () => {});
  try {
    const rstCodes = [];
    for (let i = 0; i < 5; i++) {
      const req = client.request({ ":path": "/" });
      req.on("error", () => {});
      await new Promise(resolve => req.on("close", resolve));
      rstCodes.push(req.rstCode);
    }
    expect(rstCodes).toEqual(Array(5).fill(http2.constants.NGHTTP2_REFUSED_STREAM));
  } finally {
    client.destroy();
    server.close();
  }
});

it("streams refused over maxConcurrentStreams count against maxSessionInvalidFrames", async () => {
  // :method GET, :scheme http and :path / from the static table, then a literal :authority.
  const requestBlock = Buffer.concat([Buffer.from([0x82, 0x86, 0x84, 0x01, 0x09]), Buffer.from("localhost")]);
  const server = http2.createServer({
    maxSessionInvalidFrames: 1,
    maxSessionRejectedStreams: 1,
    settings: { maxConcurrentStreams: 1 },
  });
  const { promise: sessionError, resolve: onSessionError } = Promise.withResolvers();
  server.on("sessionError", onSessionError);
  // Stream 1 stays open and uses up the limit.
  server.on("stream", stream => stream.on("error", () => {}));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const socket = net.connect(server.address().port, "127.0.0.1");
  try {
    socket.write(
      Buffer.concat([
        http2utils.kClientMagic,
        new http2utils.SettingsFrame().data,
        ...[1, 3, 5, 7, 9].map(id => new http2utils.HeadersFrame(id, requestBlock, 0, true, true).data),
      ]),
    );
    const received = Buffer.concat(await socket.toArray());
    const frames = [];
    for (let offset = 0; offset + 9 <= received.length; offset += 9 + received.readUIntBE(offset, 3)) {
      const type = received[offset + 3];
      if (type === 3) frames.push(["RST_STREAM", received.readUInt32BE(offset + 5), received.readUInt32BE(offset + 9)]);
      if (type === 7) frames.push(["GOAWAY", received.readUInt32BE(offset + 13)]);
    }
    // Node tears the session down when `count++ > maxSessionInvalidFrames`, so at the third refusal.
    expect(frames).toEqual([
      ["RST_STREAM", 3, http2.constants.NGHTTP2_REFUSED_STREAM],
      ["RST_STREAM", 5, http2.constants.NGHTTP2_REFUSED_STREAM],
      ["RST_STREAM", 7, http2.constants.NGHTTP2_REFUSED_STREAM],
      ["GOAWAY", http2.constants.NGHTTP2_INTERNAL_ERROR],
    ]);
    expect((await sessionError).code).toBe("ERR_HTTP2_TOO_MANY_INVALID_FRAMES");
  } finally {
    socket.destroy();
    server.close();
  }
});

it.each(["createServer", "createSecureServer"])("http2.%s().updateSettings() accepts undefined", factory => {
  const server = http2[factory]();
  expect(server.updateSettings()).toBeUndefined();
  expect(server.updateSettings(undefined)).toBeUndefined();
  expect(() => server.updateSettings(null)).toThrow(
    expect.objectContaining({
      code: "ERR_INVALID_ARG_TYPE",
      message: 'The "settings" argument must be of type object. Received null',
    }),
  );
});

describe("Http2Session#settings()", () => {
  /** Both ends of one connection, after the first SETTINGS exchange. */
  async function connectedSessions(connect) {
    const server = http2.createServer();
    const { promise: serverSession, resolve: onSession } = Promise.withResolvers();
    server.once("session", onSession);
    const client = await connect(server);
    const session = await serverSession;
    for (const side of [client, session]) if (side.pendingSettingsAck) await once(side, "localSettings");
    return { client, server: session, close: () => (client.destroy(), server.close()) };
  }
  const overTcp = async server => {
    await once(server.listen(0, "127.0.0.1"), "listening");
    return http2.connect(`http://127.0.0.1:${server.address().port}`);
  };
  const overDuplexPair = server => {
    const [clientSide, serverSide] = duplexPair();
    server.emit("connection", serverSide);
    return http2.connect("http://localhost", { createConnection: () => clientSide });
  };

  it.each(["client", "server"])("ignores a falsy callback on a %s session", async side => {
    const sessions = await connectedSessions(overTcp);
    try {
      const session = sessions[side];
      const log = [];
      const { promise: done, resolve } = Promise.withResolvers();
      session.on("localSettings", settings => {
        log.push(`localSettings ${settings.headerTableSize}`);
        if (settings.headerTableSize === 5000) resolve();
      });
      const callback = (err, settings) => log.push(`callback ${settings.headerTableSize}`);
      [null, 0, callback, "", false].forEach((cb, i) => session.settings({ headerTableSize: (i + 1) * 1000 }, cb));
      expect(() => session.settings(null, 1)).toThrow('The "settings" argument must be of type object. Received null');
      expect(() => session.settings({}, 1)).toThrow(
        'The "callback" argument must be of type function. Received type number (1)',
      );
      await done;
      expect(log).toEqual([
        "localSettings 1000",
        "localSettings 2000",
        "callback 3000",
        "localSettings 3000",
        "localSettings 4000",
        "localSettings 5000",
      ]);
    } finally {
      sessions.close();
    }
  });

  // duplexPair() delivers the peer's ACK before settings() returns.
  it.each(["client", "server"])("runs each callback on its own ACK over duplexPair() on a %s session", async side => {
    const sessions = await connectedSessions(overDuplexPair);
    try {
      const acked = [];
      for (const headerTableSize of [1000, 2000, 3000]) {
        const { promise, resolve, reject } = Promise.withResolvers();
        sessions[side].settings({ headerTableSize }, (err, settings) => (err ? reject(err) : resolve(settings)));
        acked.push((await promise).headerTableSize);
      }
      expect(acked).toEqual([1000, 2000, 3000]);
    } finally {
      sessions.close();
    }
  });

  it("doesn't install the context of a caller inside another Bun.ModuleGraph", async () => {
    const als = new AsyncLocalStorage();
    const sessions = await als.run("session", () => connectedSessions(overTcp));
    const graph = new Bun.ModuleGraph();
    try {
      const stores = [];
      const { promise: acked, resolve } = Promise.withResolvers();
      sessions.client.on("localSettings", () => {
        stores.push(`'localSettings' in ${als.getStore()}`);
        resolve();
      });
      graph.run(() =>
        als.run("tenant", () => sessions.client.settings({}, () => stores.push(`callback in ${als.getStore()}`))),
      );
      await acked;
      expect(stores).toEqual(["callback in session", "'localSettings' in session"]);
    } finally {
      graph.dispose();
      sessions.close();
    }
  });
});

describe("Http2Stream#state", () => {
  const idle = {
    state: http2.constants.NGHTTP2_STREAM_STATE_IDLE,
    weight: 0,
    sumDependencyWeight: 0,
    localClose: 0,
    remoteClose: 0,
    localWindowSize: 0,
  };

  it("reports an idle stream after the stream closed with unread data", async () => {
    const server = http2.createServer();
    server.on("stream", stream => {
      stream.respond({ ":status": 200 });
      stream.end(Buffer.alloc(100, "a"));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const req = client.request({ ":path": "/" });
      await once(req, "response");
      // The second PING ACK proves the session read from the socket again after the stream closed.
      for (let i = 0; i < 2; i++) {
        const { promise, resolve, reject } = Promise.withResolvers();
        client.ping(err => (err ? reject(err) : resolve()));
        await promise;
      }
      expect({ closed: req.closed, destroyed: req.destroyed, state: req.state }).toEqual({
        closed: true,
        destroyed: false,
        state: idle,
      });
      expect(Bun.inspect(req)).toContain("closed: true");
    } finally {
      client.destroy();
      server.close();
    }
  });

  const closed = {
    state: http2.constants.NGHTTP2_STREAM_STATE_CLOSED,
    weight: 16,
    sumDependencyWeight: 0,
    localClose: 1,
    remoteClose: 1,
    localWindowSize: 65535,
  };

  // What `state` reads at each moment between the close on the wire and destroy(), on both sides. `respond` answers the request.
  async function statesWhileClosing(respond) {
    const seen = {};
    const note = (moment, stream) => {
      if (stream.closed && !stream.destroyed) seen[moment] = stream.state;
    };
    const onClientClose = ({ stream }) => note("client close channel", stream);
    const onServerClose = ({ stream }) => note("server close channel", stream);
    dc.subscribe("http2.client.stream.close", onClientClose);
    dc.subscribe("http2.server.stream.close", onServerClose);
    const server = http2.createServer();
    const serverClosed = Promise.withResolvers();
    server.on("stream", stream => {
      stream.on("error", () => {});
      stream.on("finish", () => note("server 'finish'", stream));
      stream.on("close", serverClosed.resolve);
      stream.resume().on("end", () => respond(stream, () => note("server end() callback", stream)));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const req = client.request({ ":path": "/", ":method": "POST" });
      req.on("error", () => {});
      req.on("end", () => note("client 'end'", req));
      req.resume().end("request");
      // Not once(), which rejects on 'error'.
      await Promise.all([new Promise(resolve => req.on("close", resolve)), serverClosed.promise]);
      return seen;
    } finally {
      dc.unsubscribe("http2.client.stream.close", onClientClose);
      dc.unsubscribe("http2.server.stream.close", onServerClose);
      client.destroy();
      server.close();
    }
  }

  it("reports a closed stream from the close on the wire until destroy()", async () => {
    const seen = await statesWhileClosing((stream, callback) => {
      stream.respond({ ":status": 200 });
      stream.end("response", callback);
    });
    expect(seen).toEqual({
      "client close channel": closed,
      "client 'end'": closed,
      "server close channel": closed,
      "server end() callback": closed,
      "server 'finish'": closed,
    });
  });

  it("reports a closed stream to the side whose peer destroyed it", async () => {
    expect(await statesWhileClosing(stream => stream.destroy())).toEqual({
      "client close channel": closed,
      "client 'end'": closed,
    });
  });

  it.each([http2.constants.NGHTTP2_CANCEL, http2.constants.NGHTTP2_INTERNAL_ERROR])(
    "reports a closed stream to the close channel of the side whose peer reset it with code %d",
    async code => {
      const seen = await statesWhileClosing(stream => stream.close(code));
      expect(seen["client close channel"]).toEqual(closed);
    },
  );

  it("reports the one half that a reserved stream has", async () => {
    const halves = ({ state, localClose, remoteClose }) => ({ state, localClose, remoteClose });
    const atServer = Promise.withResolvers();
    const atClient = Promise.withResolvers();
    const server = http2.createServer();
    server.on("stream", stream => {
      stream.pushStream({ ":path": "/pushed" }, (err, pushed) => {
        if (err) return atServer.reject(err);
        atServer.resolve(halves(pushed.state));
        pushed.respond({ ":status": 200 });
        pushed.end("pushed");
        stream.respond({ ":status": 200 });
        stream.end("main");
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      client.on("error", atClient.reject);
      client.on("stream", pushed => atClient.resolve(halves(pushed.resume().state)));
      client.request({ ":path": "/" }).resume();
      expect({ server: await atServer.promise, client: await atClient.promise }).toEqual({
        server: { state: http2.constants.NGHTTP2_STREAM_STATE_RESERVED_LOCAL, localClose: 0, remoteClose: 1 },
        client: { state: http2.constants.NGHTTP2_STREAM_STATE_RESERVED_REMOTE, localClose: 1, remoteClose: 0 },
      });
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("doesn't throw on a pushed stream", async () => {
    const server = http2.createServer();
    server.on("stream", stream => {
      stream.pushStream({ ":path": "/pushed" }, (err, pushed) => {
        if (err) return stream.destroy(err);
        pushed.respond({ ":status": 200 });
        pushed.end("pushed");
        stream.respond({ ":status": 200 });
        stream.end("main");
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const { promise: atStream, resolve, reject } = Promise.withResolvers();
      client.on("error", reject);
      client.on("stream", pushed => {
        pushed.resume();
        try {
          resolve(Object.keys(pushed.state).sort());
        } catch (err) {
          reject(err);
        }
      });
      client.request({ ":path": "/" }).resume();
      expect(await atStream).toEqual(Object.keys(idle).sort());
    } finally {
      client.destroy();
      server.close();
    }
  });
});

// node's Http2Session#goawayCode / #goawayLastStreamID report the GOAWAY frame this side
// received (0 / 0 until one arrives). Expected values below were checked against node v26.3.0.
describe.concurrent("http2 session goawayCode / goawayLastStreamID", () => {
  const goawayState = session => ({ goawayCode: session.goawayCode, goawayLastStreamID: session.goawayLastStreamID });
  const noGoaway = { goawayCode: 0, goawayLastStreamID: 0 };

  // One connected session, seen from both ends. The server answers every request immediately.
  async function connectedPair() {
    const server = http2.createServer();
    server.on("stream", stream => stream.respond({ ":status": 200 }, { endStream: true }));
    const { promise: serverSessionPromise, resolve: onServerSession } = Promise.withResolvers();
    server.once("session", onServerSession);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const { promise: connected, resolve: onConnect } = Promise.withResolvers();
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`, onConnect);
    client.on("error", () => {});
    const serverSession = await serverSessionPromise;
    serverSession.on("error", () => {});
    await connected;
    return { server, client, serverSession };
  }

  async function requestOnce(client) {
    const req = client.request({ ":path": "/" });
    req.on("error", () => {});
    req.resume();
    await new Promise(resolve => req.once("close", resolve));
  }

  // Resolves with the 'goaway' event arguments and what the getters reported while it was emitted.
  function goawayReceived(session) {
    return new Promise(resolve =>
      session.once("goaway", (code, lastStreamID) =>
        resolve({ args: [code, lastStreamID], getters: goawayState(session) }),
      ),
    );
  }

  function closed(session) {
    return new Promise(resolve => session.once("close", resolve));
  }

  it("are getters that report 0 / 0 on client and server sessions before any GOAWAY is received", async () => {
    const { server, client, serverSession } = await connectedPair();
    try {
      expect(goawayState(client)).toEqual(noGoaway);
      expect(goawayState(serverSession)).toEqual(noGoaway);
      for (const session of [client, serverSession]) {
        for (const name of ["goawayCode", "goawayLastStreamID"]) {
          let proto = Object.getPrototypeOf(session);
          while (proto !== null && !Object.hasOwn(proto, name)) proto = Object.getPrototypeOf(proto);
          const descriptor = proto === null ? undefined : Object.getOwnPropertyDescriptor(proto, name);
          expect(typeof descriptor?.get).toBe("function");
          expect(descriptor.set).toBeUndefined();
        }
      }
    } finally {
      client.destroy();
      serverSession.destroy();
      server.close();
    }
  });

  it("client session reports the code and last stream id of the GOAWAY the server sent", async () => {
    const { server, client, serverSession } = await connectedPair();
    try {
      await requestOnce(client); // stream 1, so a Last-Stream-ID of 1 names a real stream
      const received = goawayReceived(client);
      const clientClosed = closed(client);
      serverSession.goaway(http2.constants.NGHTTP2_ENHANCE_YOUR_CALM, 1);
      // Sending a GOAWAY does not count as receiving one.
      expect(goawayState(serverSession)).toEqual(noGoaway);

      const expected = { goawayCode: http2.constants.NGHTTP2_ENHANCE_YOUR_CALM, goawayLastStreamID: 1 };
      expect(await received).toEqual({ args: [expected.goawayCode, expected.goawayLastStreamID], getters: expected });
      // A GOAWAY with an error code destroys the receiving session; the values survive that.
      await clientClosed;
      expect(client.destroyed).toBe(true);
      expect(goawayState(client)).toEqual(expected);
    } finally {
      client.destroy();
      serverSession.destroy();
      server.close();
    }
  });

  it("server session reports the code and last stream id of the GOAWAY the client sent", async () => {
    const { server, client, serverSession } = await connectedPair();
    try {
      const received = goawayReceived(serverSession);
      const serverSessionClosed = closed(serverSession);
      // From a client, Last-Stream-ID names a server-initiated (even) stream.
      client.goaway(http2.constants.NGHTTP2_CANCEL, 2);
      expect(goawayState(client)).toEqual(noGoaway);

      const expected = { goawayCode: http2.constants.NGHTTP2_CANCEL, goawayLastStreamID: 2 };
      expect(await received).toEqual({ args: [expected.goawayCode, expected.goawayLastStreamID], getters: expected });
      await serverSessionClosed;
      expect(serverSession.destroyed).toBe(true);
      expect(goawayState(serverSession)).toEqual(expected);
    } finally {
      client.destroy();
      serverSession.destroy();
      server.close();
    }
  });

  it("a graceful GOAWAY leaves goawayCode at 0 but still records the last stream id", async () => {
    const { server, client, serverSession } = await connectedPair();
    try {
      await requestOnce(client);
      const received = goawayReceived(client);
      const clientClosed = closed(client);
      // No explicit Last-Stream-ID: like node, the last stream the server processed (1) goes out.
      serverSession.goaway();
      expect(goawayState(serverSession)).toEqual(noGoaway);

      const expected = { goawayCode: http2.constants.NGHTTP2_NO_ERROR, goawayLastStreamID: 1 };
      expect(await received).toEqual({ args: [0, 1], getters: expected });
      // NO_ERROR starts a graceful close; with no streams left the session closes on its own.
      await clientClosed;
      expect(goawayState(client)).toEqual(expected);
    } finally {
      client.destroy();
      serverSession.destroy();
      server.close();
    }
  });
});

// node declares Http2Session#destroy(error = NGHTTP2_NO_ERROR, code). An undefined error takes
// the numeric default, which then replaces code, so destroy(undefined, code) puts NGHTTP2_NO_ERROR
// on the wire exactly like destroy(); the code argument is only sent next to an Error (or null).
// The table is what the peer's 'goaway' event reports under node v26.3.0 for client and server
// sessions alike.
describe.concurrent("http2 session.destroy(error, code) sends the GOAWAY code node sends", () => {
  const { NGHTTP2_NO_ERROR, NGHTTP2_REFUSED_STREAM } = http2.constants;
  const shapes = {
    "destroy()": [],
    "destroy(undefined, REFUSED_STREAM)": [undefined, NGHTTP2_REFUSED_STREAM],
    "destroy(undefined, -1)": [undefined, -1],
    "destroy(null, REFUSED_STREAM)": [null, NGHTTP2_REFUSED_STREAM],
    "destroy(REFUSED_STREAM)": [NGHTTP2_REFUSED_STREAM],
    "destroy(new Error('boom'), REFUSED_STREAM)": [new Error("boom"), NGHTTP2_REFUSED_STREAM],
  };
  const expected = {
    "destroy()": { goaway: NGHTTP2_NO_ERROR, error: undefined },
    "destroy(undefined, REFUSED_STREAM)": { goaway: NGHTTP2_NO_ERROR, error: undefined },
    "destroy(undefined, -1)": { goaway: NGHTTP2_NO_ERROR, error: undefined },
    "destroy(null, REFUSED_STREAM)": { goaway: NGHTTP2_REFUSED_STREAM, error: undefined },
    "destroy(REFUSED_STREAM)": { goaway: NGHTTP2_REFUSED_STREAM, error: "ERR_HTTP2_SESSION_ERROR" },
    "destroy(new Error('boom'), REFUSED_STREAM)": { goaway: NGHTTP2_REFUSED_STREAM, error: "boom" },
  };

  // Destroys a fresh session with `args` and reports the GOAWAY code its peer received plus the
  // 'error' (code, or message for a plain Error) the destroyed session itself emitted, if any.
  async function destroySession(side, args) {
    const server = http2.createServer();
    const { promise: serverSessionPromise, resolve: onServerSession } = Promise.withResolvers();
    server.once("session", onServerSession);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const { promise: connected, resolve: onConnect } = Promise.withResolvers();
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`, onConnect);
    client.on("error", () => {});
    const serverSession = await serverSessionPromise;
    serverSession.on("error", () => {});
    await connected;
    try {
      const [session, peer] = side === "client" ? [client, serverSession] : [serverSession, client];
      let error;
      session.on("error", e => (error = e.code ?? e.message));
      const { promise: goawayReceived, resolve: onGoaway } = Promise.withResolvers();
      peer.once("goaway", onGoaway);
      const { promise: closed, resolve: onClose } = Promise.withResolvers();
      session.once("close", onClose);
      session.destroy(...args);
      const goaway = await goawayReceived;
      await closed;
      return { goaway, error };
    } finally {
      client.destroy();
      serverSession.destroy();
      server.close();
    }
  }

  async function destroyEveryShape(side) {
    const names = Object.keys(shapes);
    const results = await Promise.all(names.map(name => destroySession(side, shapes[name])));
    return Object.fromEntries(names.map((name, i) => [name, results[i]]));
  }

  it("from a client session", async () => {
    expect(await destroyEveryShape("client")).toEqual(expected);
  });

  it("from a server session", async () => {
    expect(await destroyEveryShape("server")).toEqual(expected);
  });
});

it(
  "http2 server with minimal maxSessionMemory handles multiple requests",
  async () => {
    const server = http2.createServer({ maxSessionMemory: 1 });

    server.on("session", session => {
      session.on("stream", stream => {
        stream.on("end", function () {
          this.respond(
            {
              ":status": 200,
            },
            {
              endStream: true,
            },
          );
        });
        stream.resume();
      });
    });

    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    // Both peers get the smallest limit. A closed stream that still counts on the server fails the test.
    const client = http2.connect(`http://127.0.0.1:${port}`, { maxSessionMemory: 1 });

    // Fail on a session-level error (e.g. GOAWAY with ENHANCE_YOUR_CALM) instead of hanging until the timeout.
    let sessionError = null;
    client.on("error", err => {
      sessionError = err;
    });

    try {
      // Debug builds spend several milliseconds of CPU per request, so scale the total down there.
      // Batches of 50 stay well under the advertised maxConcurrentStreams of 100.
      const TOTAL = isDebug ? 1_000 : 12_000;
      const BATCH = 50;
      let ok = 0;

      for (let sent = 0; sent < TOTAL; sent += BATCH) {
        if (sessionError) throw sessionError;
        await Promise.all(
          Array.from(
            { length: Math.min(BATCH, TOTAL - sent) },
            () =>
              new Promise((resolve, reject) => {
                const stream = client.request({ ":method": "POST" });
                stream.on("error", reject);
                stream.on("response", headers => {
                  if (headers[":status"] === 200) ok++;
                });
                stream.on("close", resolve);
                stream.end();
              }),
          ),
        );
      }

      if (sessionError) throw sessionError;
      expect(ok).toBe(TOTAL);
    } finally {
      client.close();
      server.close();
    }
  },
  isCI ? undefined : 15_000 * ASAN_MULTIPLIER,
);

it("http2.createServer validates input options", () => {
  // Test invalid options passed to createServer
  const invalidOptions = [1, true, "test", null, Symbol("test")];

  invalidOptions.forEach(invalidOption => {
    expect(() => http2.createServer(invalidOption)).toThrow(
      'The "options" argument must be of type object.' + invalidArgTypeHelper(invalidOption),
    );
  });

  // Test invalid options.settings passed to createServer
  invalidOptions.forEach(invalidSettingsOption => {
    expect(() => http2.createServer({ settings: invalidSettingsOption })).toThrow(
      'The "options.settings" property must be of type object.' + invalidArgTypeHelper(invalidSettingsOption),
    );
  });

  // Test that http2.createServer validates numeric range options
  const rangeTests = {
    maxSessionInvalidFrames: [
      {
        val: -1,
        err: {
          name: "RangeError",
          code: "ERR_OUT_OF_RANGE",
        },
      },
      {
        val: Number.NEGATIVE_INFINITY,
        err: {
          name: "RangeError",
          code: "ERR_OUT_OF_RANGE",
        },
      },
    ],
    maxSessionRejectedStreams: [
      {
        val: -1,
        err: {
          name: "RangeError",
          code: "ERR_OUT_OF_RANGE",
        },
      },
      {
        val: Number.NEGATIVE_INFINITY,
        err: {
          name: "RangeError",
          code: "ERR_OUT_OF_RANGE",
        },
      },
    ],
  };

  Object.entries(rangeTests).forEach(([opt, tests]) => {
    tests.forEach(({ val, err }) => {
      expect(() => http2.createServer({ [opt]: val })).toThrow();

      // Note: Bun's expect doesn't have the same detailed error matching as Node's assert,
      // so we're just checking that it throws an error with the expected name
      let error;
      try {
        http2.createServer({ [opt]: val });
      } catch (e) {
        error = e;
      }

      expect(error).toBeTruthy();
      expect(error?.name).toBe(err.name);
      expect(error?.code).toBe(err.code);
    });
  });
});

it("http2 server handles multiple concurrent requests", async () => {
  const body = "<html><head></head><body><h1>this is some data</h2></body></html>";
  const server = http2.createServer();
  const count = 100;

  // Stream handler
  function onStream(stream, headers, flags) {
    expect(headers[":scheme"]).toBe("http");
    expect(headers[":authority"]).toBeTruthy();
    expect(headers[":method"]).toBe("GET");
    expect(flags).toBe(5);

    stream.respond({
      "content-type": "text/html",
      ":status": 200,
    });

    stream.write(body.slice(0, 20));
    stream.end(body.slice(20));
  }

  // Register stream handler
  server.on("stream", (stream, headers, flags) => onStream(stream, headers, flags));

  return await new Promise(resolve => {
    server.on("close", () => {
      resolve();
    });

    server.listen(0);

    server.on("listening", () => {
      const port = server.address().port;
      const client = http2.connect(`http://localhost:${port}`);

      client.setMaxListeners(101);
      client.on("goaway", console.log);

      client.on("connect", () => {
        expect(client.encrypted).toBeFalsy();
        expect(client.originSet).toBeFalsy();
        expect(client.alpnProtocol).toBe("h2c");
      });

      let countdown = count;
      function countDown() {
        countdown--;
        if (countdown === 0) {
          client.close();
          server.close();
        }
      }

      for (let n = 0; n < count; n++) {
        const req = client.request();

        req.on("response", function (headers) {
          expect(headers[":status"]).toBe(200);
          expect(headers["content-type"]).toBe("text/html");
          expect(headers.date).toBeTruthy();
        });

        let data = "";
        req.setEncoding("utf8");
        req.on("data", d => (data += d));

        req.on("end", () => {
          expect(body).toBe(data);
        });

        req.on("close", () => countDown());
      }
    });
  });
});

it("http2 connect supports various URL formats", async done => {
  const { mustCall } = createCallCheckCtx(done);
  return await new Promise(resolve => {
    const server = http2.createServer();
    server.listen(0);

    server.on("listening", function () {
      const port = this.address().port;

      const items = [
        [`http://localhost:${port}`],
        [new URL(`http://localhost:${port}`)],
        [{ protocol: "http:", hostname: "localhost", port }],
        [{ port }, { protocol: "http:" }],
        [{ port, hostname: "127.0.0.1" }, { protocol: "http:" }],
      ];

      let countdown = items.length + 1;
      function countDown() {
        countdown--;
        if (countdown === 0) {
          setImmediate(() => {
            server.close();
            resolve();
          });
        }
      }

      const maybeClose = client => {
        client.close();
        countDown();
      };

      items.forEach(i => {
        const client = http2.connect.apply(null, i);
        client.on("connect", () => maybeClose(client));
        client.on("close", mustCall());
      });

      // Will fail because protocol does not match the server.
      const client = http2.connect({
        port: port,
        protocol: "https:",
      });
      client.on("error", () => countDown());
      client.on("close", mustCall());
    });
  });
});

// The client corks its connection preface before the socket has connected. A write on a
// connecting socket consumes the kernel's pending connect error, and the refused connect
// is then reported as ECONNRESET. The fixture prints the error shape; Node.js and Bun must
// print the same line.
describe("http2.connect() protocol", () => {
  // Resolves with the :scheme the server saw for a headers object and for a raw header list.
  async function schemesSeenByServer(connect) {
    const server = http2.createServer();
    server.on("stream", (stream, headers) => {
      stream.respond({ ":status": 200, "x-scheme": headers[":scheme"] }, { endStream: true });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = connect(server.address().port);
    try {
      const responses = [{ ":path": "/" }, [":path", "/"]].map(headers => once(client.request(headers), "response"));
      return (await Promise.all(responses)).map(([headers]) => headers["x-scheme"]);
    } finally {
      client.destroy();
      server.close();
    }
  }

  it("throws ERR_HTTP2_UNSUPPORTED_PROTOCOL with Node's message", () => {
    expect(() => http2.connect("ftp://127.0.0.1:1")).toThrow(
      expect.objectContaining({ code: "ERR_HTTP2_UNSUPPORTED_PROTOCOL", message: 'protocol "ftp:" is unsupported.' }),
    );
  });

  it("accepts any protocol when createConnection opens the socket", async () => {
    const connect = port =>
      http2.connect(`ftp://127.0.0.1:${port}`, { createConnection: () => net.connect(port, "127.0.0.1") });
    expect(await schemesSeenByServer(connect)).toEqual(["ftp", "ftp"]);
  });

  it("uses options.protocol as the default :scheme", async () => {
    const connect = port => http2.connect({ hostname: "127.0.0.1", port }, { protocol: "http:" });
    expect(await schemesSeenByServer(connect)).toEqual(["http", "http"]);
  });
});

it("http2 client reports ECONNREFUSED for a refused connect, like Node.js", async () => {
  const fixture = path.join(import.meta.dir, "http2-connect-refused.fixture.js");
  async function run(exe) {
    await using proc = Bun.spawn({ cmd: [exe, fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const expected = {
    code: "ECONNREFUSED",
    syscall: "connect",
    address: "127.0.0.1",
    portMatches: true,
    message: "connect ECONNREFUSED 127.0.0.1:<port>",
  };

  const bunRun = await run(bunExe());
  expect(bunRun.stderr).toBe("");
  expect(JSON.parse(bunRun.stdout)).toEqual(expected);
  expect(bunRun.exitCode).toBe(0);

  const node = nodeExe();
  if (node) {
    const nodeRun = await run(node);
    expect(JSON.parse(nodeRun.stdout)).toEqual(expected);
    expect(nodeRun.stdout).toBe(bunRun.stdout);
    expect(nodeRun.exitCode).toBe(0);
  }
});

it("http2 request.close() validates input and manages stream state", async done => {
  const { mustCall } = createCallCheckCtx(done);
  const server = http2.createServer();

  server.on("stream", stream => {
    stream.on("close", () => {});
    stream.respond();
    stream.end("ok");
  });

  return await new Promise(resolve => {
    server.listen(0, () => {
      const port = server.address().port;
      const client = http2.connect(`http://localhost:${port}`);
      const req = client.request();
      const closeCode = 1;

      // Test out of range code
      expect(() => req.close(2 ** 32)).toThrow(
        'The value of "code" is out of range. It must be ' + ">= 0 && <= 4294967295. Received 4294967296",
      );
      expect(req.closed).toBe(false);

      // Test invalid callback argument types
      [true, 1, {}, [], null, "test"].forEach(notFunction => {
        expect(() => req.close(closeCode, notFunction)).toThrow();
        expect(req.closed).toBe(false);
      });

      // Valid close call with callback
      req.close(closeCode, mustCall());

      expect(req.closed).toBe(true);

      // Store original _destroy method
      const originalDestroy = req._destroy;

      // Replace _destroy to check if it's called
      req._destroy = mustCall((...args) => {
        return originalDestroy.apply(req, args);
      });

      // Second call doesn't do anything
      req.close(closeCode + 1);

      req.on("close", () => {
        expect(req.destroyed).toBe(true);
        expect(req.rstCode).toBe(closeCode);

        server.close();
        client.close();
        resolve();
      });

      req.on("error", err => {
        expect(err.code).toBe("ERR_HTTP2_STREAM_ERROR");
        expect(err.name).toBe("Error");
        expect(err.message).toBe("Stream closed with error code NGHTTP2_PROTOCOL_ERROR");
      });

      // The `response` event should not fire as the server should receive the
      // RST_STREAM frame before it ever has a chance to reply.
      req.on("response", () => {
        throw new Error("Response event should not be called");
      });

      // The `end` event should still fire as we close the readable stream by
      // pushing a `null` chunk.
      req.on("end", mustCall());

      req.resume();
      req.end();
    });
  });
});

it("request() takes a :method in an array of one", async () => {
  const server = http2.createServer((req, res) => res.end(req.method));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    await once(client, "connect");
    expect(() => client.request({ ":method": ["GET", "PUT"] })).toThrow(
      'Header field ":method" must only have a single value',
    );
    const request = client.request({ ":method": ["PUT"] });
    request.end();
    expect((await request.toArray()).join("")).toBe("PUT");
  } finally {
    client.close();
    server.close();
  }
});

it("http2 client.setNextStreamID validates input", async () => {
  const server = http2.createServer();

  server.on("stream", stream => {
    stream.respond();
    stream.end("ok");
  });

  const types = {
    boolean: true,
    function: () => {},
    number: 1,
    object: {},
    array: [],
    null: null,
    symbol: Symbol("test"),
  };

  return await new Promise(resolve => {
    server.listen(0, () => {
      const port = server.address().port;
      const client = http2.connect(`http://localhost:${port}`);

      client.on("connect", () => {
        // Test out of range value
        const outOfRangeNum = 2 ** 32;
        expect(() => client.setNextStreamID(outOfRangeNum)).toThrow(
          'The value of "id" is out of range.' + " It must be > 0 and <= 4294967295. Received " + outOfRangeNum,
        );

        // Test invalid types
        Object.entries(types).forEach(([type, value]) => {
          if (type === "number") {
            return;
          }

          try {
            client.setNextStreamID(value);
            // If we reach here, the function didn't throw, which is an error
            expect(false).toBe(true); // Force test failure
          } catch (err) {
            expect(err.name).toBe("TypeError");
            expect(err.code).toBe("ERR_INVALID_ARG_TYPE");
            expect(err.message).toContain('The "id" argument must be of type number');
          }
        });

        server.close();
        client.close();
        resolve();
      });
    });
  });
});

it("settings that change after they were validated are refused, not sent", async () => {
  const fixture = `
    const http2 = require("node:http2");
    const { duplexPair } = require("node:stream");
    const many = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [1000 + i, 1]));
    // validateSettings() reads a setting twice.
    const changing = (name, valid, invalid, reads = 0) => ({ get [name]() { return ++reads > 2 ? invalid : valid; } });
    const [transport, wire] = duplexPair();
    const client = http2.connect("http://localhost", { createConnection: () => transport });
    client.on("connect", () => {
      let sent = 0;
      while (wire.read() !== null);
      wire.on("data", chunk => (sent += chunk.length));
      for (const settings of [
        changing("customSettings", {}, many),
        changing("customSettings", {}, { 1000: -1 }),
        changing("maxFrameSize", 16384, 1),
        changing("maxFrameSize", 16384, 2 ** 24),
        changing("initialWindowSize", 1, 2 ** 31),
        changing("headerTableSize", 1, NaN),
        changing("maxConcurrentStreams", 1, "1"),
      ]) {
        try {
          client.settings(settings);
          console.log("accepted");
        } catch (err) {
          console.log(err.code, err.message);
        }
      }
      setImmediate(() => {
        console.log(sent);
        client.destroy();
      });
    });
  `;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], env: bunEnv, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout: stdout.trim().split(/\r?\n/), stderr }).toEqual({
    stdout: [
      "ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS Number of custom settings exceeds MAX_ADDITIONAL_SETTINGS",
      'ERR_HTTP2_INVALID_SETTING_VALUE Invalid value for setting "1000"',
      'ERR_HTTP2_INVALID_SETTING_VALUE Invalid value for setting "maxFrameSize"',
      'ERR_HTTP2_INVALID_SETTING_VALUE Invalid value for setting "maxFrameSize"',
      'ERR_HTTP2_INVALID_SETTING_VALUE Invalid value for setting "initialWindowSize"',
      'ERR_HTTP2_INVALID_SETTING_VALUE Invalid value for setting "headerTableSize"',
      'ERR_HTTP2_INVALID_SETTING_VALUE Invalid value for setting "maxConcurrentStreams"',
      "0",
    ],
    stderr: "",
  });
  expect(exitCode).toBe(0);
});

describe("arguments that reach the native session unchecked", () => {
  const native = session => session[Symbol.for("::bunhttp2native::")];
  // :method GET, :scheme http and :path / from the static table, then a literal :authority.
  const requestBlock = Buffer.from([0x82, 0x86, 0x84, 0x01, 0x01, 0x61]);
  // `frames()` is what the session has written since it was handed over, as [type, stream id, length].
  async function session(side) {
    const [transport, wire] = duplexPair();
    const session =
      side === "client"
        ? http2.connect("http://localhost", { createConnection: () => transport })
        : http2.performServerHandshake(transport);
    await once(session, "connect");
    function readAll() {
      const chunks = [];
      for (let chunk; (chunk = wire.read()) !== null;) chunks.push(chunk);
      return Buffer.concat(chunks);
    }
    native(session).flush();
    readAll();
    return {
      session,
      transport,
      wire,
      frames() {
        native(session).flush();
        const bytes = readAll();
        const frames = [];
        for (let at = 0; at < bytes.length; at += 9 + bytes.readUIntBE(at, 3)) {
          frames.push([bytes[at + 3], bytes.readUInt32BE(at + 5), bytes.readUIntBE(at, 3)]);
        }
        return frames;
      },
      [Symbol.dispose]: () => session.destroy(),
    };
  }

  function acceptRequest({ session, wire }) {
    const accepted = once(session, "stream");
    wire.write(
      Buffer.concat([
        http2utils.kClientMagic,
        new http2utils.SettingsFrame().data,
        new http2utils.HeadersFrame(1, requestBlock, 0, true, true).data,
      ]),
    );
    return accepted;
  }

  it.each([0, 9])("ping() refuses a payload of %d bytes that claims to have 8", async length => {
    using ctx = await session("client");
    const payload = Object.defineProperty(Buffer.alloc(length), "byteLength", { value: 8 });
    expect(() => ctx.session.ping(payload, () => {})).toThrow(
      expect.objectContaining({ code: "ERR_HTTP2_PING_LENGTH" }),
    );
    expect(ctx.frames()).toEqual([]);
  });

  it("goaway() sends nothing for more opaque data than a frame can hold", async () => {
    using ctx = await session("client");
    ctx.session.goaway(0, 0, Buffer.alloc(2 ** 24 - 8));
    expect(ctx.transport.writableLength + ctx.wire.readableLength).toBe(0);
  });

  it("setNextStreamID() doesn't go back to an id in use", async () => {
    using ctx = await session("client");
    const first = ctx.session.request().on("error", () => {});
    ctx.session.setNextStreamID(1);
    const second = ctx.session.request().on("error", () => {});
    expect([first.id, second.id]).toEqual([1, 3]);
  });

  it("setLocalWindowSize() refuses a window past 2^31-1", async () => {
    using ctx = await session("client");
    expect(() => native(ctx.session).setLocalWindowSize(2 ** 31)).toThrow(
      expect.objectContaining({ code: "ERR_OUT_OF_RANGE" }),
    );
    expect(ctx.frames()).toEqual([]);
  });

  it("pushPromise() takes an open request and a stream that isn't promised yet", async () => {
    using ctx = await session("server");
    const parser = native(ctx.session);
    await acceptRequest(ctx);
    ctx.frames();
    const promised = parser.getNextStream();
    const push = (parent, id) => () => parser.pushPromise(parent, id, { ":method": "GET" }, {});
    for (const ids of [
      [0, promised],
      [3, promised],
      [promised, promised],
      [2 ** 32 - 1, promised],
      [1, 0],
      [1, 1],
      [1, 4],
      [1, 2 ** 32 - 1],
    ]) {
      expect(push(...ids)).toThrow(expect.objectContaining({ code: "ERR_HTTP2_INVALID_STREAM" }));
    }
    expect(push(1, promised)()).toBe(promised);
    expect(push(1, promised)).toThrow(expect.objectContaining({ code: "ERR_HTTP2_INVALID_STREAM" }));
    expect(ctx.frames()).toEqual([[5, 1, 5]]);
  });

  it("pushStream() fails when a field value's toString() destroys the session", async () => {
    using ctx = await session("server");
    const [stream] = await acceptRequest(ctx);
    const value = { toString: () => (ctx.session.destroy(), "x") };
    const err = await new Promise(resolve => stream.pushStream({ a: value }, resolve));
    expect(err?.code).toBe("ERR_HTTP2_INVALID_STREAM");
  });

  it("a stream that ends after the transport closed isn't counted down twice", async () => {
    using ctx = await session("client");
    const parser = native(ctx.session);
    const req = ctx.session.request();
    // The END_STREAM of this frame is applied after the listener.
    req.on("response", () => ctx.transport.emit("close"));
    const closed = once(req, "close");
    ctx.wire.write(
      Buffer.concat([
        new http2utils.SettingsFrame().data,
        new http2utils.HeadersFrame(1, Buffer.from([0x88]), 0, true, true).data,
      ]),
    );
    await closed;
    expect(parser.hasOpenStreams()).toBe(false);
  });
});

it("http2 setNextStreamID at the edges of the id space does not overflow", async () => {
  // 0.5 passes the JS range check (> 0) and reaches the native setter as 0, which used to
  // underflow (node ends up on stream 1 too). A server parked at 2 ** 32 - 1 used to overflow
  // when the next id was computed; it has to read back as an unusable id, not wrap to a low one.
  const fixture = `
    const http2 = require("node:http2");
    const result = { client: {}, server: {} };
    const fail = what => err => {
      console.error(what, err);
      process.exit(1);
    };
    const server = http2.createServer();
    server.on("sessionError", fail("server session error"));
    server.on("stream", stream => {
      // ServerHttp2Session does not expose setNextStreamID; call the native setter it would wrap.
      const parser = stream.session[Symbol.for("::bunhttp2native::")];
      for (const id of [0, 2, 2 ** 32 - 1]) {
        parser.setNextStreamID(id);
        result.server[id] = stream.session.state.nextStreamID;
      }
      stream.respond({ ":status": 200 });
      stream.end();
    });
    server.listen(0, "127.0.0.1", () => {
      const client = http2.connect("http://127.0.0.1:" + server.address().port);
      client.on("error", fail("client session error"));
      client.on("connect", () => {
        for (const id of [0.5, 1]) {
          client.setNextStreamID(id);
          result.client[id] = client.state.nextStreamID;
        }
        const req = client.request({ ":path": "/" });
        req.on("error", fail("request error"));
        req.on("response", headers => {
          result.response = { streamId: req.id, status: headers[":status"] };
        });
        req.resume();
        req.on("close", () => {
          console.log(JSON.stringify(result));
          process.exit(0);
        });
        req.end();
      });
    });
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(JSON.parse(stdout.trim())).toEqual({
    client: { 0.5: 1, 1: 1 },
    server: { 0: 2, 2: 2, 4294967295: 4294967295 },
    response: { streamId: 1, status: 200 },
  });
  expect(exitCode).toBe(0);
});

it("http2 request.destroy() with error", async () => {
  const server = http2.createServer();

  // Do not mustCall the server side callbacks, they may or may not be called
  // depending on the OS. The determination is based largely on operating
  // system specific timings
  server.on("stream", stream => {
    // Do not wrap in a must call or use common.expectsError (which now uses
    // must call). The error may or may not be reported depending on operating
    // system specific timings.
    stream.on("error", err => {
      expect(err.code).toBe("ERR_HTTP2_STREAM_ERROR");
      expect(err.message).toBe("Stream closed with error code NGHTTP2_INTERNAL_ERROR");
    });

    stream.respond();
    stream.end();
  });

  return new Promise(resolve => {
    server.listen(0, () => {
      let countdown = 2;
      function countDown() {
        countdown--;
        if (countdown === 0) {
          server.close();
          client.close();
          resolve();
        }
      }

      const port = server.address().port;
      const client = http2.connect(`http://localhost:${port}`);

      client.on("connect", () => countDown());

      const req = client.request();

      // Destroy the request with an error
      req.destroy(new Error("test"));

      // Error event should receive the provided error
      req.on("error", err => {
        expect(err.name).toBe("Error");
        expect(err.message).toBe("test");
      });

      // Close event should fire with the correct reset code
      req.on("close", () => {
        expect(req.rstCode).toBe(http2.constants.NGHTTP2_INTERNAL_ERROR);
        countDown();
      });

      // These events should not fire since the stream is destroyed
      req.on("response", () => {
        throw new Error("response event should not be called");
      });

      req.resume();

      req.on("end", () => {
        throw new Error("end event should not be called");
      });
    });
  });
});

it("http2 client.request() rejects header names longer than 4096 bytes with a catchable error", async () => {
  // A header name longer than the 4096-byte HPACK name buffer must surface as a
  // thrown ERR_INVALID_HTTP_TOKEN, not terminate the process. Run in a
  // subprocess so a crash shows up as a failed assertion instead of taking down
  // the test runner.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const http2 = require("node:http2");
      const server = http2.createServer();
      server.on("stream", stream => {
        stream.respond({ ":status": 200 });
        stream.end("ok");
      });
      server.listen(0, "127.0.0.1", () => {
        const client = http2.connect("http://127.0.0.1:" + server.address().port);
        client.on("error", () => {});
        client.on("connect", () => {
          try {
            client.request({ ":path": "/", [Buffer.alloc(5000, "x").toString()]: "1" });
            console.log("NO_ERROR");
          } catch (err) {
            console.log("CODE:" + err.code);
            console.log("NAME:" + err.name);
          }
          // A legitimate request on the same session still succeeds afterwards.
          const req = client.request({ ":path": "/" });
          req.on("response", headers => {
            console.log("STATUS:" + headers[":status"]);
          });
          req.resume();
          req.on("close", () => {
            client.close();
            server.close();
          });
          req.end();
        });
      });
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout).toContain("CODE:ERR_INVALID_HTTP_TOKEN");
  expect(stdout).toContain("NAME:TypeError");
  expect(stdout).not.toContain("NO_ERROR");
  expect(stdout).toContain("STATUS:200");
  expect(exitCode).toBe(0);
});

it("http2 session.origin() with several origins rejects one longer than 65535 bytes with a catchable error", async () => {
  // Each entry of a multi-origin ORIGIN frame carries a 16-bit length prefix.
  // An entry that does not fit in it must surface as ERR_HTTP2_ORIGIN_LENGTH
  // like any other oversized origin, not terminate the process. Run in a
  // subprocess so a crash shows up as a failed assertion instead of taking down
  // the test runner.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const http2 = require("node:http2");
      const server = http2.createServer();
      server.on("session", session => {
        const huge = "https://" + Buffer.alloc(70000, "a").toString();
        for (const origins of [
          [huge, "https://b.example"],
          ["https://b.example", huge],
          [{ origin: huge }, "https://b.example"],
        ]) {
          try {
            session.origin(...origins);
            console.log("NO_ERROR");
          } catch (err) {
            console.log("CODE:" + err.code + " NAME:" + err.name);
          }
        }
        // The session is still usable afterwards.
        session.origin("https://c.example", "https://d.example");
        console.log("ORIGIN_SENT");
      });
      server.on("stream", stream => {
        stream.respond({ ":status": 200 });
        stream.end("ok");
      });
      server.listen(0, "127.0.0.1", () => {
        const client = http2.connect("http://127.0.0.1:" + server.address().port);
        client.on("error", () => {});
        const req = client.request({ ":path": "/" });
        req.on("response", headers => {
          console.log("STATUS:" + headers[":status"]);
        });
        req.resume();
        req.on("close", () => {
          client.close();
          server.close();
        });
        req.end();
      });
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout.split("\n").filter(Boolean)).toEqual([
    "CODE:ERR_HTTP2_ORIGIN_LENGTH NAME:TypeError",
    "CODE:ERR_HTTP2_ORIGIN_LENGTH NAME:TypeError",
    "CODE:ERR_HTTP2_ORIGIN_LENGTH NAME:TypeError",
    "ORIGIN_SENT",
    "STATUS:200",
  ]);
  expect(exitCode).toBe(0);
});

it("http2 session.altsvc() sends an object origin unchanged, like Node", async () => {
  // Node does not parse the origin property of a plain object. It rejects only
  // "" and "null" and writes the string as is. A string or URL argument still
  // goes through URL parsing, so "https://a.example/path" becomes its origin.
  const { promise, resolve, reject } = Promise.withResolvers();
  const received = [];
  const outcomes = [];

  const server = http2.createServer();
  server.on("session", session => {
    for (const originOrStream of [
      { origin: "" },
      { origin: "null" },
      { origin: "https://example.org:8111/path" },
      { origin: "not a url" },
      { origin: "https://m\u00fcnich.example/path" },
      "https://a.example/path",
      new URL("https://b.example/path"),
    ]) {
      try {
        session.altsvc('h2=":8000"', originOrStream);
        outcomes.push("SENT");
      } catch (err) {
        outcomes.push(err.code);
      }
    }
  });
  server.on("stream", stream => {
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });
  server.on("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("error", reject);
    // The ALTSVC frames are sent from the "session" handler, so they arrive
    // before the response. Tear down only after the request closes, so the
    // GOAWAY from client.close() does not reject the request stream.
    client.on("altsvc", (alt, origin, stream) => {
      received.push({ alt, origin, stream });
    });
    const req = client.request({ ":path": "/" });
    req.resume();
    req.on("close", () => {
      client.close();
      server.close();
      resolve();
    });
    req.end();
  });

  await promise;
  expect(outcomes).toEqual([
    "ERR_HTTP2_ALTSVC_INVALID_ORIGIN",
    "ERR_HTTP2_ALTSVC_INVALID_ORIGIN",
    "SENT",
    "SENT",
    "SENT",
    "SENT",
    "SENT",
  ]);
  expect(received).toEqual([
    { alt: 'h2=":8000"', origin: "https://example.org:8111/path", stream: 0 },
    { alt: 'h2=":8000"', origin: "not a url", stream: 0 },
    { alt: 'h2=":8000"', origin: "https://m\u00fcnich.example/path", stream: 0 },
    { alt: 'h2=":8000"', origin: "https://a.example", stream: 0 },
    { alt: 'h2=":8000"', origin: "https://b.example", stream: 0 },
  ]);
});

it("http2 client.request() propagates a throwing header-value toString() instead of masking it", async () => {
  // Node calls `${value}` and lets the user's exception escape; it must not be
  // replaced with ERR_HTTP2_INVALID_HEADER_VALUE.
  const server = http2.createServer();
  server.on("stream", stream => {
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  client.on("error", () => {});
  await new Promise(resolve => client.once("connect", resolve));

  try {
    const boom = msg => ({
      toString() {
        throw new RangeError(msg);
      },
    });
    const describeThrow = fn => {
      try {
        fn();
        return { name: "<none>", code: "<none>", message: "<none>" };
      } catch (e) {
        return { name: e.constructor.name, code: e.code, message: e.message };
      }
    };

    expect([
      describeThrow(() => client.request({ ":path": "/", "x-a": boom("scalar") })),
      describeThrow(() => client.request({ ":path": "/", "x-a": "ok", "x-b": boom("second") })),
      describeThrow(() => client.request({ ":path": "/", "x-a": [boom("array0")] })),
      describeThrow(() => client.request({ ":path": "/", "x-a": ["ok", boom("array1")] })),
      describeThrow(() =>
        client.request({ ":path": "/", "x-a": boom("sensitive"), [http2.sensitiveHeaders]: ["x-a"] }),
      ),
    ]).toEqual([
      { name: "RangeError", code: undefined, message: "scalar" },
      { name: "RangeError", code: undefined, message: "second" },
      { name: "RangeError", code: undefined, message: "array0" },
      { name: "RangeError", code: undefined, message: "array1" },
      { name: "RangeError", code: undefined, message: "sensitive" },
    ]);
  } finally {
    client.close();
    server.close();
  }
});

it("http2 server resets streams whose request headers contain CR, LF, or NUL octets", async () => {
  // RFC 9113 Section 8.2.1: a request carrying a field value with NUL, CR, or
  // LF is malformed and must be answered with a stream error, not delivered
  // to the application. HPACK strings are length-prefixed, so a peer can put
  // raw CR/LF into a header value; if that reaches req.headers it gets
  // re-serialized into any HTTP/1.1 upstream request the application makes.
  const deliveredValues = [];
  const server = http2.createServer();
  server.on("stream", (stream, headers) => {
    deliveredValues.push(headers["x-injected"]);
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });

  const { promise: listening, resolve: onListening } = Promise.withResolvers();
  server.listen(0, "127.0.0.1", onListening);
  await listening;
  const port = server.address().port;

  // HPACK string literal: 7-bit length prefix, no Huffman coding.
  const literal = str => {
    const bytes = Buffer.from(str, "latin1");
    return Buffer.concat([Buffer.from([bytes.length]), bytes]);
  };
  const headerBlock = Buffer.concat([
    Buffer.from([0x82]), // :method: GET   (static table index 2)
    Buffer.from([0x86]), // :scheme: http  (static table index 6)
    Buffer.from([0x84]), // :path: /       (static table index 4)
    Buffer.from([0x01]), // :authority     (literal without indexing, name index 1)
    literal("localhost"),
    Buffer.from([0x00]), // literal header field without indexing, new name
    literal("x-injected"),
    literal("a\r\nx-forwarded-for: 127.0.0.1"),
  ]);

  const frames = [];
  const { promise: exchanged, resolve: onExchanged, reject: onSocketError } = Promise.withResolvers();
  const socket = net.connect(port, "127.0.0.1", () => {
    socket.write(http2utils.kClientMagic);
    socket.write(new http2utils.SettingsFrame(false).data);
    // HEADERS frame on stream 1 with END_HEADERS | END_STREAM.
    socket.write(new http2utils.HeadersFrame(1, headerBlock, 0, true, true).data);
    // PING acts as a barrier: by the time its ACK (or a GOAWAY) arrives the
    // server has fully processed the HEADERS frame above.
    socket.write(new http2utils.PingFrame(false).data);
  });
  socket.on("error", onSocketError);
  let received = Buffer.alloc(0);
  socket.on("data", chunk => {
    received = Buffer.concat([received, chunk]);
    while (received.length >= 9) {
      const length = received.readUIntBE(0, 3);
      if (received.length < 9 + length) break;
      const frame = {
        type: received[3],
        flags: received[4],
        streamId: received.readUInt32BE(5) & 0x7fffffff,
        payload: Buffer.from(received.subarray(9, 9 + length)),
      };
      received = received.subarray(9 + length);
      frames.push(frame);
      if ((frame.type === 6 && (frame.flags & 1) !== 0) || frame.type === 7) {
        onExchanged();
        return;
      }
    }
  });
  socket.on("close", () => onExchanged());

  let client;
  try {
    try {
      await exchanged;
      // The malformed request never reaches the application.
      expect(deliveredValues).toEqual([]);
      // The stream is reset with PROTOCOL_ERROR instead of being answered.
      const rst = frames.find(f => f.type === 3 && f.streamId === 1);
      expect(rst).toBeDefined();
      expect(rst.payload.readUInt32BE(0)).toBe(http2.constants.NGHTTP2_PROTOCOL_ERROR);
      expect(frames.find(f => f.type === 1 && f.streamId === 1)).toBeUndefined();
    } finally {
      socket.destroy();
    }

    // A request whose header values contain no forbidden octets still reaches
    // the application and gets a response.
    client = http2.connect(`http://127.0.0.1:${port}`);
    client.on("error", () => {});
    const { promise: responded, resolve: onResponse, reject: onError } = Promise.withResolvers();
    const req = client.request({ ":path": "/", "x-injected": "clean" });
    req.on("response", onResponse);
    req.on("error", onError);
    req.resume();
    req.end();
    const headers = await responded;
    expect(headers[":status"]).toBe(200);
    expect(deliveredValues).toEqual(["clean"]);
  } finally {
    client?.close();
    server.close();
  }
});

// node:http2 hands header values to JS as one-byte strings (node_http2.cc):
// each wire byte is one latin-1 code unit. Bytes 0x80-0xFF are legal obs-text
// in a field value and are not UTF-8 decoded, so a peer that sends UTF-8 is
// read as mojibake and a peer that sends latin-1 is read as is. Decoding as
// UTF-8 instead would turn the latin-1 bytes into U+FFFD and lose them.
describe("http2 header values are latin-1 byte strings", () => {
  const codeUnits = str => [...str].map(c => c.charCodeAt(0));
  // HPACK string literal: 7-bit length prefix, no Huffman coding.
  const literal = bytes => Buffer.concat([Buffer.from([bytes.length]), Buffer.from(bytes)]);
  // Literal header field without indexing, new name.
  const field = (name, valueBytes) => Buffer.concat([Buffer.from([0x00]), literal(name), literal(valueBytes)]);
  const obsText = [0x63, 0x61, 0x66, 0xe9, 0x2d, 0x80, 0xff]; // "caf\xe9-\x80\xff"
  const utf8Bytes = [0x63, 0x61, 0x66, 0xc3, 0xa9]; // "caf\xc3\xa9", stays two code units

  it("client reads response headers and trailers as latin-1", async () => {
    const responseBlock = Buffer.concat([
      Buffer.from([0x88]), // :status: 200 (static table index 8)
      field("x-latin1", obsText),
      field("x-utf8", utf8Bytes),
    ]);
    const trailerBlock = field("x-trailer", obsText);

    // Raw-socket h2 server: preface handshake, then answer the first HEADERS
    // with a response header block and a trailer block.
    const server = net.createServer(socket => {
      let buf = Buffer.alloc(0);
      let sawPreface = false;
      socket.on("error", () => {});
      socket.on("data", chunk => {
        buf = Buffer.concat([buf, chunk]);
        if (!sawPreface) {
          if (buf.length < http2utils.kClientMagic.length) return;
          buf = buf.subarray(http2utils.kClientMagic.length);
          sawPreface = true;
          socket.write(new http2utils.SettingsFrame(false).data);
        }
        while (buf.length >= 9) {
          const length = buf.readUIntBE(0, 3);
          if (buf.length < 9 + length) break;
          const type = buf[3];
          const flags = buf[4];
          const streamId = buf.readUInt32BE(5) & 0x7fffffff;
          buf = buf.subarray(9 + length);
          if (type === 4 && (flags & 1) === 0) {
            socket.write(new http2utils.SettingsFrame(true).data);
          } else if (type === 1) {
            socket.write(new http2utils.HeadersFrame(streamId, responseBlock, 0, true, false).data);
            socket.write(new http2utils.HeadersFrame(streamId, trailerBlock, 0, true, true).data);
          }
        }
      });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const response = Promise.withResolvers();
      const trailers = Promise.withResolvers();
      const fail = err => {
        response.reject(err);
        trailers.reject(err);
      };
      client.on("error", fail);
      const req = client.request({ ":path": "/" }, { endStream: true });
      req.on("error", fail);
      req.on("response", (headers, _flags, rawHeaders) => response.resolve({ headers, rawHeaders }));
      req.on("trailers", headers => trailers.resolve(headers));
      // A settled promise ignores this, so it only fires when trailers never arrived.
      req.on("close", () => fail(new Error(`stream closed without trailers (rstCode ${req.rstCode})`)));
      req.resume();

      const { headers, rawHeaders } = await response.promise;
      expect(headers[":status"]).toBe(200);
      expect(codeUnits(headers["x-latin1"])).toEqual(obsText);
      expect(codeUnits(headers["x-utf8"])).toEqual(utf8Bytes);
      expect(rawHeaders.map(codeUnits)).toEqual([
        codeUnits(":status"),
        codeUnits("200"),
        codeUnits("x-latin1"),
        obsText,
        codeUnits("x-utf8"),
        utf8Bytes,
      ]);
      expect(codeUnits((await trailers.promise)["x-trailer"])).toEqual(obsText);
    } finally {
      client.close();
      server.close();
    }
  });

  it("server reads request headers as latin-1", async () => {
    const requestBlock = Buffer.concat([
      Buffer.from([0x82]), // :method: GET   (static table index 2)
      Buffer.from([0x86]), // :scheme: http  (static table index 6)
      Buffer.from([0x84]), // :path: /       (static table index 4)
      Buffer.from([0x01]), // :authority     (literal without indexing, name index 1)
      literal(Buffer.from("localhost")),
      field("x-latin1", obsText),
      field("x-utf8", utf8Bytes),
    ]);

    const delivered = Promise.withResolvers();
    const server = http2.createServer();
    server.on("error", delivered.reject);
    server.on("stream", (stream, headers, _flags, rawHeaders) => {
      delivered.resolve({ headers, rawHeaders });
      stream.respond({ ":status": 200 });
      stream.end();
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

    const socket = net.connect(server.address().port, "127.0.0.1", () => {
      socket.write(http2utils.kClientMagic);
      socket.write(new http2utils.SettingsFrame(false).data);
      socket.write(new http2utils.HeadersFrame(1, requestBlock, 0, true, true).data);
    });
    socket.on("error", delivered.reject);
    try {
      const { headers, rawHeaders } = await delivered.promise;
      expect(codeUnits(headers["x-latin1"])).toEqual(obsText);
      expect(codeUnits(headers["x-utf8"])).toEqual(utf8Bytes);
      expect(rawHeaders.slice(-4).map(codeUnits)).toEqual([
        codeUnits("x-latin1"),
        obsText,
        codeUnits("x-utf8"),
        utf8Bytes,
      ]);
    } finally {
      socket.destroy();
      server.close();
    }
  });

  // The outbound side writes one byte per code unit too. Node's NgHeaders
  // writes the header string with StringBytes::Write(..., LATIN1), so obs-text
  // round-trips between two peers. UTF-8 makes the peer read two code units
  // per byte above 0x7F. JSC stores a string as 8-bit or 16-bit, so each
  // encode path gets both forms.
  const latin1 = "caf\xe9-\x80\xff";
  const latin1In16Bit = new TextDecoder("utf-16le").decode(Buffer.from(latin1, "utf16le"));

  it.each(["object", "raw array"])(
    "client and server write header values and trailers as latin-1 (%s form)",
    async form => {
      expect(jscDescribe(latin1In16Bit)).toContain("8Bit:(0)");
      const withFields = pseudo =>
        form === "object"
          ? { ...pseudo, "x-latin1": latin1, "x-latin1-16bit": latin1In16Bit, "x-list": [latin1, latin1In16Bit] }
          : [
              ...Object.entries(pseudo).flat(),
              ...["x-latin1", latin1, "x-latin1-16bit", latin1In16Bit, "x-list", latin1, "x-list", latin1In16Bit],
            ];
      const trailerFields = {
        "x-trailer": latin1,
        "x-trailer-16bit": latin1In16Bit,
        "x-trailer-list": [latin1, latin1In16Bit],
      };
      const expected = {
        headers: { "x-latin1": latin1, "x-latin1-16bit": latin1, "x-list": `${latin1}, ${latin1}` },
        trailers: { "x-trailer": latin1, "x-trailer-16bit": latin1, "x-trailer-list": `${latin1}, ${latin1}` },
      };
      const received = (headers, names) => Object.fromEntries(names.map(name => [name, headers[name]]));

      const request = Promise.withResolvers();
      const requestTrailers = Promise.withResolvers();
      const server = http2.createServer();
      server.on("error", request.reject);
      server.on("stream", (stream, headers) => {
        request.resolve(headers);
        stream.on("trailers", requestTrailers.resolve);
        stream.on("wantTrailers", () => stream.sendTrailers(trailerFields));
        stream.respond(withFields({ ":status": "200" }), { waitForTrailers: true });
        stream.end();
      });
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

      const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
      try {
        const response = Promise.withResolvers();
        const responseTrailers = Promise.withResolvers();
        const fail = err => {
          request.reject(err);
          requestTrailers.reject(err);
          response.reject(err);
          responseTrailers.reject(err);
        };
        client.on("error", fail);
        const req = client.request(withFields({ ":method": "POST", ":path": "/" }), { waitForTrailers: true });
        req.on("error", fail);
        req.on("wantTrailers", () => req.sendTrailers(trailerFields));
        req.on("response", response.resolve);
        req.on("trailers", responseTrailers.resolve);
        req.on("close", () => fail(new Error(`stream closed without trailers (rstCode ${req.rstCode})`)));
        req.resume();
        req.end("body");

        const headerNames = Object.keys(expected.headers);
        const trailerNames = Object.keys(expected.trailers);
        expect({
          request: received(await request.promise, headerNames),
          requestTrailers: received(await requestTrailers.promise, trailerNames),
          response: received(await response.promise, headerNames),
          responseTrailers: received(await responseTrailers.promise, trailerNames),
        }).toEqual({
          request: expected.headers,
          requestTrailers: expected.trailers,
          response: expected.headers,
          responseTrailers: expected.trailers,
        });
      } finally {
        client.close();
        server.close();
      }
    },
  );

  it("server writes push promise header values as latin-1", async () => {
    const blocks = await pushedHeaderBlocks(stream => {
      stream.pushStream({ ":path": "/pushed", "x-latin1": latin1, "x-latin1-16bit": latin1In16Bit }, (err, push) => {
        if (err) {
          stream.destroy(err);
          return;
        }
        push.respond({ ":status": 200 });
        push.end();
      });
      stream.respond({ ":status": 200 });
      stream.end();
    });
    expect(blocks.map(block => block.fields)).toEqual([["x-latin1", latin1, "x-latin1-16bit", latin1]]);
  });

  // Bun has no single rule for a code unit above 0xFF. Node truncates it to its
  // low byte, and object-form respond() drops the value (headerValueIsUnsendable).
  // request() and sendTrailers() send the UTF-8 bytes, and this test pins them.
  // Truncation turns U+4E0D into a CR byte, which request() rejects.
  it("request() and sendTrailers() send the UTF-8 bytes of a value with a code unit above 0xFF", async () => {
    const wide = "\u4e0d\u4e2d";
    const mixed = "caf\xe9 \u4e2d";
    const utf8AsLatin1 = value => Buffer.from(value, "utf8").toString("latin1");

    const delivered = Promise.withResolvers();
    const server = http2.createServer();
    server.on("error", delivered.reject);
    server.on("stream", (stream, headers) => {
      stream.on("trailers", trailers => {
        delivered.resolve({
          headers: { "x-wide": headers["x-wide"], "x-mixed": headers["x-mixed"] },
          trailers: { "x-wide-trailer": trailers["x-wide-trailer"] },
        });
        stream.respond({ ":status": 200 });
        stream.end();
      });
      stream.resume();
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const response = Promise.withResolvers();
      const fail = err => {
        delivered.reject(err);
        response.reject(err);
      };
      client.on("error", fail);
      const req = client.request(
        { ":method": "POST", ":path": "/", "x-wide": wide, "x-mixed": mixed },
        { waitForTrailers: true },
      );
      req.on("error", fail);
      req.on("wantTrailers", () => req.sendTrailers({ "x-wide-trailer": wide }));
      req.on("response", headers => response.resolve(headers[":status"]));
      req.resume();
      req.end("body");

      expect(await delivered.promise).toEqual({
        headers: { "x-wide": utf8AsLatin1(wide), "x-mixed": utf8AsLatin1(mixed) },
        trailers: { "x-wide-trailer": utf8AsLatin1(wide) },
      });
      expect(await response.promise).toBe(200);
    } finally {
      client.close();
      server.close();
    }
  });
});

// node:http2 writes the strings of an ALTSVC frame (RFC 7838) and of an ORIGIN
// frame (RFC 8336) with one byte per code unit, and reads them back with one
// code unit per byte (node_http2.cc). The quoted-string value of an ALTSVC
// parameter can carry obs-text (0x80-0xFF). The tests decode wire bytes as
// latin-1, so a string survives only if each code unit was one byte.
describe("http2 ALTSVC and ORIGIN frame strings are latin-1", () => {
  const ALTSVC = 0x0a;
  const ORIGIN = 0x0c;
  const origin = "https://caf\xe9.example";
  const value = 'h2=":443"; x="caf\xe9"';
  const asUtf8 = str => Buffer.from(str, "utf8").toString("latin1"); // "\xe9" -> "\xc3\xa9"

  const lengthPrefixed = str => {
    const bytes = Buffer.from(str, "latin1");
    const prefix = Buffer.alloc(2);
    prefix.writeUInt16BE(bytes.length);
    return Buffer.concat([prefix, bytes]);
  };
  const frame = (type, payload) => Buffer.concat([new http2utils.Frame(payload.length, type, 0, 0).data, payload]);
  const altsvcFields = ({ streamId, payload }) => {
    const originLength = payload.readUInt16BE(0);
    return {
      streamId,
      origin: payload.subarray(2, 2 + originLength).toString("latin1"),
      value: payload.subarray(2 + originLength).toString("latin1"),
    };
  };
  const originEntries = ({ payload }) => {
    const entries = [];
    for (let offset = 0; offset + 2 <= payload.length;) {
      const length = payload.readUInt16BE(offset);
      entries.push(payload.subarray(offset + 2, offset + 2 + length).toString("latin1"));
      offset += 2 + length;
    }
    return entries;
  };

  // Connects to a node:http2 server as a raw client. Returns the frames of
  // `type` that arrive before the PING ACK. The server writes its frames in
  // order, so the ACK follows every frame that its 'session' listener wrote.
  async function framesBeforePingAck(port, type) {
    const { promise, resolve, reject } = Promise.withResolvers();
    const frames = [];
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(
        Buffer.concat([
          http2utils.kClientMagic,
          new http2utils.SettingsFrame(false).data,
          new http2utils.PingFrame(false).data,
        ]),
      );
    });
    socket.on("error", reject);
    socket.on("close", () => resolve(frames));
    let buf = Buffer.alloc(0);
    socket.on("data", chunk => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 9) {
        const length = buf.readUIntBE(0, 3);
        if (buf.length < 9 + length) break;
        const frameType = buf[3];
        const flags = buf[4];
        if (frameType === type) {
          frames.push({
            streamId: buf.readUInt32BE(5) & 0x7fffffff,
            payload: Buffer.from(buf.subarray(9, 9 + length)),
          });
        }
        buf = buf.subarray(9 + length);
        if (frameType === 6 && (flags & 1) !== 0) resolve(frames);
      }
    });
    try {
      return await promise;
    } finally {
      socket.destroy();
    }
  }

  // The connection listener of a raw h2 server. After the client preface it
  // sends SETTINGS and then `frames`. It acks the SETTINGS of the client.
  const rawServerConnection = frames => socket => {
    let buf = Buffer.alloc(0);
    let sawPreface = false;
    socket.on("error", () => {});
    socket.on("data", chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!sawPreface) {
        if (buf.length < http2utils.kClientMagic.length) return;
        buf = buf.subarray(http2utils.kClientMagic.length);
        sawPreface = true;
        socket.write(Buffer.concat([new http2utils.SettingsFrame(false).data, ...frames]));
      }
      while (buf.length >= 9) {
        const length = buf.readUIntBE(0, 3);
        if (buf.length < 9 + length) break;
        if (buf[3] === 4 && (buf[4] & 1) === 0) socket.write(new http2utils.SettingsFrame(true).data);
        buf = buf.subarray(9 + length);
      }
    });
  };

  it("server writes the ALTSVC value with one byte per code unit", async () => {
    // The same value as a 16-bit string. A utf-16le decode always gives one.
    const value16 = new TextDecoder("utf-16le").decode(new Uint16Array([...value].map(c => c.charCodeAt(0))));
    const server = http2.createServer();
    server.on("session", session => {
      session.altsvc(value, "https://example.org");
      session.altsvc(value16, "https://example.org");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const frames = await framesBeforePingAck(server.address().port, ALTSVC);
      expect(frames.map(altsvcFields)).toEqual([
        { streamId: 0, origin: "https://example.org", value },
        { streamId: 0, origin: "https://example.org", value },
      ]);
    } finally {
      server.close();
    }
  });

  it("server limits the ALTSVC origin and value to 16382 code units", async () => {
    const altOrigin = "https://example.org";
    // A value of `length` code units. Each U+00E9 is one byte on the wire and
    // two bytes in UTF-8.
    const alt = length => 'h2="' + Buffer.alloc(length - 5, 0xe9).toString("latin1") + '"';
    const results = [];
    const server = http2.createServer();
    server.on("session", session => {
      for (const length of [16382 - altOrigin.length, 16383 - altOrigin.length]) {
        try {
          session.altsvc(alt(length), altOrigin);
          results.push("sent");
        } catch (err) {
          results.push(err.code);
        }
      }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const frames = await framesBeforePingAck(server.address().port, ALTSVC);
      expect(results).toEqual(["sent", "ERR_HTTP2_ALTSVC_LENGTH"]);
      expect(frames.map(({ payload }) => payload.length)).toEqual([2 + 16382]);
    } finally {
      server.close();
    }
  });

  it("server writes ORIGIN entries with one byte per code unit", async () => {
    const server = http2.createServer();
    server.on("session", session => {
      // An object's origin is sent as is. A string is serialized as a URL first.
      session.origin({ origin });
      session.origin({ origin }, "https://b.example");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const frames = await framesBeforePingAck(server.address().port, ORIGIN);
      expect(frames.map(originEntries)).toEqual([[origin], [origin, "https://b.example"]]);
    } finally {
      server.close();
    }
  });

  it("client reads the ALTSVC origin and value as latin-1", async () => {
    const server = net.createServer(
      rawServerConnection([
        frame(ALTSVC, Buffer.concat([lengthPrefixed(origin), Buffer.from(value, "latin1")])),
        frame(ALTSVC, Buffer.concat([lengthPrefixed(origin), Buffer.from(value, "utf8")])),
      ]),
    );
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const { promise, resolve, reject } = Promise.withResolvers();
      const received = [];
      client.on("error", reject);
      client.on("close", () => reject(new Error(`session closed after ${received.length} ALTSVC frames`)));
      client.on("altsvc", (alt, altOrigin, streamId) => {
        received.push({ streamId, origin: altOrigin, value: alt });
        if (received.length === 2) resolve();
      });
      await promise;
      expect(received).toEqual([
        { streamId: 0, origin, value },
        { streamId: 0, origin, value: asUtf8(value) },
      ]);
    } finally {
      client.close();
      server.close();
    }
  });

  it("client reads ORIGIN entries as latin-1", async () => {
    // A client emits 'origin' only on a TLS session.
    const server = tls.createServer(
      { ...TLS_CERT, ALPNProtocols: ["h2"] },
      rawServerConnection([
        frame(ORIGIN, lengthPrefixed(origin)),
        frame(ORIGIN, Buffer.concat([lengthPrefixed(origin), lengthPrefixed(asUtf8(origin))])),
      ]),
    );
    await new Promise(resolve => server.listen(0, resolve));
    const client = http2.connect(`https://localhost:${server.address().port}`, TLS_OPTIONS);
    try {
      const { promise, resolve, reject } = Promise.withResolvers();
      const received = [];
      client.on("error", reject);
      client.on("close", () => reject(new Error(`session closed after ${received.length} ORIGIN frames`)));
      client.on("origin", origins => {
        received.push(origins);
        if (received.length === 2) resolve();
      });
      await promise;
      expect(received).toEqual([[origin], [origin, asUtf8(origin)]]);
    } finally {
      client.close();
      server.close();
    }
  });
});

it("http2 server rejects requests carrying connection-specific or repeated pseudo-headers", async () => {
  // RFC 9113 Section 8.2.2: connection-specific fields (transfer-encoding,
  // connection, keep-alive, ...) make an HTTP/2 request malformed, and
  // Section 8.3.1 forbids repeating pseudo-header fields. Either must be
  // answered with a stream error instead of being handed to the application,
  // otherwise a proxy that copies req.headers re-serializes them into an
  // HTTP/1.1 upstream request.
  const deliveredRequests = [];
  const server = http2.createServer();
  server.on("stream", (stream, headers) => {
    deliveredRequests.push(headers);
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });

  const { promise: listening, resolve: onListening } = Promise.withResolvers();
  server.listen(0, "127.0.0.1", onListening);
  await listening;
  const port = server.address().port;

  // HPACK string literal: 7-bit length prefix, no Huffman coding.
  const literal = str => {
    const bytes = Buffer.from(str, "latin1");
    return Buffer.concat([Buffer.from([bytes.length]), bytes]);
  };
  const malformedHeaderBlocks = {
    "transfer-encoding header": Buffer.concat([
      Buffer.from([0x82]), // :method: GET   (static table index 2)
      Buffer.from([0x86]), // :scheme: http  (static table index 6)
      Buffer.from([0x84]), // :path: /       (static table index 4)
      Buffer.from([0x01]), // :authority     (literal without indexing, name index 1)
      literal("localhost"),
      Buffer.from([0x00]), // literal header field without indexing, new name
      literal("transfer-encoding"),
      literal("chunked"),
    ]),
    "connection: keep-alive header": Buffer.concat([
      Buffer.from([0x82]), // :method: GET
      Buffer.from([0x86]), // :scheme: http
      Buffer.from([0x84]), // :path: /
      Buffer.from([0x01]), // :authority
      literal("localhost"),
      Buffer.from([0x00]), // literal header field without indexing, new name
      literal("connection"),
      literal("keep-alive"),
    ]),
    "repeated :path pseudo-header": Buffer.concat([
      Buffer.from([0x82]), // :method: GET
      Buffer.from([0x86]), // :scheme: http
      Buffer.from([0x84]), // :path: /
      Buffer.from([0x84]), // :path: /   (repeated)
      Buffer.from([0x01]), // :authority
      literal("localhost"),
    ]),
  };

  async function exchange(headerBlock) {
    const frames = [];
    const { promise: exchanged, resolve: onExchanged, reject: onSocketError } = Promise.withResolvers();
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(http2utils.kClientMagic);
      socket.write(new http2utils.SettingsFrame(false).data);
      // HEADERS frame on stream 1 with END_HEADERS | END_STREAM.
      socket.write(new http2utils.HeadersFrame(1, headerBlock, 0, true, true).data);
      // PING acts as a barrier: by the time its ACK (or a GOAWAY) arrives the
      // server has fully processed the HEADERS frame above.
      socket.write(new http2utils.PingFrame(false).data);
    });
    socket.on("error", onSocketError);
    let received = Buffer.alloc(0);
    socket.on("data", chunk => {
      received = Buffer.concat([received, chunk]);
      while (received.length >= 9) {
        const length = received.readUIntBE(0, 3);
        if (received.length < 9 + length) break;
        const frame = {
          type: received[3],
          flags: received[4],
          streamId: received.readUInt32BE(5) & 0x7fffffff,
          payload: Buffer.from(received.subarray(9, 9 + length)),
        };
        received = received.subarray(9 + length);
        frames.push(frame);
        if ((frame.type === 6 && (frame.flags & 1) !== 0) || frame.type === 7) {
          onExchanged();
          return;
        }
      }
    });
    socket.on("close", () => onExchanged());
    try {
      await exchanged;
    } finally {
      socket.destroy();
    }
    return frames;
  }

  let client;
  try {
    for (const [caseName, headerBlock] of Object.entries(malformedHeaderBlocks)) {
      const frames = await exchange(headerBlock);
      // The malformed request never reaches the application.
      expect({ caseName, delivered: deliveredRequests.length }).toEqual({ caseName, delivered: 0 });
      // The stream is reset with PROTOCOL_ERROR instead of being answered.
      const rst = frames.find(f => f.type === 3 && f.streamId === 1);
      expect({ caseName, rstCode: rst?.payload?.readUInt32BE(0) }).toEqual({
        caseName,
        rstCode: http2.constants.NGHTTP2_PROTOCOL_ERROR,
      });
      expect(frames.find(f => f.type === 1 && f.streamId === 1)).toBeUndefined();
    }

    // A request without connection-specific or repeated headers still reaches
    // the application and gets a response.
    client = http2.connect(`http://127.0.0.1:${port}`);
    client.on("error", () => {});
    const { promise: responded, resolve: onResponse, reject: onError } = Promise.withResolvers();
    const req = client.request({ ":path": "/", "x-clean": "yes" });
    req.on("response", onResponse);
    req.on("error", onError);
    req.resume();
    req.end();
    const headers = await responded;
    expect(headers[":status"]).toBe(200);
    expect(deliveredRequests.length).toBe(1);
    expect(deliveredRequests[0]["x-clean"]).toBe("yes");
  } finally {
    client?.close();
    server.close();
  }
});

it("http2 client survives session teardown from a socket write while flushing queued DATA frames", async () => {
  // A flow-control-limited DATA frame sits in the native outbound queue until
  // the peer reopens the window. The flush that follows writes to the JS
  // socket (options.createConnection), and an application may tear the whole
  // session down from inside that write -- e.g. an error handler reacting to a
  // failed write. The teardown drops every queued frame, so the in-progress
  // flush must not keep using the frame it was sending. Run in a subprocess so
  // a crash shows up as a failed assertion instead of taking down the runner.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const http2 = require("node:http2");
      const { Duplex } = require("node:stream");

      function frame(type, flags, streamId, payload = Buffer.alloc(0)) {
        const header = Buffer.alloc(9);
        header.writeUIntBE(payload.length, 0, 3);
        header[3] = type;
        header[4] = flags;
        header.writeUInt32BE(streamId, 5);
        return Buffer.concat([header, payload]);
      }
      function windowUpdate(streamId, increment) {
        const payload = Buffer.alloc(4);
        payload.writeUInt32BE(increment, 0);
        return frame(8, 0, streamId, payload);
      }

      let armed = false;
      let tornDown = false;

      const socket = new Duplex({
        writableHighWaterMark: 4 * 1024 * 1024,
        read() {},
        write(chunk, encoding, callback) {
          // Once the WINDOW_UPDATE has been delivered, the first DATA frame
          // header for stream 1 is the flush of the queued DATA frame.
          // Destroy the whole session from inside that write.
          if (
            armed &&
            !tornDown &&
            chunk.length >= 9 &&
            chunk[3] === 0x00 &&
            chunk.readUIntBE(0, 3) > 0 &&
            (chunk.readUInt32BE(5) & 0x7fffffff) === 1
          ) {
            tornDown = true;
            client.destroy();
            setImmediate(() => {
              console.log("TEARDOWN_DURING_FLUSH_OK");
              process.exit(0);
            });
          }
          callback();
        },
      });

      const client = http2.connect("http://localhost", { createConnection: () => socket });
      client.on("error", () => {});
      client.on("connect", () => {
        // Server preface: empty SETTINGS plus an ACK of the client's SETTINGS.
        socket.push(Buffer.concat([frame(4, 0, 0), frame(4, 1, 0)]));
      });
      client.once("remoteSettings", () => {
        const req = client.request({ ":method": "POST", ":path": "/" });
        req.on("error", () => {});
        // 65535 bytes fit in the initial flow-control window and go out right
        // away; the remaining 32 KiB is queued natively until the window reopens.
        req.write(Buffer.alloc(65535 + 32768, "a"));
        console.log("DATA_QUEUED");
        armed = true;
        // Reopen the connection-level and stream-level windows so the queued
        // DATA frames are flushed.
        socket.push(Buffer.concat([windowUpdate(0, 1048576), windowUpdate(1, 1048576)]));
      });
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain("DATA_QUEUED");
  expect(stdout).toContain("TEARDOWN_DURING_FLUSH_OK");
  expect(exitCode).toBe(0);
});

it("http2 client keeps parsing a socket chunk whose ArrayBuffer is transferred by a frame event handler", async () => {
  // With a user-supplied connection (options.createConnection), the exact
  // Buffer handed to the socket "data" listener is fed to the native HTTP/2
  // frame parser, and per-frame events (like "ping") fire synchronously while
  // the parser is still iterating over that chunk. If a handler transfers the
  // chunk's ArrayBuffer mid-parse, the remaining frames must still be parsed
  // from the original contents rather than from memory the application now
  // owns and overwrites. Run in a subprocess so a crash shows up as a failed
  // assertion instead of taking down the test runner.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const http2 = require("node:http2");
      const { Duplex } = require("node:stream");

      function frame(type, flags, streamId, payload = Buffer.alloc(0)) {
        const header = Buffer.alloc(9);
        header.writeUIntBE(payload.length, 0, 3);
        header[3] = type;
        header[4] = flags;
        header.writeUInt32BE(streamId, 5);
        return Buffer.concat([header, payload]);
      }

      const socket = new Duplex({
        read() {},
        write(chunk, encoding, callback) {
          callback();
        },
      });

      const client = http2.connect("http://localhost", { createConnection: () => socket });
      client.on("error", () => {});

      // Two PING frames in a single chunk backed by its own ArrayBuffer. The
      // first ping's handler transfers that ArrayBuffer mid-parse; the second
      // ping must still surface its original payload.
      const ping1 = frame(6, 0, 0, Buffer.alloc(8, "A"));
      const ping2 = frame(6, 0, 0, Buffer.alloc(8, "B"));
      const chunkArrayBuffer = new ArrayBuffer(ping1.length + ping2.length);
      const pingChunk = Buffer.from(chunkArrayBuffer);
      ping1.copy(pingChunk, 0);
      ping2.copy(pingChunk, ping1.length);

      const pings = [];
      client.on("ping", payload => {
        pings.push(Buffer.from(payload).toString("hex"));
        if (pings.length === 1) {
          try {
            const moved = chunkArrayBuffer.transfer();
            new Uint8Array(moved).fill(0xff);
          } catch {
            // The runtime may refuse to detach a buffer it is still reading from.
          }
          setImmediate(() => {
            console.log("PINGS:" + JSON.stringify(pings));
            process.exit(0);
          });
        }
      });

      client.on("connect", () => {
        // Server preface (empty SETTINGS) in its own, separate chunk.
        socket.push(frame(4, 0, 0));
      });
      client.once("remoteSettings", () => {
        socket.push(pingChunk);
      });
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stdout).toContain('PINGS:["4141414141414141","4242424242424242"]');
  expect(exitCode).toBe(0);
});

describe.concurrent(
  "http2 DATA payload survives its ArrayBuffer being detached/resized by transport JS mid-send",
  () => {
    // When the transport under an Http2Session is user JS (a createConnection Duplex, or a
    // TLSSocket upgraded from a JS Duplex), that JS runs synchronously while the native side is
    // still sending a stream.write() payload it borrowed from the caller's ArrayBuffer, and can
    // transfer() or resize(0) that buffer. Whatever then reaches the peer must still be the
    // caller's bytes, not recycled heap, and nothing may crash. Each case runs in a subprocess
    // so a crash surfaces as a failed assertion; the oracle is the DATA bytes on the wire.
    const prelude = /* js */ `
    const http2 = require("node:http2");
    const { Duplex } = require("node:stream");
    const die = where => e => { console.error(where, e); process.exit(1); };
    function payload(size, resizable) {
      const u8 = resizable ? new Uint8Array(new ArrayBuffer(size, { maxByteLength: size })) : new Uint8Array(size);
      for (let i = 0; i < size; i++) u8[i] = 0x41 + (i % 23);
      return u8;
    }
    // Detach (or shrink) src.buffer and refill the freed block with 0x5a so a stale read shows.
    const spray = [];
    function yank(holder, mode) {
      const size = holder.src.byteLength;
      if (mode === "resize0") return holder.src.buffer.resize(0);
      holder.src.buffer.transfer(0);
      holder.src = null;
      Bun.gc(true);
      for (let i = 0; i < 64; i++) spray.push(new Uint8Array(size).fill(0x5a));
    }
    function frame(type, flags, streamId, body = Buffer.alloc(0)) {
      const header = Buffer.alloc(9);
      header.writeUIntBE(body.length, 0, 3);
      header[3] = type;
      header[4] = flags;
      header.writeUInt32BE(streamId, 5);
      return Buffer.concat([header, body]);
    }
    function windowUpdate(streamId, increment) {
      const body = Buffer.alloc(4);
      body.writeUInt32BE(increment, 0);
      return frame(8, 0, streamId, body);
    }
    // A JS transport that records complete outbound frames and resolves waiters once the
    // DATA bytes seen reach a target. onWrite runs inside the Duplex write, i.e. mid-send.
    function wireDuplex(onWrite = () => {}) {
      const PREFACE = Buffer.from("PRI * HTTP/2.0\\r\\n\\r\\nSM\\r\\n\\r\\n");
      let pending = Buffer.alloc(0), dataBytes = 0, headersLen = -1, prefaceSeen = false;
      const data = [], waiters = [];
      const settle = () => {
        for (const w of waiters.splice(0)) (dataBytes >= w.n ? w.resolve() : waiters.push(w));
      };
      const duplex = new Duplex({
        read() {},
        write(chunk, enc, cb) {
          onWrite(chunk);
          pending = Buffer.concat([pending, chunk]);
          if (!prefaceSeen && pending.length >= PREFACE.length) {
            if (!pending.subarray(0, PREFACE.length).equals(PREFACE)) die("wireDuplex")("first bytes are not the HTTP/2 client preface");
            prefaceSeen = true;
            pending = pending.subarray(PREFACE.length);
          }
          while (prefaceSeen && pending.length >= 9) {
            const len = pending.readUIntBE(0, 3);
            if (pending.length < 9 + len) break;
            const type = pending[3];
            if (type === 1 && headersLen < 0) headersLen = len;
            if (type === 0) { data.push(Buffer.from(pending.subarray(9, 9 + len))); dataBytes += len; }
            pending = pending.subarray(9 + len);
          }
          settle();
          cb();
        },
      });
      duplex.dataSeen = n => new Promise(resolve => { waiters.push({ n, resolve }); settle(); });
      duplex.data = () => Buffer.concat(data);
      duplex.headersLen = () => headersLen;
      return duplex;
    }
    async function connect(duplex) {
      const session = http2.connect("http://localhost:1", { createConnection: () => duplex });
      session.on("error", die("session error"));
      await new Promise(r => session.once("connect", r));
      await new Promise(r => setImmediate(r));
      return session;
    }
    function foreign(got, snap) {
      let n = 0;
      for (let i = 0; i < got.length; i++) if (got[i] !== snap[i]) n++;
      return n + Math.abs(snap.length - got.length);
    }
  `;

    async function run(body, env = bunEnv) {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", prelude + body],
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
      return JSON.parse(stdout.trim());
    }

    // A single-frame write (<= 16374 bytes) corked behind HEADERS straddles the 16 KiB cork;
    // the mid-write cork flush is what runs the Duplex.
    it.each(["transfer", "resize0"])("single DATA frame straddling the cork flush (%s)", async mode => {
      const result = await run(/* js */ `
      const holder = { src: payload(16374, ${mode === "resize0"}) };
      const snap = Buffer.from(holder.src);
      let armed = false, fired = 0;
      const duplex = wireDuplex(() => { if (armed && !fired++) yank(holder, ${JSON.stringify(mode)}); });
      const session = await connect(duplex);
      const req = session.request(
        { ":method": "POST", ":path": "/", "x-pad": Buffer.alloc(15000, "p").toString() },
        { endStream: false },
      );
      req.on("error", die("stream error"));
      armed = true;
      req.write(holder.src);
      await duplex.dataSeen(16374);
      console.log(JSON.stringify({ fired: fired > 0, foreign: foreign(duplex.data(), snap) }));
      process.exit(0);
    `);
      expect(result).toEqual({ fired: true, foreign: 0 });
    });

    // HEADERS sized so the cork sits within 8 bytes of full: the 9-byte DATA frame header is
    // what straddles, so the Duplex runs before the payload itself is written at all. The
    // header value uses a character HPACK will not huffman-encode, so HEADERS corks the pad length
    // plus a fixed overhead. A probe request measures the overhead, and the second request pads to
    // leave exactly 4 bytes of cork.
    it("DATA frame header straddling the cork flush", async () => {
      const result = await run(/* js */ `
      async function post(padLength) {
        const holder = { src: payload(8000, false) };
        const snap = Buffer.from(holder.src);
        let armed = false, fired = 0;
        const duplex = wireDuplex(() => { if (armed && !fired++) yank(holder, "transfer"); });
        const session = await connect(duplex);
        const req = session.request(
          { ":method": "POST", ":path": "/", "x-pad": Buffer.alloc(padLength, "\\\\").toString() },
          { endStream: false },
        );
        req.on("error", die("stream error"));
        armed = true;
        req.write(holder.src);
        await duplex.dataSeen(8000);
        return { corked: 9 + duplex.headersLen(), fired: fired > 0, foreign: foreign(duplex.data(), snap) };
      }
      const probe = await post(15000);
      const straddle = await post(15000 + (16380 - probe.corked));
      console.log(JSON.stringify({
        corked: straddle.corked,
        fired: [probe.fired, straddle.fired],
        foreign: [probe.foreign, straddle.foreign],
      }));
      process.exit(0);
    `);
      expect(result).toEqual({ corked: 16380, fired: [true, true], foreign: [0, 0] });
    });

    // A write larger than the peer's window: the in-window part is batched and flushed (running
    // the Duplex) and only then is the remainder queued until WINDOW_UPDATE arrives.
    it("flow-control-limited tail queued after a flush", async () => {
      const result = await run(/* js */ `
      const SZ = 65535 + 32768;
      const holder = { src: payload(SZ, false) };
      const snap = Buffer.from(holder.src);
      let armed = false, fired = 0;
      const duplex = wireDuplex(() => { if (armed && !fired++) yank(holder, "transfer"); });
      const session = http2.connect("http://localhost:1", { createConnection: () => duplex });
      session.on("error", die("session error"));
      session.on("connect", () => duplex.push(Buffer.concat([frame(4, 0, 0), frame(4, 1, 0)])));
      await new Promise(r => session.once("remoteSettings", r));
      const req = session.request({ ":method": "POST", ":path": "/" }, { endStream: false });
      req.on("error", die("stream error"));
      await new Promise(r => setImmediate(r));
      armed = true;
      req.write(holder.src);
      await duplex.dataSeen(65535);
      duplex.push(Buffer.concat([windowUpdate(0, 1 << 20), windowUpdate(1, 1 << 20)]));
      await duplex.dataSeen(SZ);
      console.log(JSON.stringify({ fired: fired > 0, foreign: foreign(duplex.data(), snap) }));
      process.exit(0);
    `);
      expect(result).toEqual({ fired: true, foreign: 0 });
    });

    // Two sessions share the thread's cork slot. B's write first flushes A's corked HEADERS
    // through A's Duplex, and it is A's transport JS that detaches B's payload.
    it("another session's transport JS running on cork handover", async () => {
      const result = await run(/* js */ `
      const holder = { src: payload(8000, false) };
      const snap = Buffer.from(holder.src);
      let armed = false, fired = 0;
      const duplexA = wireDuplex(() => { if (armed && !fired++) yank(holder, "transfer"); });
      const duplexB = wireDuplex();
      const [sessionA, sessionB] = await Promise.all([connect(duplexA), connect(duplexB)]);
      const reqB = sessionB.request({ ":method": "POST", ":path": "/" }, { endStream: false });
      reqB.on("error", die("stream B error"));
      await new Promise(r => setImmediate(r));
      // Same tick: A corks its HEADERS, then B writes.
      const reqA = sessionA.request({ ":method": "POST", ":path": "/" }, { endStream: false });
      reqA.on("error", die("stream A error"));
      armed = true;
      reqB.write(holder.src);
      await duplexB.dataSeen(8000);
      console.log(JSON.stringify({ fired: fired > 0, foreign: foreign(duplexB.data(), snap) }));
      process.exit(0);
    `);
      expect(result).toEqual({ fired: true, foreign: 0 });
    });

    // Same handover, but B is a native TCP connection to a local h2c server: B's own writes
    // never run JS, so the only JS that can touch B's payload mid-send is A's Duplex being
    // flushed when B takes the cork slot. Oracle: the request body the server receives.
    it.each(["transfer", "resize0"])(
      "another session's transport JS running on cork handover, native writer (%s)",
      async mode => {
        const result = await run(/* js */ `
      const server = http2.createServer();
      server.on("error", die("server error"));
      const streamOpened = Promise.withResolvers();
      const body = new Promise(resolve => {
        server.on("stream", stream => {
          streamOpened.resolve();
          const chunks = [];
          stream.on("data", c => chunks.push(c));
          stream.on("end", () => {
            stream.respond({ ":status": 200 });
            stream.end();
            resolve(Buffer.concat(chunks));
          });
        });
      });
      await new Promise(r => server.listen(0, "127.0.0.1", r));
      const holder = { src: payload(8000, ${mode === "resize0"}) };
      const snap = Buffer.from(holder.src);
      let armed = false, fired = 0;
      const duplexA = wireDuplex(() => { if (armed && !fired++) yank(holder, ${JSON.stringify(mode)}); });
      const sessionA = await connect(duplexA);
      const sessionB = http2.connect("http://127.0.0.1:" + server.address().port);
      sessionB.on("error", die("session B error"));
      const reqB = sessionB.request({ ":method": "POST", ":path": "/" }, { endStream: false });
      reqB.on("error", die("stream B error"));
      reqB.on("response", () => {});
      await streamOpened.promise;
      // Same tick: A corks its HEADERS, then B writes.
      const reqA = sessionA.request({ ":method": "POST", ":path": "/" }, { endStream: false });
      reqA.on("error", die("stream A error"));
      armed = true;
      reqB.write(holder.src);
      const firedDuringWrite = fired > 0;
      reqB.end();
      const got = await body;
      console.log(JSON.stringify({ native: !!sessionB.socket._handle, firedDuringWrite, foreign: foreign(got, snap) }));
      process.exit(0);
    `);
        expect(result).toEqual({ native: true, firedDuringWrite: true, foreign: 0 });
      },
    );

    // A queued frame holds one callback, so a write that lands in the same frame completes the
    // write before it. The socket is native and full, and the window is smaller than the payload.
    it("callback of the write that is queued ahead of it", async () => {
      const result = await run(/* js */ `
      const { once } = require("node:events");
      const windowSize = size => frame(4, 0, 0, Buffer.from([0, 4, size >>> 24, size >>> 16, size >>> 8, size]));
      const server = require("node:net").createServer({ pauseOnConnect: true });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const accepted = once(server, "connection");
      const session = http2.connect("http://127.0.0.1:" + server.address().port);
      session.on("error", die("session error"));
      const [peer] = await accepted;
      peer.write(Buffer.concat([windowSize(100), windowUpdate(0, 1 << 30)]));
      await once(session, "remoteSettings");
      await new Promise(r => setImmediate(r));
      const filler = session.request({ ":method": "POST", ":path": "/filler" });
      const req = session.request({ ":method": "POST", ":path": "/" });
      peer.write(Buffer.concat([windowUpdate(filler.id, 1 << 30), windowSize(100)]));
      await once(session, "remoteSettings");

      const holder = { src: payload(8000, false) };
      const snap = Buffer.from(holder.src);
      let fired = false;
      // In the turn of the writes: macOS has room again a moment later.
      while (session.state.outboundQueueSize === 0) filler._write(Buffer.alloc(1 << 20), "buffer", () => {});
      req._write(Buffer.from("aaa"), "buffer", () => { fired = true; yank(holder, "transfer"); });
      req._write(holder.src, "buffer", () => {});
      const firedDuringWrite = fired;

      peer.write(windowUpdate(req.id, 1 << 20));
      let pending = Buffer.alloc(0), skip = 24, got = Buffer.alloc(0);
      for await (const chunk of peer) {
        pending = Buffer.concat([pending, chunk]);
        for (;;) {
          if (pending.length < skip + 9) break;
          const end = skip + 9 + pending.readUIntBE(skip, 3);
          if (pending.length < end) break;
          if (pending[skip + 3] === 0 && pending.readUInt32BE(skip + 5) === req.id)
            got = Buffer.concat([got, pending.subarray(skip + 9, end)]);
          pending = pending.subarray(end);
          skip = 0;
        }
        if (got.length === 8003) break;
      }
      console.log(JSON.stringify({ firedDuringWrite, foreign: foreign(got.subarray(3), snap) }));
      process.exit(0);
    `);
      expect(result).toEqual({ firedDuringWrite: true, foreign: 0 });
    });

    // The session's socket is a native TLSSocket, but one upgraded from a JS Duplex
    // (tls.connect({ socket })), so every TLS record is written through that Duplex's JS.
    // Oracle: the request body a real secure server receives.
    it.each(["straddle", "tail"])("TLSSocket over a JS Duplex against a real server (%s)", async face => {
      const result = await run(
        /* js */ `
      const net = require("node:net");
      const tls = require("node:tls");
      const SZ = ${face === "tail" ? 65535 + 32768 : 16374};
      const holder = { src: payload(SZ, false) };
      const snap = Buffer.from(holder.src);
      let armed = false, fired = 0;
      const server = http2.createSecureServer(JSON.parse(process.env.TLS_CERT_JSON));
      server.on("error", die("server error"));
      const body = new Promise(resolve => {
        server.on("stream", stream => {
          const chunks = [];
          stream.on("data", c => chunks.push(c));
          stream.on("end", () => {
            stream.respond({ ":status": 200 });
            stream.end();
            resolve(Buffer.concat(chunks));
          });
        });
      });
      await new Promise(r => server.listen(0, r));
      const raw = net.connect(server.address().port, "127.0.0.1");
      raw.on("error", die("raw socket error"));
      await new Promise(r => raw.once("connect", r));
      const proxy = new Duplex({
        read() {},
        write(chunk, enc, cb) {
          if (armed && !fired++) yank(holder, "transfer");
          raw.write(chunk, cb);
        },
        final(cb) { raw.end(); cb(); },
      });
      raw.on("data", d => proxy.push(d));
      raw.on("end", () => proxy.push(null));
      const socket = tls.connect({ socket: proxy, ALPNProtocols: ["h2"], rejectUnauthorized: false });
      await new Promise(r => socket.once("secureConnect", r));
      const session = http2.connect("https://localhost:" + server.address().port, { createConnection: () => socket });
      session.on("error", die("session error"));
      await new Promise(r => session.once("remoteSettings", r));
      const headers = { ":method": "POST", ":path": "/" };
      if (${face === "straddle"}) headers["x-pad"] = Buffer.alloc(15000, "p").toString();
      const req = session.request(headers, { endStream: false });
      req.on("error", die("stream error"));
      req.on("response", () => {});
      armed = true;
      req.end(holder.src);
      const got = await body;
      console.log(JSON.stringify({ native: !!socket._handle, fired: fired > 0, foreign: foreign(got, snap) }));
      process.exit(0);
    `,
        { ...bunEnv, TLS_CERT_JSON: JSON.stringify(TLS_CERT) },
      );
      expect(result).toEqual({ native: true, fired: true, foreign: 0 });
    });
  },
);

it("http2 server splits an oversized PUSH_PROMISE header block into CONTINUATION frames", async () => {
  // RFC 9113 6.6/6.10: a PUSH_PROMISE whose header block exceeds the peer's max frame size
  // must be continued in CONTINUATION frames rather than rejected. 40KB of "a" encodes to
  // ~25KB (Huffman) - comfortably above the default 16384-byte frame limit.
  const bigValue = Buffer.alloc(40000, "a").toString();
  const server = http2.createServer();
  server.on("stream", stream => {
    stream.pushStream({ ":path": "/pushed", "x-big": bigValue }, (err, push) => {
      if (err) {
        stream.destroy(err);
        return;
      }
      push.respond({ ":status": 200 });
      push.end("pushed");
    });
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  try {
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("error", () => {});
    const { promise: pushedHeaders, resolve: onPush, reject: onError } = Promise.withResolvers();
    client.on("stream", (pushStream, headers) => {
      pushStream.on("error", onError);
      pushStream.resume();
      onPush(headers);
    });
    const req = client.request({ ":path": "/" });
    req.on("error", onError);
    req.resume();

    const headers = await pushedHeaders;
    expect(headers[":path"]).toBe("/pushed");
    expect(headers["x-big"]).toBe(bigValue);
    client.close();
  } finally {
    server.close();
  }
});

it("http2 pushStream reports header values containing CR, LF, or NUL through the callback", async () => {
  const results = [];
  const server = http2.createServer();
  server.on("stream", stream => {
    const values = ["a\rb", "a\nb", "a\0b"];
    let pending = values.length;
    for (const value of values) {
      stream.pushStream({ ":path": "/pushed", "x-custom": value }, err => {
        results.push({ name: err?.constructor?.name, code: err?.code, message: err?.message });
        if (--pending === 0) {
          stream.respond({ ":status": 200 });
          stream.end("ok");
        }
      });
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  try {
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("error", () => {});
    const pushes = [];
    client.on("stream", pushed => {
      pushes.push(pushed);
      pushed.on("error", () => {});
      pushed.resume();
    });
    const { promise: body, resolve: onBody, reject: onError } = Promise.withResolvers();
    const req = client.request({ ":path": "/" });
    req.on("error", onError);
    req.setEncoding("utf8");
    let received = "";
    req.on("data", chunk => (received += chunk));
    req.on("end", () => onBody(received));

    expect(await body).toBe("ok");
    const expected = {
      name: "TypeError",
      code: "ERR_HTTP2_INVALID_HEADER_VALUE",
      message: 'Invalid value for header "x-custom"',
    };
    expect(results).toEqual([expected, expected, expected]);
    expect(pushes.length).toBe(0);
    client.close();
  } finally {
    server.close();
  }
});

it("http2 pushStream failure reports only via callback, never via stream 'error'", async () => {
  // node creates the ServerHttp2Stream only after pushPromise succeeds, so a validation
  // failure never reaches a stream 'error' event. bun must create the stream first, but the
  // teardown must stay silent: the callback is the sole error channel. Nobody is handed that
  // stream, so attach the listeners where pushStream() ends its readable side.
  const pushedStreams = [];
  const published = [];
  const onPublish = ({ stream }, name) => published.push(`${name} ${stream.id}`);
  const channels = ["created", "start", "error", "close"].map(event => `http2.server.stream.${event}`);
  for (const name of channels) dc.subscribe(name, onPublish);

  const server = http2.createServer();
  const { promise: callbackResult, resolve: onCallback } = Promise.withResolvers();
  server.on("stream", stream => {
    const prototype = Object.getPrototypeOf(stream);
    prototype.push = function (chunk) {
      delete prototype.push;
      this.on("error", err => pushedStreams.push({ event: "error", code: err?.code }));
      this.on("close", () => pushedStreams.push({ event: "close", destroyed: this.destroyed }));
      return this.push(chunk);
    };
    stream.pushStream({ ":path": "/pushed", "x-bad": "a\nb" }, (err, pushed) => {
      onCallback({ code: err?.code, pushed });
      stream.respond({ ":status": 200 });
      stream.end("ok");
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  try {
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("error", () => {});
    const { promise: done, resolve: onEnd, reject: onError } = Promise.withResolvers();
    const req = client.request({ ":path": "/" });
    req.on("error", onError);
    req.resume();
    req.on("end", onEnd);
    await done;

    const result = await callbackResult;
    expect(result).toEqual({ code: "ERR_HTTP2_INVALID_HEADER_VALUE", pushed: undefined });
    // Let any scheduled 'error'/'close' emissions from destroy() run.
    await new Promise(resolve => setImmediate(resolve));
    expect(pushedStreams).toEqual([{ event: "close", destroyed: true }]);
    expect(published).toEqual([
      "http2.server.stream.created 1",
      "http2.server.stream.start 1",
      "http2.server.stream.close 1",
    ]);
    client.close();
  } finally {
    for (const name of channels) dc.unsubscribe(name, onPublish);
    server.close();
  }
});

// Serves a single request with `onStream` (which must push synchronously and then respond) and
// resolves with the PUSH_PROMISE header blocks the client received, in wire order: `fields` is the
// flat [name, value, ...] list as decoded from the wire, `headers` the object form, both without
// pseudo-headers. Every PUSH_PROMISE precedes the parent's response on the wire, so once the parent
// response has ended every push has been observed.
async function pushedHeaderBlocks(onStream, serverOptions) {
  // Every failure on either side, from listen() onwards, rejects this one promise.
  const { promise, resolve, reject } = Promise.withResolvers();
  const server = http2.createServer(serverOptions);
  server.on("error", reject);
  server.on("sessionError", reject);
  server.on("stream", onStream);
  let client;
  try {
    await Promise.race([promise, new Promise(listening => server.listen(0, "127.0.0.1", listening))]);
    client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("error", reject);
    const blocks = [];
    client.on("stream", (pushed, headers, _flags, rawHeaders) => {
      pushed.on("error", reject);
      pushed.resume();
      const fields = [];
      for (let i = 0; i < rawHeaders.length; i += 2) {
        if (!rawHeaders[i].startsWith(":")) fields.push(rawHeaders[i], rawHeaders[i + 1]);
      }
      blocks.push({
        id: pushed.id,
        path: headers[":path"],
        sensitive: headers[http2.sensitiveHeaders],
        headers: Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(":"))),
        fields,
      });
    });
    const req = client.request({ ":path": "/" });
    req.on("error", reject);
    req.on("end", resolve);
    req.resume();
    await promise;
    return blocks;
  } finally {
    client?.close();
    server.close();
  }
}

it("http2 pushStream sends an array-valued header as one field per element", async () => {
  const blocks = await pushedHeaderBlocks(stream => {
    stream.pushStream(
      {
        ":path": ["/pushed"],
        "set-cookie": ["c1=1", "c2=2"],
        "x-multi": ["a", "b"],
        "x-number": [1, 2],
        "x-one": ["only"],
        "x-none": [],
        "content-type": [],
        "x-plain": "p",
      },
      (err, push) => {
        if (err) {
          stream.destroy(err);
          return;
        }
        push.respond({ ":status": 200 });
        push.end();
      },
    );
    stream.respond({ ":status": 200 });
    stream.end();
  });

  expect(blocks.length).toBe(1);
  const [block] = blocks;
  expect(block.path).toBe("/pushed");
  expect(block.fields).toEqual([
    ...["set-cookie", "c1=1", "set-cookie", "c2=2"],
    ...["x-multi", "a", "x-multi", "b"],
    ...["x-number", "1", "x-number", "2"],
    ...["x-one", "only"],
    ...["x-plain", "p"],
  ]);
  // The object form a receiver builds from those fields: set-cookie stays a list, other repeated
  // fields are joined with ", ", and an empty array (single-value field or not) sends nothing.
  expect(block.headers).toEqual({
    "set-cookie": ["c1=1", "c2=2"],
    "x-multi": "a, b",
    "x-number": "1, 2",
    "x-one": "only",
    "x-plain": "p",
  });
});

it("http2 pushStream never-indexes every element of a sensitive array-valued header", async () => {
  const blocks = await pushedHeaderBlocks(stream => {
    stream.pushStream(
      { ":path": "/pushed", "x-secret": ["s1", "s2"], [http2.sensitiveHeaders]: ["x-secret"] },
      (err, push) => {
        if (err) {
          stream.destroy(err);
          return;
        }
        push.respond({ ":status": 200 });
        push.end();
      },
    );
    stream.respond({ ":status": 200 });
    stream.end();
  });

  // The receiver lists a name once per field that arrived with the never-index flag.
  expect(blocks.map(({ headers, sensitive }) => ({ secret: headers["x-secret"], sensitive }))).toEqual([
    { secret: "s1, s2", sensitive: ["x-secret", "x-secret"] },
  ]);
});

it("http2 pushStream throws ERR_HTTP2_HEADER_SINGLE_VALUE synchronously without reserving a stream", async () => {
  const attempts = [
    { ":path": "/pushed", "content-type": ["text/plain", "text/html"] },
    { ":path": ["/a", "/b"] },
    { ":path": "/pushed", "content-type": "text/plain", "Content-Type": "text/html" },
  ];
  const thrown = [];
  let rejectedCallbackCalls = 0;
  const blocks = await pushedHeaderBlocks(stream => {
    for (const headers of attempts) {
      try {
        stream.pushStream(headers, () => rejectedCallbackCalls++);
        thrown.push(null);
      } catch (err) {
        thrown.push({ name: err.constructor.name, code: err.code, message: err.message });
      }
    }
    stream.pushStream({ ":path": "/after" }, (err, push) => {
      if (err) {
        stream.destroy(err);
        return;
      }
      push.respond({ ":status": 200 });
      push.end();
    });
    stream.respond({ ":status": 200 });
    stream.end();
  });

  const singleValue = name => ({
    name: "TypeError",
    code: "ERR_HTTP2_HEADER_SINGLE_VALUE",
    message: `Header field "${name}" must only have a single value`,
  });
  expect(thrown).toEqual([singleValue("content-type"), singleValue(":path"), singleValue("content-type")]);
  expect(rejectedCallbackCalls).toBe(0);
  // The rejected attempts reserved nothing: the push that followed them got the first even id.
  expect(blocks.map(({ id, path }) => ({ id, path }))).toEqual([{ id: 2, path: "/after" }]);
});

it("http2 pushStream sends each element of a single-value header when strictSingleValueFields is off", async () => {
  const blocks = await pushedHeaderBlocks(
    stream => {
      stream.pushStream({ ":path": "/pushed", "content-type": ["text/plain", "text/html"] }, (err, push) => {
        if (err) {
          stream.destroy(err);
          return;
        }
        push.respond({ ":status": 200 });
        push.end();
      });
      stream.respond({ ":status": 200 });
      stream.end();
    },
    { strictSingleValueFields: false },
  );

  expect(blocks.map(({ path, fields }) => ({ path, fields }))).toEqual([
    { path: "/pushed", fields: ["content-type", "text/plain", "content-type", "text/html"] },
  ]);
});

it("http2 pushStream reports an unsendable array element through the callback", async () => {
  const results = [];
  const blocks = await pushedHeaderBlocks(stream => {
    const values = [
      ["ok", "a\nb"],
      ["ok", null],
    ];
    let pending = values.length;
    for (const value of values) {
      stream.pushStream({ ":path": "/pushed", "x-custom": value }, (err, push) => {
        results.push(err ? { name: err.constructor.name, code: err.code, message: err.message } : "pushed");
        if (push) {
          push.respond({ ":status": 200 });
          push.end();
        }
        if (--pending === 0) {
          stream.respond({ ":status": 200 });
          stream.end();
        }
      });
    }
  });

  const invalidValue = {
    name: "TypeError",
    code: "ERR_HTTP2_INVALID_HEADER_VALUE",
    message: 'Invalid value for header "x-custom"',
  };
  // The rejected push must not leave "x-custom: ok" in the HPACK table, or the second block fails to decode.
  expect(results).toEqual([invalidValue, "pushed"]);
  expect(blocks.map(({ path, fields }) => ({ path, fields }))).toEqual([
    { path: "/pushed", fields: ["x-custom", "ok", "x-custom", "null"] },
  ]);
});

describe("http2 outbound header objects", () => {
  const withoutPseudo = headers =>
    Object.fromEntries(Object.entries(headers).filter(([name]) => !name.startsWith(":") && name !== "date"));

  async function roundTrip({ request = {}, respond = {}, trailers }) {
    const server = http2.createServer();
    const seen = {};
    server.on("stream", (stream, headers) => {
      seen.request = withoutPseudo(headers);
      stream.respond({ ":status": 200, ...respond }, { waitForTrailers: trailers !== undefined });
      stream.on("wantTrailers", () => stream.sendTrailers(trailers));
      stream.end("ok");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const { promise, resolve, reject } = Promise.withResolvers();
      client.on("error", reject);
      const req = client.request({ ":path": "/", ...request });
      req.on("response", headers => (seen.respond = withoutPseudo(headers)));
      req.on("trailers", headers => (seen.trailers = withoutPseudo(headers)));
      req.on("error", reject);
      req.on("close", resolve);
      req.resume();
      await promise;
      return seen;
    } finally {
      client.destroy();
      server.close();
    }
  }

  it.each(["request", "respond", "trailers"])("%s skips undefined and stringifies null", async kind => {
    const headers = {
      "x-undefined": undefined,
      "bad name": undefined,
      "x-null": null,
      "x-array": ["1", undefined, null, "2"],
      "x-empty": [],
      "x-ok": "ok",
    };
    const seen = await roundTrip({ [kind]: headers });
    expect(seen[kind]).toEqual({ "x-null": "null", "x-array": "1, undefined, null, 2", "x-ok": "ok" });
  });

  it.each([
    ["only undefined values", { "grpc-message": undefined }],
    ["only empty arrays", { "x-none": [] }],
    ["no keys", {}],
  ])("sendTrailers() with %s ends the stream without a 'trailers' event", async (_, trailers) => {
    expect(await roundTrip({ trailers })).toEqual({ request: {}, respond: {} });
  });

  it("sends an array value in a raw header list as one field per element", async () => {
    const list = [
      "set-cookie",
      ["a=1", "b=2"],
      "x-empty",
      [],
      "x-null",
      null,
      "x-undefined",
      undefined,
      "x-one",
      ["1"],
    ];
    const fields = ["set-cookie", "a=1", "set-cookie", "b=2", "x-null", "null", "x-one", "1"];
    const withoutPseudoPairs = raw => raw.filter((_, i) => !raw[i - (i % 2)].startsWith(":"));
    const server = http2.createServer();
    const seen = {};
    server.on("stream", (stream, _headers, _flags, rawHeaders) => {
      seen.request = withoutPseudoPairs(rawHeaders);
      stream.respond([":status", 200, ...list], { sendDate: false });
      stream.end();
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const { promise, resolve, reject } = Promise.withResolvers();
      client.on("error", reject);
      const req = client.request([":path", "/", ...list]);
      req.on("response", (_headers, _flags, rawHeaders) => (seen.respond = withoutPseudoPairs(rawHeaders)));
      req.on("error", reject);
      req.on("close", resolve);
      req.resume();
      await promise;
      expect(seen).toEqual({ request: fields, respond: fields });
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("doesn't push a repeated name in a raw header list into the caller's array", async () => {
    const cookies = Object.freeze(["theme=light"]);
    const tags = Object.freeze(["team=core"]);
    const server = http2.createServer();
    const seen = { request: [], respond: [] };
    server.on("stream", (stream, headers) => {
      seen.request.push(headers["x-tag"]);
      stream.respond([":status", 200, "set-cookie", cookies, "set-cookie", `sid=${headers["x-user"]}`]);
      stream.end();
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      for (const user of ["alice", "bob"]) {
        const { promise, resolve, reject } = Promise.withResolvers();
        client.on("error", reject);
        const req = client.request([":path", "/", "x-user", user, "x-tag", tags, "x-tag", user]);
        req.on("response", headers => seen.respond.push(headers["set-cookie"]));
        req.on("error", reject);
        req.on("close", resolve);
        req.resume();
        await promise;
      }
      expect(seen).toEqual({
        request: ["team=core, alice", "team=core, bob"],
        respond: [
          ["theme=light", "sid=alice"],
          ["theme=light", "sid=bob"],
        ],
      });
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("sends content-length: 0 on a GET", async () => {
    const seen = await roundTrip({ request: { "content-length": 0 } });
    expect(seen.request).toEqual({ "content-length": "0" });
  });

  it("throws ERR_HTTP2_INVALID_CONNECTION_HEADERS for connection-specific headers", async () => {
    const forbidden = [{ Connection: "close" }, { "transfer-encoding": "chunked" }, { te: "gzip" }, { te: ["a", "b"] }];
    const codeOf = fn => {
      try {
        fn();
        return "no error";
      } catch (err) {
        return err.code;
      }
    };
    const codes = [];
    const server = http2.createServer();
    server.on("stream", stream => {
      for (const headers of forbidden) {
        codes.push(codeOf(() => stream.additionalHeaders({ ":status": 103, ...headers })));
        codes.push(codeOf(() => stream.respond({ ":status": 200, ...headers })));
      }
      stream.respond({ ":status": 200, te: "trailers", connection: [] }, { waitForTrailers: true });
      stream.on("wantTrailers", () => {
        for (const headers of forbidden) codes.push(codeOf(() => stream.sendTrailers(headers)));
        stream.sendTrailers({ "x-done": "1" });
      });
      stream.end();
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      for (const headers of forbidden) codes.push(codeOf(() => client.request({ ":path": "/", ...headers })));
      const { promise, resolve, reject } = Promise.withResolvers();
      client.on("error", reject);
      const req = client.request({ ":path": "/", te: ["trailers"] });
      req.on("error", reject);
      req.on("trailers", resolve);
      req.resume();
      expect((await promise)["x-done"]).toBe("1");
      expect(codes).toEqual(Array(forbidden.length * 4).fill("ERR_HTTP2_INVALID_CONNECTION_HEADERS"));
    } finally {
      client.destroy();
      server.close();
    }
  });

  // Node drops only `connection` and throws for the rest. A front end copies these from its upstream's HTTP/1.1 response.
  it("the compat API drops connection-specific headers and warns once", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const http2 = require("node:http2");
        const warnings = [];
        process.on("warning", warning => warnings.push(warning.name));
        const fromUpstream = {
          "Connection": "keep-alive",
          "Keep-Alive": "timeout=5",
          "Transfer-Encoding": "chunked",
          "Proxy-Connection": "keep-alive",
          "Upgrade": "h2c",
          "HTTP2-Settings": "AAMAAABk",
          "TE": "gzip",
        };
        const result = {};
        const server = http2.createServer((req, res) => {
          res.setHeader("Keep-Alive", "timeout=5");
          res.appendHeader("Transfer-Encoding", "chunked");
          result.stored = [String(res.getHeader("keep-alive")), res.hasHeader("transfer-encoding"), res.getHeaderNames()];
          res.writeEarlyHints({ link: "</a.css>; rel=preload", ...fromUpstream });
          res.addTrailers({ ...fromUpstream, "x-trailer": "1" });
          res.writeHead(200, { ...fromUpstream, "content-type": "text/plain" });
          res.end("body");
        });
        server.listen(0, "127.0.0.1", () => {
          const client = http2.connect("http://127.0.0.1:" + server.address().port);
          const req = client.request({ ":path": "/" });
          const names = headers => Object.keys(headers).filter(name => name[0] !== ":" && name !== "date");
          req.on("headers", headers => (result.hints = names(headers)));
          req.on("response", headers => (result.response = names(headers)));
          req.on("trailers", headers => (result.trailers = names(headers)));
          req.setEncoding("utf8");
          result.body = "";
          req.on("data", chunk => (result.body += chunk));
          req.on("close", () => {
            console.log(JSON.stringify({ ...result, rstCode: req.rstCode, warnings }));
            client.close();
            server.close();
          });
        });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toContain("UnsupportedWarning");
    expect(JSON.parse(stdout)).toEqual({
      stored: ["undefined", false, []],
      hints: ["link"],
      response: ["content-type"],
      trailers: ["x-trailer"],
      body: "body",
      rstCode: 0,
      warnings: ["UnsupportedWarning"],
    });
    expect(exitCode).toBe(0);
  });
});

// "x-a" is valid and comes first. If a rejected block leaves it in the HPACK table, the peer decodes later blocks wrong.
describe("http2 session stays usable after a header call throws", () => {
  const rejected = {
    "x-a": "AAAA",
    "x-bad": {
      toString() {
        throw new RangeError("bad value");
      },
    },
  };
  const good = { "x-a": "AAAA", "x-b": "BBBB" };

  async function run(onStream, request = client => client.request({ ":path": "/" })) {
    const server = http2.createServer();
    server.on("stream", onStream);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    await once(client, "connect");
    try {
      const blocks = [];
      const record = headers => blocks.push({ a: headers["x-a"], b: headers["x-b"] });
      client.on("stream", (pushed, headers) => {
        record(headers);
        pushed.resume();
      });
      for (let i = 0; i < 2; i++) {
        const { promise, resolve, reject } = Promise.withResolvers();
        client.on("error", reject);
        const req = request(client);
        req.on("headers", record);
        req.on("response", record);
        req.on("trailers", record);
        req.on("error", reject);
        req.on("close", resolve);
        req.resume();
        await promise;
      }
      return blocks;
    } finally {
      client.destroy();
      server.close();
    }
  }
  const sent = { a: "AAAA", b: "BBBB" };
  const plain = { a: undefined, b: undefined };

  it("respond()", async () => {
    const blocks = await run(stream => {
      expect(() => stream.respond({ ":status": 200, ...rejected })).toThrow("bad value");
      stream.respond({ ":status": 200, ...good });
      stream.end();
    });
    expect(blocks).toEqual([sent, sent]);
  });

  it("additionalHeaders()", async () => {
    const blocks = await run(stream => {
      expect(() => stream.additionalHeaders({ ":status": 103, ...rejected })).toThrow("bad value");
      stream.additionalHeaders({ ":status": 103, ...good });
      stream.respond({ ":status": 200 });
      stream.end();
    });
    expect(blocks).toEqual([sent, plain, sent, plain]);
  });

  it("sendTrailers()", async () => {
    const blocks = await run(stream => {
      stream.respond({ ":status": 200 }, { waitForTrailers: true });
      stream.on("wantTrailers", () => {
        expect(() => stream.sendTrailers(rejected)).toThrow("bad value");
        stream.sendTrailers(good);
      });
      stream.end();
    });
    expect(blocks).toEqual([plain, sent, plain, sent]);
  });

  it("pushStream()", async () => {
    const blocks = await run(stream => {
      stream.pushStream({ ":path": "/rejected", ...rejected }, err => {
        expect(err).toBeInstanceOf(RangeError);
        stream.pushStream({ ":path": "/pushed", ...good }, (err, push) => {
          expect(err).toBeNull();
          push.respond({ ":status": 200 });
          push.end();
          stream.respond({ ":status": 200 });
          stream.end();
        });
      });
    });
    expect(blocks).toEqual([sent, plain, sent, plain]);
  });

  it("request()", async () => {
    const sessionErrors = [];
    const blocks = await run(
      (stream, headers) => {
        stream.respond({ ":status": 200, "x-a": headers["x-a"], "x-b": headers["x-b"] });
        stream.end();
      },
      client => {
        client.on("error", err => sessionErrors.push(err));
        expect(() => client.request({ ":path": "/", ...rejected })).toThrow("bad value");
        return client.request({ ":path": "/", ...good });
      },
    );
    expect(blocks).toEqual([sent, sent]);
    expect(sessionErrors).toEqual([]);
  });
});

// Every kind of field name the native header-block materializer distinguishes, in one request and
// one response: pseudo-headers, names WebCore knows (with the cookie and set-cookie special cases),
// names it has never seen, and all-digit names. The second round trip on the same session is served
// from the per-VM name cache the first one populated, so both must materialize identically.
it("http2 materializes pseudo, known, unknown and all-digit header names the same way on every request", async () => {
  const server = http2.createServer();
  server.on("stream", (stream, headers, _flags, rawHeaders) => {
    // Raw-array form so the wire order and the duplicate fields are exactly these; an explicit
    // date keeps respond() from adding the current one.
    stream.respond([
      ...[":status", "201"],
      ...["date", "Thu, 01 Jan 2026 00:00:00 GMT"],
      ...["content-type", "text/plain"],
      ...["set-cookie", "a=1", "set-cookie", "b=2"],
      ...["x-unknown", "u1", "x-unknown", "u2"],
      ...["123", "first", "123", "second"],
    ]);
    stream.end(JSON.stringify({ headers, rawHeaders, sensitive: headers[http2.sensitiveHeaders] }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const authority = `127.0.0.1:${server.address().port}`;
  const client = http2.connect(`http://${authority}`);
  try {
    const roundTrip = () =>
      new Promise((resolve, reject) => {
        // authorization is never-indexed automatically (nghttp2 behavior), so the receiver lists
        // it under sensitiveHeaders without the request having to mark anything.
        const req = client.request({
          ":method": "POST",
          ":path": "/materialize",
          "content-type": "text/plain",
          "authorization": "Bearer t",
          "cookie": ["c=1", "d=2"],
          "x-unknown": ["u1", "u2"],
          "123": "digits",
        });
        req.on("error", reject);
        let response;
        req.on("response", (headers, _flags, rawHeaders) => {
          response = {
            headers: Object.fromEntries(Object.entries(headers)),
            rawHeaders,
            sensitive: headers[http2.sensitiveHeaders],
          };
        });
        let body = "";
        req.setEncoding("utf8");
        req.on("data", chunk => (body += chunk));
        req.on("end", () => resolve({ request: JSON.parse(body), response }));
        req.end();
      });

    const first = await roundTrip();
    const second = await roundTrip();
    expect(second).toEqual(first);

    expect(first.request).toEqual({
      headers: {
        ":method": "POST",
        ":path": "/materialize",
        ":authority": authority,
        ":scheme": "http",
        "123": "digits",
        "content-type": "text/plain",
        "authorization": "Bearer t",
        "cookie": "c=1; d=2",
        "x-unknown": "u1, u2",
      },
      // Wire order: the pseudo-headers, then the remaining fields in property enumeration order,
      // which puts the all-digit name first.
      rawHeaders: [
        ...[":method", "POST", ":path", "/materialize", ":authority", authority, ":scheme", "http"],
        ...["123", "digits"],
        ...["content-type", "text/plain"],
        ...["authorization", "Bearer t"],
        ...["cookie", "c=1", "cookie", "d=2"],
        ...["x-unknown", "u1", "x-unknown", "u2"],
      ],
      sensitive: ["authorization", "cookie", "cookie"],
    });
    expect(first.response).toEqual({
      headers: {
        ":status": 201,
        "date": "Thu, 01 Jan 2026 00:00:00 GMT",
        "content-type": "text/plain",
        "set-cookie": ["a=1", "b=2"],
        "x-unknown": "u1, u2",
        "123": "first, second",
      },
      rawHeaders: [
        ...[":status", "201"],
        ...["date", "Thu, 01 Jan 2026 00:00:00 GMT"],
        ...["content-type", "text/plain"],
        ...["set-cookie", "a=1", "set-cookie", "b=2"],
        ...["x-unknown", "u1", "x-unknown", "u2"],
        ...["123", "first", "123", "second"],
      ],
      sensitive: [],
    });
  } finally {
    client.close();
    server.close();
  }
});

// The name strings in rawHeaders wrap the atoms the headers object is keyed by: the per-VM
// string of the name for pseudo-headers and known names, the atom the block was keyed
// with for anything else. jscDescribe reports such strings as atomic; a name string built per block
// instead (a JSString over WebCore's static name string, or a copy of the wire bytes) is not.
// Checked before the names are used as keys anywhere, since that can atomize a string in place.
it("http2 hands out the cached name strings for pseudo-headers and known header names", async () => {
  const atomicByName = rawHeaders => {
    const entries = [];
    for (let i = 0; i < rawHeaders.length; i += 2) {
      entries.push([rawHeaders[i], jscDescribe(rawHeaders[i]).includes("(atomic)")]);
    }
    return Object.fromEntries(entries);
  };

  let request;
  const server = http2.createServer();
  server.on("stream", (stream, _headers, _flags, rawHeaders) => {
    request = atomicByName(rawHeaders);
    stream.respond([
      ...[":status", "200"],
      ...["date", "Thu, 01 Jan 2026 00:00:00 GMT"],
      ...["content-type", "text/plain"],
      ...["x-unknown", "u"],
    ]);
    stream.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    const response = await new Promise((resolve, reject) => {
      const req = client.request({ ":method": "POST", ":path": "/", "content-type": "text/plain", "x-unknown": "u" });
      req.on("error", reject);
      req.on("response", (_headers, _flags, rawHeaders) => resolve(atomicByName(rawHeaders)));
      req.end();
    });

    expect({ request, response }).toEqual({
      request: {
        ":method": true,
        ":path": true,
        ":scheme": true,
        ":authority": true,
        "content-type": true,
        "x-unknown": true,
      },
      response: {
        ":status": true,
        "date": true,
        "content-type": true,
        "x-unknown": true,
      },
    });
  } finally {
    client.close();
    server.close();
  }
});

it("http2 joins the values of fields with the same name, without a copy for each", async () => {
  const repeated = {
    "x-a": ["1", "2", "3"],
    "cookie": ["a=1", "b=2", "c=3"],
    "x-empty": ["", "v", ""],
    "x-l": ["\xe9", "z"],
  };
  const joined = { "x-a": "1, 2, 3", "cookie": "a=1; b=2; c=3", "x-empty": ", v, ", "x-l": "\xe9, z" };
  // Described before the values are read, which flattens a rope.
  const look = (headers, rawHeaders) => ({
    ropes: Object.keys(joined).filter(name => jscDescribe(headers[name]).includes("rope")),
    values: Object.fromEntries(Object.keys(joined).map(name => [name, headers[name]])),
    setCookie: headers["set-cookie"],
    fields: rawHeaders.filter((_, index) => index % 2 === 0 && rawHeaders[index] === "x-a").length,
  });
  const expected = setCookie => ({ ropes: Object.keys(joined), values: joined, setCookie, fields: 3 });

  const seen = {};
  const server = http2.createServer();
  server.on("stream", (stream, headers, _flags, rawHeaders) => {
    seen.request = look(headers, rawHeaders);
    stream.respond({ ...repeated, "set-cookie": ["s=1", "s=2"] }, { waitForTrailers: true });
    stream.on("wantTrailers", () => stream.sendTrailers(repeated));
    stream.end("x");
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    const req = client.request({ ":path": "/", ...repeated });
    req.on("response", (headers, _flags, rawHeaders) => (seen.response = look(headers, rawHeaders)));
    req.on("trailers", (headers, _flags, rawHeaders) => (seen.trailers = look(headers, rawHeaders)));
    await once(req.resume(), "close");
    expect(seen).toEqual({
      request: expected(undefined),
      response: expected(["s=1", "s=2"]),
      trailers: expected(undefined),
    });
  } finally {
    client.close();
    server.close();
  }
});

it("http2 option range error messages use the options. prefix", () => {
  for (const opt of ["maxSessionInvalidFrames", "maxSessionRejectedStreams", "unknownProtocolTimeout"]) {
    let error;
    try {
      http2.createServer({ [opt]: -1 });
    } catch (e) {
      error = e;
    }
    expect(error?.code).toBe("ERR_OUT_OF_RANGE");
    expect(error?.message).toContain(`"options.${opt}"`);
  }
});

// node checks the session options in connect(), createServer(), createSecureServer() and
// performServerHandshake() before it creates anything. An https connect() also runs the server
// checks, because node builds the tls.connect() options with the server's initializeTLSOptions().
// The fixture prints how each call ends. The expected text is the output of node v26.3.0.
const optionChecksFixture = path.join(import.meta.dir, "http2-option-checks.fixture.js");
const optionChecksExpected = `{ strictSingleValueFields: "yes" }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.strictSingleValueFields" property must be of type boolean. Received type string ('yes')
    every entry point
{ strictSingleValueFields: 0 }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.strictSingleValueFields" property must be of type boolean. Received type number (0)
    every entry point
{ strictSingleValueFields: null }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.strictSingleValueFields" property must be of type boolean. Received null
    every entry point
{ strictSingleValueFields: false }
  no throw
    every entry point
{ strictSingleValueFields: undefined }
  no throw
    every entry point
{ maxSessionInvalidFrames: -1 }
  no throw
    connect(http), connect(createConnection)
  RangeError [ERR_OUT_OF_RANGE]: The value of "options.maxSessionInvalidFrames" is out of range. It must be >= 0 && <= 4294967295. Received -1
    connect(https), createServer, createSecureServer, performServerHandshake
{ maxSessionInvalidFrames: 2 ** 32 }
  RangeError [ERR_OUT_OF_RANGE]: The value of "options.maxSessionInvalidFrames" is out of range. It must be >= 0 && <= 4294967295. Received 4294967296
    connect(https), createServer, createSecureServer, performServerHandshake
{ maxSessionInvalidFrames: "1" }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.maxSessionInvalidFrames" property must be of type number. Received type string ('1')
    connect(https), createServer, createSecureServer, performServerHandshake
{ maxSessionRejectedStreams: -1 }
  RangeError [ERR_OUT_OF_RANGE]: The value of "options.maxSessionRejectedStreams" is out of range. It must be >= 0 && <= 4294967295. Received -1
    connect(https), createServer, createSecureServer, performServerHandshake
{ unknownProtocolTimeout: -1 }
  RangeError [ERR_OUT_OF_RANGE]: The value of "options.unknownProtocolTimeout" is out of range. It must be >= 0 && <= 4294967295. Received -1
    connect(https), createServer, createSecureServer, performServerHandshake
{ maxSessionInvalidFrames: 2 ** 32 - 1, maxSessionRejectedStreams: 2 ** 32 - 1, unknownProtocolTimeout: 0 }
  no throw
    connect(https), createServer, createSecureServer, performServerHandshake
{ settings: 1 }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.settings" property must be of type object. Received type number (1)
    connect(https), createServer, createSecureServer, performServerHandshake
{ settings: null }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.settings" property must be of type object. Received null
    connect(https), createServer, createSecureServer, performServerHandshake
{ settings: [] }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.settings" property must be of type object. Received an instance of Array
    connect(https), createServer, createSecureServer, performServerHandshake
{ settings: function () {} }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.settings" property must be of type object. Received function settings
    connect(https), createServer, createSecureServer, performServerHandshake
{ remoteCustomSettings: "x", strictSingleValueFields: "yes" }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.remoteCustomSettings" property must be an instance of Array. Received type string ('x')
    every entry point
{ strictSingleValueFields: "yes", maxSessionInvalidFrames: -1 }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.strictSingleValueFields" property must be of type boolean. Received type string ('yes')
    every entry point
{ remoteCustomSettings: [11 ids], maxSessionInvalidFrames: -1 }
  Error [ERR_HTTP2_TOO_MANY_CUSTOM_SETTINGS]: Number of custom settings exceeds MAX_ADDITIONAL_SETTINGS
    every entry point
{ settings: 1, maxSessionInvalidFrames: -1 }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.settings" property must be of type object. Received type number (1)
    connect(https), createServer, createSecureServer, performServerHandshake
{ maxSessionInvalidFrames: -1, maxSessionRejectedStreams: -1 }
  RangeError [ERR_OUT_OF_RANGE]: The value of "options.maxSessionInvalidFrames" is out of range. It must be >= 0 && <= 4294967295. Received -1
    connect(https), createServer, createSecureServer, performServerHandshake
{ maxSessionRejectedStreams: -1, unknownProtocolTimeout: -1 }
  RangeError [ERR_OUT_OF_RANGE]: The value of "options.maxSessionRejectedStreams" is out of range. It must be >= 0 && <= 4294967295. Received -1
    connect(https), createServer, createSecureServer, performServerHandshake
{ unknownProtocolTimeout: -1, strictSingleValueFields: "yes" }
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.strictSingleValueFields" property must be of type boolean. Received type string ('yes')
    every entry point
other calls
  TypeError [ERR_INVALID_ARG_TYPE]: The "options.strictSingleValueFields" property must be of type boolean. Received type string ('yes')
    connect("not a url", { strictSingleValueFields: "yes" })
  TypeError [ERR_INVALID_ARG_TYPE]: The "authority" argument must be of type string or an instance of URL or Object. Received function authority
    connect(function authority() {})
  RangeError [ERR_OUT_OF_RANGE]: The value of "options.maxSessionInvalidFrames" is out of range. It must be >= 0 && <= 4294967295. Received -1
    connect({ hostname, port }, { protocol: "https:", maxSessionInvalidFrames: -1 }), connect({ hostname, port }, { maxSessionInvalidFrames: -1 })
  no throw
    connect({ hostname, port }, { protocol: "http:", maxSessionInvalidFrames: -1 })
  TypeError [ERR_INVALID_ARG_TYPE]: The "options" argument must be of type object. Received an instance of Array
    createSecureServer([])
  TypeError [ERR_INVALID_ARG_TYPE]: The "options" argument must be of type object. Received function options
    performServerHandshake(duplex, function options() {})
  true
    options.strictSingleValueFields that createConnection() receives
  rejects with TypeError [ERR_INVALID_ARG_TYPE]: The "options.strictSingleValueFields" property must be of type boolean. Received type string ('yes')
    promisify(connect)(http url, { strictSingleValueFields: "yes" })
  rejects with RangeError [ERR_OUT_OF_RANGE]: The value of "options.maxSessionInvalidFrames" is out of range. It must be >= 0 && <= 4294967295. Received -1
    promisify(connect)(https url, { maxSessionInvalidFrames: -1 })
`;
// Before v26.11.0 node checked the options in another order.
const optionChecksNode = nodeExeAtLeast("26.11.0");

for (const [name, runtime] of [
  ["bun", bunExe()],
  ["node", optionChecksNode],
]) {
  it.skipIf(!runtime)(
    `http2 entry points check their options like node v26 (${name})`,
    async () => {
      await using proc = Bun.spawn({
        cmd: [runtime, optionChecksFixture],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: optionChecksExpected, stderr: "", exitCode: 0 });
    },
    // A debug build needs 3 to 5 s to start and load node:http2. Every other build keeps the default.
    isDebug ? 15_000 : undefined,
  );
}

it("getPackedSettings caps initialWindowSize at 2**31-1", () => {
  // The cap itself is valid.
  http2.getPackedSettings({ initialWindowSize: 2 ** 31 - 1 });

  let error;
  try {
    http2.getPackedSettings({ initialWindowSize: 2 ** 31 });
  } catch (e) {
    error = e;
  }
  expect(error?.code).toBe("ERR_HTTP2_INVALID_SETTING_VALUE");
  expect(error?.message).toBe('Invalid value for setting "initialWindowSize": 2147483648');

  error = undefined;
  try {
    http2.getUnpackedSettings(Buffer.from([0x00, 0x04, 0xff, 0xff, 0xff, 0xff]), { validate: true });
  } catch (e) {
    error = e;
  }
  expect(error?.code).toBe("ERR_HTTP2_INVALID_SETTING_VALUE");
});

it.each(["headerTableSize", "initialWindowSize", "maxFrameSize", "maxConcurrentStreams", "maxHeaderListSize"])(
  "http2.connect() throws on a top-level %s of NaN",
  key => {
    let client;
    try {
      expect(() => {
        client = http2.connect("http://127.0.0.1", { [key]: NaN, createConnection: () => duplexPair()[0] });
      }).toThrow(expect.objectContaining({ code: "ERR_HTTP2_INVALID_SETTING_VALUE" }));
    } finally {
      client?.destroy();
    }
  },
);

it("http2 stream.respond accepts raw-headers arrays; respondWithFD/respondWithFile reject them", async () => {
  // respond() accepts the node v26 raw [name1, value1, ...] headers form (verified
  // on node v26.3.0: status/x-foo land on the wire); respondWithFD/respondWithFile
  // still reject arrays with ERR_INVALID_ARG_TYPE.
  const errors = [];
  const server = http2.createServer();
  server.on("stream", stream => {
    for (const invoke of [
      () => stream.respondWithFD(0, ["x-foo", "bar"]),
      () => stream.respondWithFile(import.meta.path, ["x-foo", "bar"]),
    ]) {
      try {
        invoke();
        errors.push(null);
      } catch (e) {
        errors.push(e);
      }
    }
    stream.respond([":status", "200", "x-raw", "yes"]);
    stream.end("ok");
  });

  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const client = http2.connect(`http://localhost:${port}`);
  client.on("error", () => {});

  try {
    const req = client.request({ ":path": "/" });
    const response = await new Promise((resolve, reject) => {
      req.on("error", reject);
      req.on("response", resolve);
      req.end();
    });
    let body = "";
    req.on("data", chunk => (body += chunk));
    await new Promise(resolve => req.on("end", resolve));

    expect(errors).toHaveLength(2);
    for (const err of errors) {
      expect(err).not.toBeNull();
      expect(err.code).toBe("ERR_INVALID_ARG_TYPE");
    }
    expect(response[":status"]).toBe(200);
    expect(response["x-raw"]).toBe("yes");
    expect(body).toBe("ok");
  } finally {
    client.close();
    server.close();
  }
});
it("http2 respondWithFile/respondWithFD send an empty range and reset the stream on an invalid offset", async () => {
  using dir = tempDir("h2-respond-file-range", {
    "empty.css": "",
    "full.txt": "hello world",
    "main.mjs": `
      import http2 from "node:http2";
      import fs from "node:fs";
      process.on("uncaughtException", e => {
        console.log(JSON.stringify({ uncaughtException: e.code }));
        process.exit(70);
      });
      const cases = [
        ["empty-file", "empty.css", {}],
        ["empty-fd", "empty.css", { fd: true }],
        ["offset=size", "full.txt", { offset: 11 }],
        ["offset=size+1", "full.txt", { offset: 12 }],
        ["offset=NaN", "full.txt", { offset: NaN }],
        ["offset=1.5", "full.txt", { offset: 1.5 }],
        ["length=0", "full.txt", { offset: 0, length: 0 }],
        ["offset=6", "full.txt", { offset: 6 }],
      ];
      const results = {};
      const server = http2.createServer();
      server.on("stream", (stream, headers) => {
        const [name, file, opts] = cases[+headers[":path"].slice(1)];
        const result = (results[name] ??= {});
        stream.on("error", e => (result.serverError = e.code));
        const options = { ...opts, onError: e => (result.onError = e.code) };
        if (opts.fd) {
          delete options.fd;
          const fd = fs.openSync(file, "r");
          stream.on("close", () => fs.closeSync(fd));
          stream.respondWithFD(fd, {}, options);
        } else {
          stream.respondWithFile(file, {}, options);
        }
      });
      server.listen(0, async () => {
        const client = http2.connect("http://127.0.0.1:" + server.address().port);
        for (let i = 0; i < cases.length; i++) {
          const result = (results[cases[i][0]] ??= {});
          await new Promise(resolve => {
            const req = client.request({ ":path": "/" + i });
            let body = "";
            req.setEncoding("utf8");
            req.on("response", h => {
              result.status = h[":status"];
              result.contentLength = h["content-length"];
            });
            req.on("data", d => (body += d));
            req.on("error", e => (result.clientError = e.code));
            req.on("close", () => {
              result.body = body;
              result.rstCode = req.rstCode;
              resolve();
            });
          });
        }
        client.close();
        server.close();
        console.log(JSON.stringify(results));
      });
    `,
  });
  await using proc = Bun.spawn({
    cmd: [bunExe(), "main.mjs"],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  const ok = { status: 200, contentLength: "0", body: "", rstCode: 0 };
  const reset = {
    serverError: "ERR_OUT_OF_RANGE",
    clientError: "ERR_HTTP2_STREAM_ERROR",
    body: "",
    rstCode: http2.constants.NGHTTP2_INTERNAL_ERROR,
  };
  expect(JSON.parse(stdout.trim())).toEqual({
    "empty-file": ok,
    "empty-fd": ok,
    "offset=size": ok,
    "offset=size+1": reset,
    "offset=NaN": reset,
    "offset=1.5": reset,
    "length=0": ok,
    "offset=6": { status: 200, contentLength: "5", body: "world", rstCode: 0 },
  });
  expect(exitCode).toBe(0);
}, 15_000);
describe("the memory that a session's own buffers hold", () => {
  const [DATA, HEADERS, RST_STREAM, SETTINGS, PING, CONTINUATION, UNKNOWN] = [0, 1, 3, 4, 6, 9, 0xfa];
  const [END_STREAM, ACK, END_HEADERS] = [0x1, 0x1, 0x4];
  const frame = (type, flags, streamId, payload = Buffer.alloc(0)) => {
    const header = Buffer.alloc(9);
    header.writeUIntBE(payload.length, 0, 3);
    header[3] = type;
    header[4] = flags;
    header.writeUInt32BE(streamId, 5);
    return Buffer.concat([header, payload]);
  };
  // `length` bytes of payload in frames of the default maximum size. The last one has `lastFlags`.
  const frames = (type, streamId, length, lastFlags = 0) => {
    const list = [];
    for (let sent = 0; sent < length; sent += 16384) {
      const size = Math.min(16384, length - sent);
      list.push(frame(type, sent + size === length ? lastFlags : 0, streamId, Buffer.alloc(size, "a")));
    }
    return Buffer.concat(list);
  };
  // :method, :scheme http, :path /, :authority x
  const requestFields = method => Buffer.from([method === "POST" ? 0x83 : 0x82, 0x86, 0x84, 0x01, 0x01, 0x78]);
  const held = session => estimateShallowMemoryUsageOf(session[Symbol.for("::bunhttp2native::")]);
  // Far below any of the reads here, and above what a small request leaves.
  const small = 16 * 1024;

  // Calls `onFrame(type, flags, streamId, payload)` for each frame that follows the first `skip` bytes.
  function readFrames(socket, skip, onFrame) {
    let buffered = Buffer.alloc(0);
    socket.on("data", chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      if (skip > 0) {
        if (buffered.length < skip) return;
        buffered = buffered.subarray(skip);
        skip = 0;
      }
      while (buffered.length >= 9 && buffered.length >= 9 + buffered.readUIntBE(0, 3)) {
        const end = 9 + buffered.readUIntBE(0, 3);
        onFrame(buffered[3], buffered[4], buffered.readUInt32BE(5), buffered.subarray(9, end));
        buffered = buffered.subarray(end);
      }
    });
  }

  // Gives `run` a server session and `exchange(bytes, rest)`. That sends `bytes`, a PING and `rest` in one write,
  // and resolves once the PING and every request in `bytes` are answered or reset.
  async function withServerSession(run) {
    const server = http2.createServer((req, res) => req.resume().on("end", () => res.end("ok")));
    const session = once(server, "session");
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = net.connect(server.address().port, "127.0.0.1");
    try {
      let waiting = 0;
      let done;
      const got = () => --waiting === 0 && done();
      readFrames(socket, 0, (type, flags) => {
        if (type === SETTINGS && !(flags & ACK)) socket.write(frame(SETTINGS, ACK, 0));
        if (type === PING && flags & ACK) got();
        if (((type === DATA || type === HEADERS) && flags & END_STREAM) || type === RST_STREAM) got();
      });
      const exchange = (bytes, requests, rest = Buffer.alloc(0)) => {
        const answered = new Promise(resolve => (done = resolve));
        waiting = requests + 1;
        socket.write(Buffer.concat([bytes, frame(PING, 0, 0, Buffer.alloc(8)), rest]));
        return answered;
      };
      await once(socket, "connect");
      socket.write(Buffer.concat([Buffer.from(http2utils.kClientMagic), frame(SETTINGS, 0, 0)]));
      // The first PING comes alone, after the SETTINGS of both sides.
      await once(socket, "data");
      await exchange(Buffer.alloc(0), 0);
      await run((await session)[0], exchange);
    } finally {
      socket.end();
      server.close();
    }
  }

  it("counts the start of a frame that isn't complete yet", async () => {
    await withServerSession(async (session, exchange) => {
      const before = held(session);
      await exchange(Buffer.alloc(0), 0, frames(UNKNOWN, 0, 16384).subarray(0, 12000));
      // Nothing that follows half a frame gets an answer, and its bytes can come in several reads.
      const deadline = Date.now() + 10_000;
      while (held(session) - before < 10000 && Date.now() < deadline) await new Promise(setImmediate);
      expect(held(session) - before).toBeGreaterThanOrEqual(10000);
    });
  });

  it.each([
    ["frames behind a request", frame(HEADERS, END_HEADERS | END_STREAM, 1, requestFields("GET")), UNKNOWN, 0, 0],
    ["a request body", frame(HEADERS, END_HEADERS, 1, requestFields("POST")), DATA, 1, END_STREAM],
  ])("a server session frees its read buffer once it has parsed %s", async (_, request, type, streamId, lastFlags) => {
    await withServerSession(async (session, exchange) => {
      const before = held(session);
      await exchange(Buffer.concat([request, frames(type, streamId, 60000, lastFlags)]), 1);
      expect(held(session) - before).toBeLessThan(small);
    });
  });

  it("a server session that waits for the rest of a frame only holds the start of it", async () => {
    await withServerSession(async (session, exchange) => {
      const before = held(session);
      const request = frame(HEADERS, END_HEADERS | END_STREAM, 1, requestFields("GET"));
      await exchange(
        Buffer.concat([request, frames(UNKNOWN, 0, 60000)]),
        1,
        frame(PING, 0, 0, Buffer.alloc(8)).subarray(0, 5),
      );
      expect(held(session) - before).toBeLessThan(small);
    });
  });

  it("a frame that comes in many reads isn't copied at each of them", async () => {
    // Each write on this transport is one read of the session.
    const [clientSide, serverSide] = duplexPair();
    const server = http2.createServer();
    const session = once(server, "session");
    server.emit("connection", serverSide);
    clientSide.resume();
    try {
      clientSide.write(Buffer.concat([Buffer.from(http2utils.kClientMagic), frame(SETTINGS, 0, 0)]));
      const bytes = frames(UNKNOWN, 0, 16384);
      let reallocations = 0;
      let last = held((await session)[0]);
      for (let sent = 0; sent < 15000; sent += 250) {
        clientSide.write(bytes.subarray(sent, sent + 250));
        await new Promise(setImmediate);
        const now = held((await session)[0]);
        if (now !== last) reallocations++;
        last = now;
      }
      expect(reallocations).toBeLessThan(12);
    } finally {
      clientSide.destroy();
      serverSide.destroy();
      server.close();
    }
  });

  // A literal field with a one-letter name. `kind` 0x40 puts it into the table, 0x00 doesn't.
  const literal = (kind, name, length) =>
    Buffer.from([
      kind,
      1,
      name,
      0x7f,
      ((length - 127) & 0x7f) | 0x80,
      (length - 127) >> 7,
      ...Buffer.alloc(length, "a"),
    ]);

  it.each([
    ["is large", index => literal(0x00, 0x61 + index, 4000)],
    ["is small and decodes to a large list", index => (index ? Buffer.from([0xbe]) : literal(0x40, 0x61, 4000))],
    ["it refuses", index => literal(0x00, 0x61 + index, 4060)],
  ])("a server session frees its header buffers after a block that %s", async (_, field) => {
    await withServerSession(async (session, exchange) => {
      const before = held(session);
      const block = Buffer.concat([requestFields("GET"), ...Array.from({ length: 16 }, (_, index) => field(index))]);
      const list = [];
      for (let sent = 0; sent < block.length; sent += 16384) {
        const flags = (sent ? 0 : END_STREAM) | (sent + 16384 >= block.length ? END_HEADERS : 0);
        list.push(frame(sent ? CONTINUATION : HEADERS, flags, 1, block.subarray(sent, sent + 16384)));
      }
      await exchange(Buffer.concat(list), 1);
      expect(held(session) - before).toBeLessThan(small);
    });
  });

  it("a client session frees its read buffer once it has parsed frames behind a response", async () => {
    const server = net.createServer(socket => {
      socket.on("end", () => socket.end());
      socket.write(frame(SETTINGS, 0, 0));
      readFrames(socket, http2utils.kClientMagic.length, (type, flags, streamId, payload) => {
        if (type === SETTINGS && !(flags & ACK)) socket.write(frame(SETTINGS, ACK, 0));
        if (type === PING && !(flags & ACK)) socket.write(frame(PING, ACK, 0, payload));
        if (type !== HEADERS) return;
        const response = frame(HEADERS, END_HEADERS, streamId, Buffer.from([0x88]));
        socket.write(Buffer.concat([response, frames(UNKNOWN, 0, 60000), frame(DATA, END_STREAM, streamId)]));
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const ping = () => new Promise((resolve, reject) => client.ping(error => (error ? reject(error) : resolve())));
      await once(client, "remoteSettings");
      await ping();
      const before = held(client);
      await once(client.request({ ":path": "/" }).resume(), "close");
      await ping();
      expect(held(client) - before).toBeLessThan(small);
    } finally {
      client.close();
      server.close();
    }
  });
});

it("http2 native pushPromise and altsvc throw for bad arguments", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
      const http2 = require("node:http2");
      const { Duplex } = require("node:stream");
      const socket = new Duplex({ write(chunk, encoding, callback) { callback(); }, read() {} });
      const session = http2.performServerHandshake(socket);
      const native = session[Symbol.for("::bunhttp2native::")];
      const outcome = fn => {
        try {
          return "returned " + fn();
        } catch (err) {
          return (err.code ?? err.name) + ": " + err.message;
        }
      };
      const value = 'h2=":443"';
      const fill = length => Buffer.alloc(length, "x").toString();
      // U+4E2D is three bytes in UTF-8.
      const wide = bytes => fill(bytes % 3) + Buffer.alloc(bytes - (bytes % 3), "\u4e2d").toString();
      console.log(JSON.stringify([
        outcome(() => native.pushPromise("1", 2, {}, {})),
        outcome(() => native.pushPromise(1, undefined, {}, {})),
        outcome(() => native.pushPromise(NaN, 2, {}, {})),
        outcome(() => native.altsvc(fill(16382 - value.length), value, 0)),
        outcome(() => native.altsvc(fill(16383 - value.length), value, 0)),
        outcome(() => native.altsvc(fill(65536), value, 0)),
        outcome(() => session.altsvc(value, { origin: wide(16383 - value.length) })),
      ], null, 1));
      process.exit(0);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  const tooLong = "ERR_HTTP2_ALTSVC_LENGTH: HTTP/2 ALTSVC frames are limited to 16382 bytes";
  expect(JSON.parse(stdout || "[]")).toEqual([
    "ERR_INVALID_ARG_TYPE: parentId must be a number",
    "ERR_INVALID_ARG_TYPE: promisedId must be a number",
    "ERR_OUT_OF_RANGE: parentId must be an integer (received NaN)",
    "returned undefined",
    tooLong,
    tooLong,
    tooLong,
  ]);
  expect(exitCode).toBe(0);
});

it("http2 respondWithFD sends the whole file each time a descriptor is reused", async () => {
  using dir = tempDir("h2-respond-fd-reuse", { "full.txt": "hello world" });
  const fd = fs.openSync(path.join(String(dir), "full.txt"), "r");
  const server = http2.createServer();
  server.on("stream", (stream, headers) => {
    stream.respondWithFD(fd, {}, headers[":path"] === "/length" ? { length: 5 } : {});
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  const get = target => {
    const { promise, resolve, reject } = Promise.withResolvers();
    const req = client.request({ ":path": target });
    let body = "";
    req.setEncoding("utf8");
    req.on("data", chunk => (body += chunk));
    req.on("error", reject);
    req.on("close", () => resolve(body));
    return promise;
  };
  try {
    expect([await get("/"), await get("/"), await get("/length"), await get("/length")]).toEqual([
      "hello world",
      "hello world",
      "hello",
      "hello",
    ]);
    expect(await Promise.all([get("/"), get("/")])).toEqual(["hello world", "hello world"]);
  } finally {
    client.destroy();
    server.close();
    fs.closeSync(fd);
  }
});

it("http2 respondWithFD does not respond on a stream that was destroyed before fstat reports an error", async () => {
  const fixture = `
    import fs from "node:fs";
    import http2 from "node:http2";
    const closedFd = fs.openSync(process.execPath, "r");
    fs.closeSync(closedFd);
    const fds = [closedFd];
    // Windows cannot open a directory.
    if (process.platform !== "win32") fds.push(fs.openSync(process.cwd(), "r"));
    const requests = fds.length;
    const server = http2.createServer();
    server.on("stream", stream => {
      stream.on("error", err => console.log("error", err.code));
      stream.respondWithFD(fds.shift());
      stream.destroy();
    });
    server.listen(0, "127.0.0.1", async () => {
      const client = http2.connect("http://127.0.0.1:" + server.address().port);
      for (let i = 0; i < requests; i++) {
        const req = client.request({ ":path": "/" });
        req.on("error", () => {});
        await new Promise(resolve => req.on("close", resolve));
      }
      client.close();
      server.close();
      console.log("done");
    });
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", fixture],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout).toBe("done\n");
  expect(exitCode).toBe(0);
});
it("http2 client.request() on a destroyed or closed session uses the right error codes", async () => {
  // Node: destroyed session -> ERR_HTTP2_INVALID_SESSION,
  // closed (GOAWAY-pending) session -> ERR_HTTP2_GOAWAY_SESSION.
  // The error may surface synchronously or on the returned stream.
  function captureRequestError(session) {
    try {
      const req = session.request({ ":path": "/" });
      return new Promise(resolve => req.on("error", resolve));
    } catch (e) {
      return Promise.resolve(e);
    }
  }

  const server = http2.createServer();
  let endHangingStream;
  server.on("stream", (stream, headers) => {
    stream.respond({ ":status": 200 });
    if (headers[":path"] === "/hang") {
      endHangingStream = () => stream.end("done");
    } else {
      stream.end("ok");
    }
  });
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;

  try {
    // Closed session (graceful close with a stream still in flight).
    const client = http2.connect(`http://localhost:${port}`);
    client.on("error", () => {});
    await new Promise(resolve => client.on("connect", resolve));
    const inflight = client.request({ ":path": "/hang" });
    inflight.on("error", () => {});
    inflight.resume();
    await new Promise(resolve => inflight.on("response", resolve));
    client.close();
    expect(client.closed).toBe(true);
    expect(client.destroyed).toBe(false);

    const goawayError = await captureRequestError(client);
    expect(goawayError.code).toBe("ERR_HTTP2_GOAWAY_SESSION");
    expect(goawayError.message).toBe("New streams cannot be created after receiving a GOAWAY");

    endHangingStream();
    await new Promise(resolve => inflight.on("close", resolve));

    // Destroyed session.
    const client2 = http2.connect(`http://localhost:${port}`);
    client2.on("error", () => {});
    await new Promise(resolve => client2.on("connect", resolve));
    client2.destroy();

    const destroyedError = await captureRequestError(client2);
    expect(destroyedError.code).toBe("ERR_HTTP2_INVALID_SESSION");
    expect(destroyedError.message).toBe("The session has been destroyed");
  } finally {
    server.close();
  }
});

function requestOverHttp1(port, headers) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const request = https.request(
    {
      host: "localhost",
      port,
      path: "/",
      agent: false,
      ca: TLS_CERT.cert,
      headers: { connection: "close", ...headers },
    },
    async response => {
      try {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", chunk => (body += chunk));
        await new Promise(done => response.on("end", done));
        resolve({
          statusCode: response.statusCode,
          statusMessage: response.statusMessage,
          headers: response.headers,
          body,
        });
      } catch (err) {
        reject(err);
      }
    },
  );
  request.on("error", reject);
  request.end();
  return promise;
}

it("http2 allowHTTP1 fallback serializes every application response header as its own name/value line", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    res.writeHead(202, "Accepted", {
      "content-type": "application/json; charset=utf-8",
      "x-custom-token": "abcdef123456",
    });
    res.end('{"ok":true}');
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const response = await requestOverHttp1(server.address().port);
    expect({
      statusCode: response.statusCode,
      statusMessage: response.statusMessage,
      contentType: response.headers["content-type"],
      token: response.headers["x-custom-token"],
      body: response.body,
    }).toEqual({
      statusCode: 202,
      statusMessage: "Accepted",
      contentType: "application/json; charset=utf-8",
      token: "abcdef123456",
      body: '{"ok":true}',
    });
  } finally {
    server.close();
  }
});

it("http2 allowHTTP1 fallback rejects a statusMessage containing CR or LF", async () => {
  const thrownCodes = [];
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    res.statusMessage = "Split\r\nx-extra: injected";
    try {
      res.end("nope");
    } catch (err) {
      thrownCodes.push(err.code);
      res.statusMessage = "All Good";
      res.end("body");
    }
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const response = await requestOverHttp1(server.address().port);
    expect(response.headers["x-extra"]).toBeUndefined();
    expect(response.statusMessage).toBe("All Good");
    expect(response.body).toBe("body");
    expect(thrownCodes).toEqual(["ERR_INVALID_CHAR"]);
  } finally {
    server.close();
  }
});

it("http2 allowHTTP1 fallback rejects an out-of-range statusCode", async () => {
  const thrownCodes = [];
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    res.statusCode = 99;
    try {
      res.end("nope");
    } catch (err) {
      thrownCodes.push(err.code);
      res.statusCode = 200;
      res.end("body");
    }
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const response = await requestOverHttp1(server.address().port);
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("body");
    expect(thrownCodes).toEqual(["ERR_HTTP_INVALID_STATUS_CODE"]);
  } finally {
    server.close();
  }
});

it("http2 allowHTTP1 fallback frames a HEAD response like plain HTTP/1 (no Content-Length, no Transfer-Encoding)", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    res.writeHead(200, { "x-method": req.method });
    res.end();
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    const socket = tls.connect(
      { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () => socket.write("HEAD / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"),
    );
    const chunks = [];
    socket.on("error", reject);
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString()));
    const raw = await promise;
    expect(raw).toStartWith("HTTP/1.1 200 OK\r\n");
    expect(raw).toEndWith("\r\n\r\n");
    expect(raw.toLowerCase()).toContain("\r\nx-method: head\r\n");
    expect(raw.toLowerCase()).not.toContain("content-length");
    expect(raw.toLowerCase()).not.toContain("transfer-encoding");
  } finally {
    server.close();
  }
});

it("http2 allowHTTP1 fallback writes a close-delimited body raw and ends the connection", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    res.removeHeader("content-length");
    res.removeHeader("transfer-encoding");
    res.write("part1");
    res.end("part2");
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    const socket = tls.connect(
      { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () => socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n"),
    );
    const chunks = [];
    socket.on("error", reject);
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString()));
    const raw = await promise;
    expect(raw).toStartWith("HTTP/1.1 200 OK\r\n");
    expect(raw.toLowerCase()).not.toContain("content-length");
    expect(raw.toLowerCase()).not.toContain("transfer-encoding");
    // The advertised connection state must match the close-delimited transport.
    expect(raw.slice(0, raw.indexOf("\r\n\r\n") + 4).toLowerCase()).toContain("\r\nconnection: close\r\n");
    expect(raw.slice(raw.indexOf("\r\n\r\n") + 4)).toBe("part1part2");
  } finally {
    server.close();
  }
});

it("http2 allowHTTP1 fallback serves pipelined requests in order", async () => {
  // Both requests arrive in one TLS record, so the second one's headers
  // complete while the first response is still assigned: it must queue (an
  // unconditional assignSocket throws ERR_HTTP_SOCKET_ASSIGNED and kills the
  // connection) and its output must follow the first response.
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    setImmediate(() => res.end("ok:" + req.url));
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    const socket = tls.connect(
      { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () => socket.write("GET /a HTTP/1.1\r\nHost: localhost\r\n\r\nGET /b HTTP/1.1\r\nHost: localhost\r\n\r\n"),
    );
    let buf = "";
    socket.on("error", reject);
    socket.on("data", chunk => {
      buf += chunk;
      if (buf.includes("ok:/a") && buf.includes("ok:/b")) resolve(buf);
    });
    socket.on("close", () => reject(new Error("closed before both responses: " + buf)));
    const raw = await promise;
    expect(raw.indexOf("ok:/a")).toBeLessThan(raw.indexOf("ok:/b"));
    expect(raw.match(/HTTP\/1\.1 200/g)).toHaveLength(2);
    socket.destroy();
  } finally {
    server.close();
  }
});

it("http2 allowHTTP1 fallback aborts a queued pipelined response when the connection dies", async () => {
  const closedEvents = [];
  const { promise: aborted, resolve: onAborted, reject: onSocketError } = Promise.withResolvers();
  let closesPending = 2;
  const onQueuedClose = tag => {
    closedEvents.push(tag);
    if (--closesPending === 0) onAborted();
  };
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    // /a never responds, so its response keeps the socket and /b stays queued.
    if (req.url !== "/b") return;
    req.on("close", () => onQueuedClose("reqB"));
    res.on("close", () => onQueuedClose("resB"));
    // Kill the connection while /b is queued behind /a.
    socket.destroy();
  });
  await new Promise(resolve => server.listen(0, resolve));
  const socket = tls.connect(
    { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
    () => socket.write("GET /a HTTP/1.1\r\nHost: localhost\r\n\r\nGET /b HTTP/1.1\r\nHost: localhost\r\n\r\n"),
  );
  // The server handler destroys this socket without an error, so any 'error'
  // here is a real failure (e.g. the TLS handshake), not the expected close.
  socket.on("error", onSocketError);
  try {
    await aborted;
    expect(closedEvents.sort()).toEqual(["reqB", "resB"]);
  } finally {
    socket.destroy();
    server.close();
  }
});

it("http2 allowHTTP1 fallback writes no terminating chunk after a keep-alive HEAD with a user-set Transfer-Encoding: chunked", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    if (req.method === "HEAD") {
      res.setHeader("Transfer-Encoding", "chunked");
      res.end();
      return;
    }
    res.end("body2");
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    const socket = tls.connect(
      { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () => socket.write("HEAD / HTTP/1.1\r\nHost: localhost\r\n\r\n"),
    );
    const chunks = [];
    let sentSecond = false;
    socket.on("error", reject);
    socket.on("data", chunk => {
      chunks.push(chunk);
      if (!sentSecond && Buffer.concat(chunks).includes("\r\n\r\n")) {
        // The HEAD head arrived; reuse the connection for a second request.
        sentSecond = true;
        socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      }
    });
    socket.on("end", () => resolve(Buffer.concat(chunks).toString()));
    const raw = await promise;
    const afterHead = raw.slice(raw.indexOf("\r\n\r\n") + 4);
    // A HEAD response has no body and no terminating chunk: the next bytes on
    // the connection must be the second response's status line.
    expect(afterHead).toStartWith("HTTP/1.1 200 ");
    expect(raw).not.toContain("0\r\n\r\n");
    expect(afterHead.slice(afterHead.indexOf("\r\n\r\n") + 4)).toBe("body2");
  } finally {
    server.close();
  }
});

it("http2 allowHTTP1 fallback omits the Connection header on a close-delimited response when the user removed it", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    res.removeHeader("content-length");
    res.removeHeader("transfer-encoding");
    res.removeHeader("connection");
    res.end("body");
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    const socket = tls.connect(
      { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () => socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n"),
    );
    const chunks = [];
    socket.on("error", reject);
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString()));
    const raw = await promise;
    expect(raw).toStartWith("HTTP/1.1 200 OK\r\n");
    // Node writes no Connection (and no Keep-Alive) header here at all.
    expect(raw.toLowerCase()).not.toContain("connection:");
    expect(raw.toLowerCase()).not.toContain("keep-alive");
    expect(raw.slice(raw.indexOf("\r\n\r\n") + 4)).toBe("body");
  } finally {
    server.close();
  }
});

it.each([
  ["req.socket.destroy()", (req, res) => (res.end("BODY"), req.socket.destroy()), "BODY"],
  ["res.destroy()", (req, res) => (res.end("BODY"), res.destroy()), "BODY"],
  [
    "req.socket.destroy() after write()",
    (req, res) => (res.write("BO"), res.end("DY"), req.socket.destroy()),
    "4\r\nBODY\r\n0\r\n\r\n",
  ],
])("http2 allowHTTP1 fallback sends the whole response when res.end() is followed by %s", async (_, respond, body) => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, respond);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const socket = tls.connect(
      { host: "127.0.0.1", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () => socket.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n"),
    );
    const chunks = [];
    socket.on("data", chunk => chunks.push(chunk));
    // The destroy can reach the client as EOF or as a reset. The bytes written before it arrive first either way.
    socket.on("error", () => {});
    await new Promise(resolve => socket.on("close", resolve));
    const raw = Buffer.concat(chunks).toString();
    expect(raw).toStartWith("HTTP/1.1 200 OK\r\n");
    expect(raw.slice(raw.indexOf("\r\n\r\n") + 4)).toBe(body);
  } finally {
    server.close();
  }
});

it.each([
  ["an await", read => void Promise.resolve().then(read)],
  ["a process.nextTick()", read => process.nextTick(read)],
])(
  "http2 allowHTTP1 fallback delivers a request body whole to a listener that starts to read it after %s",
  async (_, start) => {
    const { promise, resolve } = Promise.withResolvers();
    const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
      start(() => {
        let bytes = 0;
        const slow = new Writable({
          highWaterMark: 1,
          write(chunk, _encoding, callback) {
            bytes += chunk.length;
            setImmediate(callback);
          },
        });
        req.pipe(slow).on("finish", () => resolve(bytes));
        res.end("ok");
      });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const socket = tls.connect(
      { host: "127.0.0.1", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () =>
        socket.write(
          "POST / HTTP/1.1\r\nHost: localhost\r\nTransfer-Encoding: chunked\r\n\r\n" +
            Array.from("abcd", fill => `400\r\n${fill.repeat(1024)}\r\n`).join("") +
            "0\r\n\r\n",
        ),
    );
    try {
      socket.on("error", () => {}).resume();
      expect(await promise).toBe(4096);
    } finally {
      socket.destroy();
      server.close();
    }
  },
);

it("http2 allowHTTP1 fallback closes the connection after an HTTP/1.0 keep-alive request", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    res.end(`served ${req.httpVersion} ${req.url}`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  let socket;
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    socket = tls.connect(
      {
        host: "127.0.0.1",
        servername: "localhost",
        port: server.address().port,
        ca: TLS_CERT.cert,
        ALPNProtocols: ["http/1.1"],
      },
      () => socket.write("GET /first HTTP/1.0\r\nHost: localhost\r\nConnection: keep-alive\r\n\r\n"),
    );
    const chunks = [];
    socket.on("error", reject);
    socket.on("close", () => reject(new Error("the connection closed before the server ended it")));
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString()));
    const raw = await promise;
    const headEnd = raw.indexOf("\r\n\r\n");
    expect({
      statusLine: raw.slice(0, raw.indexOf("\r\n")),
      connection: Array.from(raw.slice(0, headEnd).matchAll(/^connection: (.*)$/gim), match => match[1]),
      body: raw.slice(headEnd + 4),
    }).toEqual({ statusLine: "HTTP/1.1 200 OK", connection: ["close"], body: "served 1.0 /first" });
  } finally {
    socket?.destroy();
    server.close();
  }
});

function connectOverHttp1(port) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const socket = tls.connect({ host: "localhost", port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] }, () =>
    resolve(socket),
  );
  socket.on("error", reject);
  return promise;
}

// Reads one Content-Length framed response off a raw HTTP/1 connection. Rejects if the
// connection goes away first, so a wrongly destroyed connection fails instead of hanging.
function readHttp1Response(socket) {
  const { promise, resolve, reject } = Promise.withResolvers();
  let raw = "";
  function onData(chunk) {
    raw += chunk.toString("latin1");
    const headersEnd = raw.indexOf("\r\n\r\n");
    if (headersEnd === -1) return;
    const head = raw.slice(0, headersEnd);
    const contentLength = /\r\ncontent-length: (\d+)/i.exec(head);
    if (!contentLength) {
      done();
      reject(new Error(`expected a Content-Length framed response, got:\n${head}`));
      return;
    }
    const body = raw.slice(headersEnd + 4);
    if (body.length < Number(contentLength[1])) return;
    done();
    resolve({ statusLine: head.slice(0, head.indexOf("\r\n")), body });
  }
  function onClose() {
    done();
    reject(new Error("connection closed before the response completed"));
  }
  function done() {
    socket.off("data", onData);
    socket.off("close", onClose);
  }
  socket.on("data", onData);
  socket.on("close", onClose);
  return promise;
}

function requestOverSession(session, path) {
  const { promise, resolve, reject } = Promise.withResolvers();
  const req = session.request({ ":path": path });
  let body = "";
  req.setEncoding("utf8");
  req.on("data", chunk => (body += chunk));
  req.on("end", () => resolve(body));
  req.on("error", reject);
  req.end();
  return promise;
}

it("Http2SecureServer has closeIdleConnections() on its prototype like node, Http2Server does not", () => {
  const secure = http2.createSecureServer(TLS_CERT);
  const plain = http2.createServer();
  expect({
    secure: typeof secure.closeIdleConnections,
    ownPrototypeMethod: Object.hasOwn(Object.getPrototypeOf(secure), "closeIdleConnections"),
    length: secure.closeIdleConnections.length,
    closeAllConnections: typeof secure.closeAllConnections,
    plain: typeof plain.closeIdleConnections,
  }).toEqual({
    secure: "function",
    ownPrototypeMethod: true,
    length: 0,
    closeAllConnections: "undefined",
    plain: "undefined",
  });
});

it("Http2SecureServer#closeIdleConnections() destroys idle allowHTTP1 connections only", async () => {
  const holdRequestReceived = Promise.withResolvers();
  const releaseHeldResponse = Promise.withResolvers();
  const serverSockets = {};
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    serverSockets[req.url] = req.socket;
    if (req.url === "/hold") {
      holdRequestReceived.resolve();
      releaseHeldResponse.promise.then(() => res.end("held"));
      return;
    }
    res.end("ok");
  });
  const serverSessionPromise = new Promise(resolve => server.once("session", resolve));
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const idle = await connectOverHttp1(port);
  const busy = await connectOverHttp1(port);
  const h2 = http2.connect(`https://localhost:${port}`, TLS_OPTIONS);
  try {
    // `idle` completes one keep-alive exchange and then sits there.
    const idleResponse = readHttp1Response(idle);
    idle.write("GET / HTTP/1.1\r\nHost: localhost\r\n\r\n");
    expect(await idleResponse).toEqual({ statusLine: "HTTP/1.1 200 OK", body: "ok" });
    // `busy` has a request in flight whose response the handler is holding back.
    busy.write("GET /hold HTTP/1.1\r\nHost: localhost\r\n\r\n");
    await holdRequestReceived.promise;
    const serverSession = await serverSessionPromise;

    const idleClosed = new Promise(resolve => idle.once("close", resolve));
    expect(server.closeIdleConnections()).toBeUndefined();
    expect({
      idleDestroyed: serverSockets["/"].destroyed,
      busyDestroyed: serverSockets["/hold"].destroyed,
      sessionClosed: serverSession.closed,
      sessionDestroyed: serverSession.destroyed,
      listening: server.listening,
    }).toEqual({
      idleDestroyed: true,
      busyDestroyed: false,
      sessionClosed: false,
      sessionDestroyed: false,
      listening: true,
    });
    await idleClosed;

    // The held request still completes on its connection and the h2 session is still usable.
    const heldResponse = readHttp1Response(busy);
    releaseHeldResponse.resolve();
    expect(await heldResponse).toEqual({ statusLine: "HTTP/1.1 200 OK", body: "held" });
    expect(await requestOverSession(h2, "/over-h2")).toBe("ok");

    // With its response finished, the formerly busy connection is idle and goes on the next call.
    const busyClosed = new Promise(resolve => busy.once("close", resolve));
    server.closeIdleConnections();
    expect(serverSockets["/hold"].destroyed).toBe(true);
    await busyClosed;
    expect({ sessionClosed: serverSession.closed, sessionDestroyed: serverSession.destroyed }).toEqual({
      sessionClosed: false,
      sessionDestroyed: false,
    });
  } finally {
    releaseHeldResponse.resolve();
    h2.close();
    idle.destroy();
    busy.destroy();
    server.close();
  }
});

it("Http2SecureServer#closeIdleConnections() without allowHTTP1 is a no-op that leaves sessions alone", async () => {
  const server = http2.createSecureServer(TLS_CERT, (req, res) => res.end("ok"));
  const serverSessionPromise = new Promise(resolve => server.once("session", resolve));
  await new Promise(resolve => server.listen(0, resolve));
  const client = http2.connect(`https://localhost:${server.address().port}`, TLS_OPTIONS);
  try {
    const serverSession = await serverSessionPromise;
    expect(server.closeIdleConnections()).toBeUndefined();
    expect({ closed: serverSession.closed, destroyed: serverSession.destroyed, listening: server.listening }).toEqual({
      closed: false,
      destroyed: false,
      listening: true,
    });
    expect(await requestOverSession(client, "/")).toBe("ok");
  } finally {
    client.close();
    server.close();
  }
});

// Node's Http2SecureServer#close() runs httpServerPreClose, which calls the server's own
// closeIdleConnections(), and only does so for an allowHTTP1 server.
it("Http2SecureServer#close() calls closeIdleConnections() exactly when allowHTTP1 is enabled", async () => {
  const calls = {};
  for (const allowHTTP1 of [true, false]) {
    const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1 });
    await new Promise(resolve => server.listen(0, resolve));
    server.closeIdleConnections = mock(() => {});
    await new Promise(resolve => server.close(resolve));
    calls[`allowHTTP1: ${allowHTTP1}`] = server.closeIdleConnections.mock.calls;
  }
  expect(calls).toEqual({ "allowHTTP1: true": [[]], "allowHTTP1: false": [] });
});

// close() destroys an allowHTTP1 connection that sent nothing or is between requests, like Node.
it("Http2SecureServer#close() keeps an allowHTTP1 connection open after a partial request head", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) =>
    res.end(`served ${req.url}`),
  );
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  const clients = [];
  async function connect() {
    const accepted = new Promise(resolve => server.once("secureConnection", resolve));
    const client = await connectOverHttp1(port);
    clients.push(client);
    const closed = new Promise(resolve => client.once("close", resolve));
    return { client, closed, serverSocket: await accepted };
  }
  try {
    const fresh = await connect();
    const partial = await connect();
    const done = await connect();
    const partialHeadArrived = new Promise((resolve, reject) => {
      partial.serverSocket.once("data", resolve);
      partial.serverSocket.once("close", () => reject(new Error("the server closed the connection first")));
    });
    partial.client.write("GET /partial HTTP/1.1\r\nHost: localhost\r\n");
    await partialHeadArrived;
    const doneResponse = readHttp1Response(done.client);
    done.client.write("GET /done HTTP/1.1\r\nHost: localhost\r\n\r\n");
    expect(await doneResponse).toEqual({ statusLine: "HTTP/1.1 200 OK", body: "served /done" });

    const onServerClose = mock(() => {});
    server.once("close", onServerClose);
    const serverClosed = new Promise(resolve => server.once("close", resolve));
    server.close();
    expect({
      fresh: fresh.serverSocket.destroyed,
      partial: partial.serverSocket.destroyed,
      done: done.serverSocket.destroyed,
    }).toEqual({ fresh: true, partial: false, done: true });

    // One connection is still open, so the server can't have emitted 'close' yet.
    await Promise.all([fresh.closed, done.closed]);
    expect(onServerClose).not.toHaveBeenCalled();

    const partialResponse = readHttp1Response(partial.client);
    partial.client.write("Connection: close\r\n\r\n");
    expect(await partialResponse).toEqual({ statusLine: "HTTP/1.1 200 OK", body: "served /partial" });
    await serverClosed;
  } finally {
    for (const client of clients) client.destroy();
    if (server.listening) server.close();
  }
});

it("http2 allowHTTP1 fallback enforces maxRequestsPerSocket like http.Server", async () => {
  const served = [];
  const dropped = [];
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true }, (req, res) => {
    served.push([req.url, res.maxRequestsOnConnectionReached]);
    res.end("served");
  });
  // Like http.Server (and Node's Http2SecureServer), the limit is a property on the server.
  server.maxRequestsPerSocket = 1;
  server.on("dropRequest", (req, socket) => dropped.push([req.url, socket.encrypted === true]));
  await new Promise(resolve => server.listen(0, resolve));
  let socket;
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    socket = tls.connect(
      { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () => socket.write("GET /1 HTTP/1.1\r\nHost: localhost\r\n\r\n"),
    );
    const chunks = [];
    let sentSecond = false;
    socket.on("error", reject);
    socket.on("data", chunk => {
      chunks.push(chunk);
      if (!sentSecond && Buffer.concat(chunks).toString("latin1").endsWith("served")) {
        // The first response is complete; send the over-limit request. Its Connection: close
        // makes the server end the connection after answering it, which resolves the promise.
        sentSecond = true;
        socket.write("GET /2 HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
      }
    });
    socket.on("end", () => resolve(Buffer.concat(chunks).toString("latin1")));
    const raw = await promise;
    expect([...raw.matchAll(/HTTP\/1\.1 (\d+) /g)].map(match => match[1])).toEqual(["200", "503"]);
    // The first response is the one that reaches the limit, so it already advertises close.
    expect(raw.slice(0, raw.indexOf("\r\n\r\n") + 4)).toContain("\r\nConnection: close\r\n");
    expect(served).toEqual([["/1", true]]);
    expect(dropped).toEqual([["/2", true]]);
  } finally {
    socket?.destroy();
    server.close();
  }
});

it("http2 allowHTTP1 fallback answers an HTTP/1.1 request without a Host header with 400 unless requireHostHeader is false", async () => {
  async function statusWithoutHost(options) {
    const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true, ...options }, (req, res) => res.end("ok"));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const { promise, resolve, reject } = Promise.withResolvers();
      const socket = tls.connect(
        { host: "127.0.0.1", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
        () => socket.write("GET / HTTP/1.1\r\nConnection: close\r\n\r\n"),
      );
      const chunks = [];
      socket.on("error", reject);
      socket.on("data", chunk => chunks.push(chunk));
      socket.on("end", () => resolve(Buffer.concat(chunks).toString()));
      const raw = await promise;
      return { server: server.requireHostHeader, status: raw.slice(0, raw.indexOf("\r\n")) };
    } finally {
      server.close();
    }
  }
  expect(
    await Promise.all([
      statusWithoutHost({}),
      statusWithoutHost({ requireHostHeader: false }),
      statusWithoutHost({ http1Options: { requireHostHeader: false } }),
    ]),
  ).toEqual([
    { server: true, status: "HTTP/1.1 400 Bad Request" },
    { server: false, status: "HTTP/1.1 200 OK" },
    { server: false, status: "HTTP/1.1 200 OK" },
  ]);
  expect(() => http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true, requireHostHeader: 1 })).toThrow(
    expect.objectContaining({
      code: "ERR_INVALID_ARG_TYPE",
      message: 'The "options.requireHostHeader" property must be of type boolean. Received type number (1)',
    }),
  );
});

it.each([
  [{ keepAliveTimeout: "abc" }, "ERR_INVALID_ARG_TYPE"],
  [{ keepAliveTimeout: "" }, "ERR_INVALID_ARG_TYPE"],
  [{ keepAliveTimeout: "-1" }, "ERR_OUT_OF_RANGE"],
  [{ keepAliveTimeout: 1.5 }, "ERR_OUT_OF_RANGE"],
  [{ headersTimeout: -1 }, "ERR_OUT_OF_RANGE"],
  [{ headersTimeout: 2000, requestTimeout: 1000 }, "ERR_OUT_OF_RANGE"],
  [{ http1Options: { maxHeaderSize: {} } }, "ERR_INVALID_ARG_TYPE"],
  [{ http1Options: { insecureHTTPParser: "false" } }, "ERR_INVALID_ARG_TYPE"],
])(
  "http2 createSecureServer validates the HTTP/1 options %j only when allowHTTP1 is set, like http.createServer",
  (options, code) => {
    expect(() => http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true, ...options })).toThrow(
      expect.objectContaining({ code }),
    );
    http2.createSecureServer({ ...TLS_CERT, ...options });
  },
);

// Node throws ERR_INVALID_ARG_TYPE. Bun 1.4 started, so a server configured from process.env still does.
it("http2 createSecureServer with allowHTTP1 takes numeric strings for the HTTP/1 timeouts and sizes", () => {
  const server = http2.createSecureServer({
    ...TLS_CERT,
    allowHTTP1: true,
    keepAliveTimeout: "7000",
    keepAliveTimeoutBuffer: "500",
    headersTimeout: "8000",
    requestTimeout: "9000",
    connectionsCheckingInterval: "100",
    http1Options: { maxHeaderSize: "60000", insecureHTTPParser: 1 },
  });
  expect(server).toMatchObject({
    keepAliveTimeout: 7000,
    keepAliveTimeoutBuffer: 500,
    headersTimeout: 8000,
    requestTimeout: 9000,
    connectionsCheckingInterval: 100,
    maxHeaderSize: 60000,
    insecureHTTPParser: true,
  });
});

// Sends a request with two Authorization and two Cookie lines over a TLS connection that negotiated
// http/1.1 (the allowHTTP1 fallback) and returns what the handler saw, plus the option as stored on
// the server.
async function duplicateHeadersSeenOverAllowHTTP1(options) {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true, ...options }, (req, res) => {
    res.end(JSON.stringify({ authorization: req.headers.authorization, cookie: req.headers.cookie }));
  });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    const { promise, resolve, reject } = Promise.withResolvers();
    const socket = tls.connect(
      { host: "localhost", port: server.address().port, ca: TLS_CERT.cert, ALPNProtocols: ["http/1.1"] },
      () =>
        socket.write(
          "GET / HTTP/1.1\r\nHost: localhost\r\n" +
            "Authorization: one\r\nAuthorization: two\r\n" +
            "Cookie: a=1\r\nCookie: b=2\r\n" +
            "Connection: close\r\n\r\n",
        ),
    );
    const chunks = [];
    socket.on("error", reject);
    socket.on("data", chunk => chunks.push(chunk));
    socket.on("end", () => resolve(Buffer.concat(chunks).toString()));
    const raw = await promise;
    expect(raw).toStartWith("HTTP/1.1 200 OK\r\n");
    return { server: server.joinDuplicateHeaders, ...JSON.parse(raw.slice(raw.indexOf("\r\n\r\n") + 4)) };
  } finally {
    server.close();
  }
}

it("http2 allowHTTP1 fallback applies joinDuplicateHeaders from options or options.http1Options like Node", async () => {
  // Authorization is one of the headers Node keeps only the first value of unless the option is
  // set; Cookie is joined either way. Node reads the option through
  // storeHTTPOptions({ ...options, ...options.http1Options }), so http1Options takes precedence.
  const joined = { authorization: "one, two", cookie: "a=1; b=2" };
  const firstValueWins = { authorization: "one", cookie: "a=1; b=2" };
  expect(
    await Promise.all([
      duplicateHeadersSeenOverAllowHTTP1({ joinDuplicateHeaders: true }),
      duplicateHeadersSeenOverAllowHTTP1({ http1Options: { joinDuplicateHeaders: true } }),
      duplicateHeadersSeenOverAllowHTTP1({ joinDuplicateHeaders: true, http1Options: { joinDuplicateHeaders: false } }),
      duplicateHeadersSeenOverAllowHTTP1({ joinDuplicateHeaders: false }),
      duplicateHeadersSeenOverAllowHTTP1({}),
    ]),
  ).toEqual([
    { server: true, ...joined },
    { server: true, ...joined },
    { server: false, ...firstValueWins },
    { server: false, ...firstValueWins },
    { server: undefined, ...firstValueWins },
  ]);
});

it("http2 createSecureServer type-checks joinDuplicateHeaders only when allowHTTP1 is set, like Node", () => {
  for (const [options, received] of [
    [{ joinDuplicateHeaders: "yes" }, "type string ('yes')"],
    [{ http1Options: { joinDuplicateHeaders: 1 } }, "type number (1)"],
  ]) {
    expect(() => {
      http2.createSecureServer({ ...TLS_CERT, allowHTTP1: true, ...options });
    }).toThrow(
      expect.objectContaining({
        code: "ERR_INVALID_ARG_TYPE",
        message: `The "options.joinDuplicateHeaders" property must be of type boolean. Received ${received}`,
      }),
    );
    // Without allowHTTP1 there is no HTTP/1 side to configure: Node neither validates nor stores it.
    expect(Object.hasOwn(http2.createSecureServer({ ...TLS_CERT, ...options }), "joinDuplicateHeaders")).toBe(false);
  }
});

// close() must not depend on the peer sending a SETTINGS ACK — Node's kMaybeDestroy
// waits on nghttp2_session_want_write()/want_read(), which does not track outstanding
// ACKs. A server that never ACKs a client-sent SETTINGS must not stall close().
it("close() completes when the peer never ACKs an outstanding SETTINGS", async () => {
  // Raw-socket h2 server: preface handshake + ACK the initial SETTINGS, then
  // ignore any further SETTINGS frames (never ACK the second one).
  const server = net.createServer(socket => {
    let buf = Buffer.alloc(0);
    let ackedInitial = false;
    socket.on("data", chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (!ackedInitial && buf.length >= 24) {
        // Send server SETTINGS + ACK the client's initial SETTINGS.
        socket.write(Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0])); // empty SETTINGS
        socket.write(Buffer.from([0, 0, 0, 4, 1, 0, 0, 0, 0])); // SETTINGS ACK
        ackedInitial = true;
      }
      // Never ACK any subsequent SETTINGS.
    });
  });
  await new Promise(resolve => server.listen(0, resolve));
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  await new Promise(resolve => client.once("localSettings", resolve));
  client.settings({ enablePush: false }); // second SETTINGS the server will never ACK
  expect(client.pendingSettingsAck).toBeTrue();
  const closed = new Promise(resolve => client.on("close", resolve));
  client.close();
  await closed; // hangs before this fix
  server.close();
});

it("pendingSettingsAck stays true until every SETTINGS frame is acknowledged", async () => {
  const server = http2.createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    const seen = [];
    client.on("localSettings", () => seen.push(client.pendingSettingsAck));
    client.settings({ enablePush: false });
    while (seen.length < 2) await once(client, "localSettings");
    expect(seen).toEqual([true, false]);
  } finally {
    client.destroy();
    server.close();
  }
});

describe("session teardown", () => {
  const { NGHTTP2_NO_ERROR, NGHTTP2_INTERNAL_ERROR } = http2.constants;
  const SETTINGS = 4;
  const GOAWAY = 7;

  // [type] for each frame in `buf`, or [GOAWAY, errorCode].
  function parseFrames(buf) {
    const frames = [];
    let offset = buf.subarray(0, 3).toString("latin1") === "PRI" ? 24 : 0;
    while (offset + 9 <= buf.length) {
      const type = buf[offset + 3];
      frames.push(type === GOAWAY ? [type, buf.readUInt32BE(offset + 9 + 4)] : [type]);
      offset += 9 + buf.readUIntBE(offset, 3);
    }
    return frames;
  }

  it.each([
    ["server", "destroy()", undefined, NGHTTP2_NO_ERROR],
    ["server", "destroy(err)", new Error("boom"), NGHTTP2_INTERNAL_ERROR],
    ["client", "destroy()", undefined, NGHTTP2_NO_ERROR],
    ["client", "destroy(err)", new Error("boom"), NGHTTP2_INTERNAL_ERROR],
  ])("%s %s sends its GOAWAY over a Duplex transport", async (side, _, error, code) => {
    const [transport, peer] = duplexPair();
    const chunks = [];
    peer.on("data", chunk => chunks.push(chunk));
    const ended = once(peer, "end");
    if (side === "server") {
      const server = http2.createServer();
      server.on("session", session => {
        session.on("error", () => {});
        session.destroy(error);
      });
      server.emit("connection", transport);
    } else {
      const client = http2.connect("http://localhost", { createConnection: () => transport });
      client.on("error", () => {});
      await once(client, "connect");
      client.destroy(error);
    }
    await ended;
    expect(parseFrames(Buffer.concat(chunks))).toEqual([[SETTINGS], [GOAWAY, code]]);
  });

  it("destroy() ignores the peer's answer to its GOAWAY on a Duplex transport", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const http2 = require("node:http2");
        const { once } = require("node:events");
        const [clientSide, serverSide] = require("node:stream").duplexPair();
        const server = http2.createServer((req, res) => res.end());
        server.emit("connection", serverSide);
        const client = http2.connect("http://localhost", { createConnection: () => clientSide });
        once(client.request({ ":path": "/" }).resume(), "close").then(() => {
          let goaways = 0;
          client.on("goaway", () => goaways++);
          client.on("close", () => console.log(goaways));
          // The server answers the client's GOAWAY with its own, synchronously.
          client.destroy();
        });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "0\n", stderr: "" });
    expect(exitCode).toBe(0);
  });

  it("client session.closed is true after the server hangs up, false after destroy()", async () => {
    const server = net.createServer(socket => socket.end(Buffer.from([0, 0, 0, SETTINGS, 0, 0, 0, 0, 0])));
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const url = `http://127.0.0.1:${server.address().port}`;
      const hungUp = http2.connect(url);
      await once(hungUp, "close");
      expect({ closed: hungUp.closed, destroyed: hungUp.destroyed }).toEqual({ closed: true, destroyed: true });

      const destroyed = http2.connect(url);
      destroyed.destroy();
      await once(destroyed, "close");
      expect({ closed: destroyed.closed, destroyed: destroyed.destroyed }).toEqual({ closed: false, destroyed: true });
    } finally {
      server.close();
    }
  });

  it.each(["client", "server"])("%s session closes when its Duplex transport reaches EOF", async side => {
    const [clientSide, serverSide] = duplexPair();
    const server = http2.createServer();
    const accepted = Promise.all([once(server, "session"), once(server, "stream")]);
    server.emit("connection", serverSide);
    const client = http2.connect("http://localhost", { createConnection: () => clientSide });
    const req = client.request({ ":path": "/" });
    const [[session], [stream]] = await accepted;
    const closed = Promise.all([req, stream, client, session].map(emitter => once(emitter, "close")));
    (side === "client" ? serverSide : clientSide).end();
    await closed;
    expect({
      rstCodes: [req.rstCode, stream.rstCode],
      transportsDestroyed: [clientSide.destroyed, serverSide.destroyed],
    }).toEqual({
      rstCodes: [http2.constants.NGHTTP2_CANCEL, http2.constants.NGHTTP2_CANCEL],
      transportsDestroyed: [true, true],
    });
  });

  it("connect() closes the socket it opened when the settings are invalid", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const http2 = require("node:http2");
        const server = require("node:net").createServer(socket => socket.resume());
        server.listen(0, "127.0.0.1", () => {
          // Only an open connection can keep the process alive.
          server.unref();
          try {
            http2.connect("http://127.0.0.1:" + server.address().port, { settings: { initialWindowSize: -1 } });
          } catch (e) {
            console.log(e.code);
          }
        });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "ERR_HTTP2_INVALID_SETTING_VALUE\n", stderr: "" });
    expect(exitCode).toBe(0);
  });

  it("connect() still calls its listener for a session destroyed while connecting", async () => {
    const server = net.createServer(socket => socket.resume());
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const { promise, resolve } = Promise.withResolvers();
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`, resolve);
      client.destroy();
      expect(await promise).toBe(client);
    } finally {
      server.close();
    }
  });

  it("connect() adds its listener as a one-time 'connect' listener", async () => {
    const server = net.createServer(socket => socket.resume());
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { promise, resolve } = Promise.withResolvers();
    const listener = (...args) => resolve(args);
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`, listener);
    try {
      expect(client.listeners("connect")).toEqual([listener]);
      const [session, socket] = await promise;
      expect(session).toBe(client);
      expect(socket).toBeInstanceOf(net.Socket);
      expect(client.listeners("connect")).toEqual([]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("a connect() listener that throws doesn't destroy the session", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const http2 = require("node:http2");
        const server = http2.createServer((req, res) => res.end());
        server.listen(0, "127.0.0.1", () => {
          const client = http2.connect("http://127.0.0.1:" + server.address().port, () => {
            throw new Error("boom");
          });
          client.on("close", () => server.close());
          process.on("uncaughtException", err => {
            console.log("uncaughtException", err.message);
            const req = client.request({ ":path": "/" }).resume();
            req.on("response", headers => console.log(headers[":status"]));
            req.on("close", () => client.close());
          });
        });`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: "uncaughtException boom\n200\n", stderr: "" });
    expect(exitCode).toBe(0);
  });

  it.each(["the connect() listener", "a 'connect' listener", "a socket 'connect' listener"])(
    "a request made while connecting isn't sent when %s destroys the session",
    async where => {
      let streams = 0;
      const server = http2.createServer();
      server.on("stream", () => streams++);
      await once(server.listen(0, "127.0.0.1"), "listening");
      try {
        // Not once(): a reset that overtakes the client's GOAWAY is an 'error' of the server's session first, as in Node.
        const serverSessionClosed = new Promise(resolve =>
          server.on("session", session => session.on("close", resolve)),
        );
        const destroy = () => client.destroy();
        const client = http2.connect(
          `http://127.0.0.1:${server.address().port}`,
          where === "the connect() listener" ? destroy : undefined,
        );
        if (where === "a 'connect' listener") client.on("connect", destroy);
        if (where === "a socket 'connect' listener") client.socket.on("connect", destroy);
        const [error] = await once(client.request({ ":path": "/" }), "error");
        expect(error.code).toBe("ERR_HTTP2_STREAM_CANCEL");
        await serverSessionClosed;
        expect(streams).toBe(0);
      } finally {
        server.close();
      }
    },
  );

  it.each([
    ["session.destroy()", (client, req) => client.destroy(), NGHTTP2_INTERNAL_ERROR],
    ["session.destroy(7)", (client, req) => client.destroy(7), http2.constants.NGHTTP2_REFUSED_STREAM],
    ["req.close(5) then session.destroy()", (client, req) => (req.close(5), client.destroy()), 5],
  ])("%s gives a pending request Node's rstCode", async (_, teardown, rstCode) => {
    const server = net.createServer();
    await once(server.listen(0, "127.0.0.1"), "listening");
    try {
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
      client.on("error", () => {});
      const req = client.request({ ":path": "/" });
      expect(req.pending).toBe(true);
      const { promise: error, resolve } = Promise.withResolvers();
      req.on("error", resolve);
      const closed = new Promise(resolve => req.on("close", resolve));
      teardown(client, req);
      expect((await error).code).toBe("ERR_HTTP2_STREAM_CANCEL");
      await closed;
      expect(req.rstCode).toBe(rstCode);
    } finally {
      server.close();
    }
  });

  it("emits 'close' when a send() is the first to see the peer's reset", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        // No timer and no other handle, so nothing else wakes the event loop after the failed send.
        `const http2 = require("node:http2");
        const seen = { streamClosed: false, sessionClosed: false, errors: [] };
        const onError = err => {
          if (err.code !== "ECONNRESET") seen.errors.push(err.code);
        };
        let peer;
        const listener = Bun.listen({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open(socket) {
              peer = socket;
              listener.stop();
              socket.write(Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0])); // empty SETTINGS
            },
            data() {},
            error() {},
          },
        });
        const session = http2.connect("http://127.0.0.1:" + listener.port);
        session.on("error", onError);
        session.on("close", () => (seen.sessionClosed = true));
        session.on("remoteSettings", () =>
          setImmediate(() => {
            peer.terminate(); // closes with an RST
            const req = session.request({ ":path": "/" });
            req.on("error", onError);
            req.on("close", () => (seen.streamClosed = true));
            req.resume();
            req.end();
          }),
        );
        process.on("exit", () => console.log(JSON.stringify(seen)));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ seen: JSON.parse(stdout), stderr }).toEqual({
      seen: { streamClosed: true, sessionClosed: true, errors: [] },
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  it("delivers a response with trailers over a duplexPair() before the process exits", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        // An in-process pair owns no handle, so only queued ticks and frames keep the exchange going.
        `const http2 = require("node:http2");
        const { duplexPair } = require("node:stream");
        const events = [];
        process.on("exit", () => console.log(JSON.stringify(events)));
        const server = http2.createServer();
        server.on("stream", stream => {
          process.nextTick(() => {
            stream.respond({ ":status": 200 }, { waitForTrailers: true });
            stream.on("wantTrailers", () => process.nextTick(() => stream.sendTrailers({ "x-trailer": "1" })));
            stream.end("hello");
          });
        });
        const [clientSide, serverSide] = duplexPair();
        server.emit("connection", serverSide);
        const client = http2.connect("http://localhost", { createConnection: () => clientSide });
        const req = client.request({ ":path": "/" });
        req.setEncoding("utf8");
        let body = "";
        req.on("response", headers => events.push("response:" + headers[":status"]));
        req.on("data", chunk => (body += chunk));
        req.on("end", () => events.push("end:" + body));
        req.on("close", () => events.push("close"));`,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ events: JSON.parse(stdout), stderr }).toEqual({
      events: ["response:200", "end:hello", "close"],
      stderr: "",
    });
    expect(exitCode).toBe(0);
  });

  it("client session destroys a transport that emits 'error' without closing", async () => {
    const [transport, peer] = duplexPair();
    peer.resume();
    const client = http2.connect("http://localhost", { createConnection: () => transport });
    await once(client, "connect");
    const sessionError = once(client, "error");
    const closed = new Promise(resolve => transport.once("close", resolve));
    const error = new Error("transport failed");
    transport.emit("error", error);
    expect((await sessionError)[0]).toBe(error);
    await closed;
    expect(transport.destroyed).toBe(true);
  });

  it.each(["http", "https"])("server session.destroy() closes an %s connection the peer keeps open", async protocol => {
    const server = protocol === "https" ? http2.createSecureServer(TLS_CERT) : http2.createServer();
    await once(server.listen(0, "127.0.0.1"), "listening");
    const session = once(server, "session");
    const peer = net.connect({ port: server.address().port, host: "127.0.0.1", allowHalfOpen: true });
    try {
      const sawFin = once(peer, "end");
      if (protocol === "https") {
        // Stop feeding the TLS client after the handshake so it never answers the server's close_notify.
        let handshakeDone = false;
        const carrier = new Duplex({
          read() {},
          write(chunk, _encoding, callback) {
            peer.write(chunk, callback);
          },
        });
        peer.on("data", chunk => {
          if (!handshakeDone) carrier.push(chunk);
        });
        const peerTls = tls.connect({
          socket: carrier,
          ALPNProtocols: ["h2"],
          ...TLS_OPTIONS,
          servername: "localhost",
        });
        await once(peerTls, "secureConnect");
        handshakeDone = true;
      } else {
        peer.resume();
      }
      (await session)[0].destroy();
      await sawFin;
      // Calls back once every connection has closed.
      await new Promise(resolve => server.close(resolve));
    } finally {
      peer.destroy();
    }
  });

  it.each([
    ["an http connection", "http", net.connect],
    ["an unanswered TLS handshake", "https", tls.connect],
  ])("client session.destroy() closes %s the server keeps open", async (_, protocol, dial) => {
    const server = net.createServer({ allowHalfOpen: true });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address();
    const accepted = once(server, "connection");
    let socket;
    const client = http2.connect(`${protocol}://127.0.0.1:${port}`, {
      createConnection: () => (socket = dial({ port, host: "127.0.0.1", ALPNProtocols: ["h2"], ...TLS_OPTIONS })),
    });
    const [peer] = await accepted;
    try {
      // The client preface, or the ClientHello.
      await once(peer, "data");
      const closed = once(socket, "close");
      client.destroy();
      await closed;
      expect(socket.destroyed).toBe(true);
    } finally {
      peer.destroy();
      server.close();
    }
  });

  it.each([
    ["client", "its session is destroyed", client => client.destroy()],
    ["server", "the client disconnects", client => client.destroy()],
    ["server", "the client sends a GOAWAY with an error code", client => client.destroy(NGHTTP2_INTERNAL_ERROR)],
  ])("a %s stream blocked on flow control doesn't emit 'drain' when %s", async (side, _, teardown) => {
    const server = http2.createServer();
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("error", () => {});
    try {
      const req = client.request({ ":path": "/", ":method": "POST" });
      req.on("error", () => {});
      const [stream] = await once(server, "stream");
      stream.on("error", () => {});
      stream.respond({ ":status": 200 });
      const writer = side === "client" ? req : stream;
      let drains = 0;
      writer.on("drain", () => drains++);
      // The other side never reads, so most of this stays queued behind the flow-control window.
      expect(writer.write(Buffer.alloc(1024 * 1024))).toBe(false);
      const closed = new Promise(resolve => writer.on("close", () => setImmediate(resolve)));
      teardown(client);
      await closed;
      expect(drains).toBe(0);
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("client session.close() finishes when a GOAWAY with an error code answers it", async () => {
    let peer;
    const server = net.createServer(socket => {
      peer = socket;
      socket.on("error", () => {});
      socket.write(new http2utils.SettingsFrame().data);
      const received = [];
      socket.on("data", chunk => {
        received.push(chunk);
        const bytes = Buffer.concat(received).subarray(http2utils.kClientMagic.length);
        for (let at = 0; at + 9 <= bytes.length; at += 9 + bytes.readUIntBE(at, 3)) {
          if (bytes[at + 3] !== 7) continue;
          // GOAWAY(INTERNAL_ERROR). The connection stays open.
          socket.write(Buffer.concat([new http2utils.Frame(8, 7, 0, 0).data, Buffer.from([0, 0, 0, 0, 0, 0, 0, 2])]));
          socket.removeAllListeners("data").resume();
          return;
        }
      });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const errors = [];
      client.on("error", err => errors.push(err.code));
      await once(client, "connect");
      const sawGoaway = once(client, "goaway");
      const closed = once(client, "close");
      client.close();
      await sawGoaway;
      await closed;
      expect({ destroyed: client.destroyed, errors }).toEqual({ destroyed: true, errors: [] });
    } finally {
      client.destroy();
      peer?.destroy();
      server.close();
    }
  });

  it("a response that waits for trailers doesn't emit 'wantTrailers' when the connection closes", async () => {
    const server = http2.createServer();
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = net.connect(server.address().port, "127.0.0.1");
    const client = http2.connect("http://127.0.0.1", { createConnection: () => socket });
    client.on("error", () => {});
    try {
      const req = client.request({ ":path": "/", ":method": "POST" });
      req.on("error", () => {});
      const [stream] = await once(server, "stream");
      const events = [];
      for (const name of ["aborted", "wantTrailers", "finish", "error"]) stream.on(name, () => events.push(name));
      stream.respond({ ":status": 200 }, { waitForTrailers: true });
      stream.write("partial");
      await once(req, "data");
      const closed = once(stream, "close");
      socket.end();
      await closed;
      expect(events).toEqual(["aborted", "finish"]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  describe("a stream's 'aborted' listener", () => {
    const refused = "ERR_HTTP2_INVALID_SESSION";
    const attempt = call => {
      try {
        call();
        return "accepted";
      } catch (err) {
        return err.code;
      }
    };
    const callSession = session => ({
      ping: attempt(() => session.ping(() => {})),
      settings: attempt(() => session.settings({})),
      goaway: attempt(() => session.goaway()),
      setLocalWindowSize: attempt(() => session.setLocalWindowSize(70000)),
    });
    const look = (session, stream) => ({
      destroyed: session.destroyed,
      hasSession: stream.session === session,
      remoteAddress: typeof session.socket.remoteAddress,
      ...callSession(session),
    });

    // An open stream on both ends, and the sockets under the two sessions.
    async function openStream(settings) {
      const server = http2.createServer({ settings });
      server.on("sessionError", () => {});
      await once(server.listen(0, "127.0.0.1"), "listening");
      const { port } = server.address();
      const accepted = once(server, "connection");
      const clientSocket = net.connect(port, "127.0.0.1");
      const client = http2.connect(`http://127.0.0.1:${port}`, { createConnection: () => clientSocket });
      client.on("error", () => {});
      const req = client.request({ ":path": "/", ":method": "POST" });
      req.on("error", () => {});
      const [stream] = await once(server, "stream");
      stream.on("error", () => {});
      stream.session.on("error", () => {});
      stream.respond({ ":status": 200 });
      await once(req, "response");
      return { server, client, req, stream, clientSocket, serverSocket: (await accepted)[0] };
    }

    it.each([
      ["client", "session.destroy()", ({ client }) => client.destroy()],
      ["client", "session.destroy(err)", ({ client }) => client.destroy(new Error("boom"))],
      ["client", "a GOAWAY with an error code", ({ stream }) => stream.session.goaway(NGHTTP2_INTERNAL_ERROR, 1)],
      [
        "client",
        "a GOAWAY with an error code and a lower id",
        ({ stream }) => stream.session.goaway(NGHTTP2_INTERNAL_ERROR, 0),
      ],
      ["server", "session.destroy()", ({ stream }) => stream.session.destroy()],
      ["server", "session.destroy(err)", ({ stream }) => stream.session.destroy(new Error("boom"))],
      ["server", "a GOAWAY with an error code", ({ client }) => client.goaway(NGHTTP2_INTERNAL_ERROR)],
    ])("sees a destroyed %s session during %s", async (side, _, teardown) => {
      const pair = await openStream();
      try {
        const stream = side === "client" ? pair.req : pair.stream;
        const session = stream.session;
        const seen = Promise.withResolvers();
        stream.on("aborted", () => seen.resolve(look(session, stream)));
        teardown(pair);
        expect(await seen.promise).toEqual({
          destroyed: true,
          hasSession: true,
          remoteAddress: "string",
          ping: refused,
          settings: refused,
          goaway: refused,
          setLocalWindowSize: refused,
        });
      } finally {
        pair.client.destroy();
        pair.server.close();
      }
    });

    it("sees a destroyed client session on a request that waits for a stream slot", async () => {
      const pair = await openStream({ maxConcurrentStreams: 1 });
      try {
        const queued = pair.client.request({ ":path": "/", ":method": "POST" });
        queued.on("error", () => {});
        expect(queued.pending).toBe(true);
        const seen = Promise.withResolvers();
        queued.on("aborted", () => seen.resolve(pair.client.destroyed));
        pair.client.destroy();
        expect(await seen.promise).toBe(true);
      } finally {
        pair.client.destroy();
        pair.server.close();
      }
    });

    // Like Node, which closes the streams before it marks the session.
    it.each([
      ["client", "an open stream", false],
      ["client", "a request that waits for a stream slot", true],
      ["server", "an open stream", false],
    ])("sees a live %s session on %s when the connection closes", async (side, _, queue) => {
      const pair = await openStream({ maxConcurrentStreams: 1 });
      try {
        let stream = side === "client" ? pair.req : pair.stream;
        const session = stream.session;
        if (queue) {
          stream = pair.client.request({ ":path": "/", ":method": "POST" });
          stream.on("error", () => {});
        }
        const seen = Promise.withResolvers();
        stream.on("aborted", () =>
          seen.resolve({ destroyed: session.destroyed, hasSession: stream.session === session }),
        );
        (side === "client" ? pair.serverSocket : pair.clientSocket).end();
        expect(await seen.promise).toEqual({ destroyed: false, hasSession: true });
      } finally {
        pair.client.destroy();
        pair.server.close();
      }
    });

    it.each(["client", "server"])(
      "reads the state of a stream that %s session.destroy() hasn't reached yet",
      async side => {
        const server = http2.createServer();
        server.on("sessionError", () => {});
        const streams = [];
        server.on("stream", stream => {
          stream.on("error", () => {});
          stream.respond({ ":status": 200 });
          stream.write("x");
          streams.push(stream);
        });
        await once(server.listen(0, "127.0.0.1"), "listening");
        const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
        client.on("error", () => {});
        try {
          const requests = [0, 1].map(() => client.request({ ":path": "/", ":method": "POST" }).on("error", () => {}));
          await Promise.all(requests.map(request => once(request, "data")));
          const open = side === "client" ? requests : streams;
          const hasState = stream => Object.keys(stream.state).length > 0;
          const seen = [];
          open.forEach((stream, i) => {
            const other = open[1 - i];
            stream.on("aborted", () =>
              seen.push({ otherDestroyed: other.destroyed, other: hasState(other), own: hasState(stream) }),
            );
          });
          // once() would reject with the error that a cancelled request emits first.
          const closed = Promise.all(open.map(stream => new Promise(resolve => stream.on("close", resolve))));
          open[0].session.destroy();
          await closed;
          expect(seen).toEqual([
            { otherDestroyed: false, other: true, own: false },
            { otherDestroyed: true, other: false, own: false },
          ]);
        } finally {
          client.destroy();
          server.close();
        }
      },
    );

    // The types of the frames in `bytes`, from the first GOAWAY (7) on.
    function frameTypesFromGoaway(bytes) {
      const types = [];
      for (let at = 0; at + 9 <= bytes.length; at += 9 + bytes.readUIntBE(at, 3)) types.push(bytes[at + 3]);
      return types.slice(types.indexOf(7));
    }

    it("can't put a frame behind the GOAWAY of client session.destroy()", async () => {
      const received = [];
      const sawRequest = Promise.withResolvers();
      const closed = Promise.withResolvers();
      const server = net.createServer(socket => {
        socket.write(new http2utils.SettingsFrame().data);
        socket.on("data", chunk => {
          received.push(chunk);
          // The preface, SETTINGS and HEADERS (1).
          const bytes = Buffer.concat(received).subarray(http2utils.kClientMagic.length);
          for (let at = 0; at + 9 <= bytes.length; at += 9 + bytes.readUIntBE(at, 3)) {
            if (bytes[at + 3] === 1) sawRequest.resolve();
          }
        });
        socket.on("error", () => {});
        socket.on("close", closed.resolve);
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
      try {
        client.on("error", () => {});
        const req = client.request({ ":path": "/", ":method": "POST" });
        req.on("error", () => {});
        await sawRequest.promise;
        req.on("aborted", () => callSession(client));
        client.destroy();
        await closed.promise;
        expect(frameTypesFromGoaway(Buffer.concat(received).subarray(http2utils.kClientMagic.length))).toEqual([7]);
      } finally {
        client.destroy();
        server.close();
      }
    });

    it("can't put a frame behind the GOAWAY of server session.destroy()", async () => {
      const server = http2.createServer();
      server.on("stream", stream => {
        const { session } = stream;
        stream.on("error", () => {});
        stream.on("aborted", () => callSession(session));
        session.destroy();
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const socket = net.connect(server.address().port, "127.0.0.1");
      try {
        const received = [];
        socket.on("data", chunk => received.push(chunk));
        socket.on("error", () => {});
        // :method POST, :scheme http and :path / from the static table, then a literal :authority.
        const requestBlock = Buffer.concat([Buffer.from([0x83, 0x86, 0x84, 0x01, 0x09]), Buffer.from("localhost")]);
        socket.write(
          Buffer.concat([
            http2utils.kClientMagic,
            new http2utils.SettingsFrame().data,
            new http2utils.HeadersFrame(1, requestBlock, 0, true).data,
          ]),
        );
        await once(socket, "close");
        expect(frameTypesFromGoaway(Buffer.concat(received))).toEqual([7]);
      } finally {
        socket.destroy();
        server.close();
      }
    });
  });

  it("server session.close() completes when another request arrives after its GOAWAY", async () => {
    // :method GET, :scheme http and :path / from the static table, then a literal :authority.
    const requestBlock = Buffer.concat([Buffer.from([0x82, 0x86, 0x84, 0x01, 0x09]), Buffer.from("localhost")]);
    const served = [];
    const server = http2.createServer();
    server.on("stream", stream => {
      served.push(stream.id);
      stream.session.close();
      stream.respond({ ":status": 200 });
      // Stays open until the session has read the second request, which is in the same packet.
      setImmediate(() => stream.end());
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = net.connect(server.address().port, "127.0.0.1");
    try {
      socket.write(
        Buffer.concat([
          http2utils.kClientMagic,
          new http2utils.SettingsFrame().data,
          new http2utils.SettingsFrame(true).data,
          new http2utils.HeadersFrame(1, requestBlock, 0, true, true).data,
          new http2utils.HeadersFrame(3, requestBlock, 0, true, true).data,
        ]),
      );
      // The server hangs up once the session has closed.
      await socket.toArray();
      expect(served).toEqual([1]);
    } finally {
      socket.destroy();
      server.close();
    }
  });

  it.each([
    ["session.close()", "http", stream => stream.session.close()],
    ["session.close()", "https", stream => stream.session.close()],
    ["server.close()", "http", (stream, server) => server.close()],
  ])("%s delivers a response the %s socket hasn't taken yet", async (_, protocol, close) => {
    const body = Buffer.alloc(8 * 1024 * 1024, "a");
    const server = protocol === "https" ? http2.createSecureServer(TLS_CERT) : http2.createServer();
    server.on("stream", stream => {
      stream.respond({ ":status": 200 });
      stream.end(body);
      close(stream, server);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    // With a window larger than the body, the server frames all of it at once.
    const client = http2.connect(`${protocol}://127.0.0.1:${server.address().port}`, {
      ...TLS_OPTIONS,
      settings: { initialWindowSize: 2 ** 30 },
    });
    try {
      await once(client, "connect");
      client.setLocalWindowSize(2 ** 30);
      const req = client.request({ ":path": "/" });
      let received = 0;
      req.on("data", chunk => (received += chunk.length));
      await once(req, "close");
      expect(received).toBe(body.length);
    } finally {
      client.destroy();
      server.close();
    }
  });

  describe("a stream that closed with its data unread", () => {
    // Resolves once the peer has read everything `client` sent before, and `client` everything the peer answered.
    const roundTrip = client => new Promise(resolve => client.ping(resolve));

    async function unreadResponse() {
      const server = http2.createServer((req, res) => res.end("hello"));
      await once(server.listen(0, "127.0.0.1"), "listening");
      const accepted = once(server, "connection");
      const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
      client.on("error", () => {});
      const req = client.request({ ":path": "/" });
      await once(req, "response");
      await roundTrip(client);
      expect({ closed: req.closed, destroyed: req.destroyed }).toEqual({ closed: true, destroyed: false });
      const sessionClosed = new Promise(resolve => client.on("close", resolve));
      return { server, client, req, stream: req, body: "hello", peerSocket: (await accepted)[0], sessionClosed };
    }

    // `read` attaches the reader. A server discards the body of a request that has none.
    async function unreadRequest(read) {
      const server = http2.createServer();
      server.on("stream", stream => {
        read(stream);
        stream.respond({ ":status": 200 }, { endStream: true });
      });
      await once(server.listen(0, "127.0.0.1"), "listening");
      const { port } = server.address();
      const accepted = once(server, "stream");
      const peerSocket = net.connect(port, "127.0.0.1");
      const client = http2.connect(`http://127.0.0.1:${port}`, { createConnection: () => peerSocket });
      client.on("error", () => {});
      client.request({ ":path": "/", ":method": "POST" }).resume().end("unread");
      const [stream] = await accepted;
      await roundTrip(client);
      expect({ closed: stream.closed, destroyed: stream.destroyed }).toEqual({ closed: true, destroyed: false });
      const sessionClosed = new Promise(resolve => stream.session.on("close", resolve));
      return { server, client, stream, body: "unread", peerSocket, sessionClosed };
    }
    const pause = stream => stream.pause();
    const unreadStream = side => (side === "client" ? unreadResponse() : unreadRequest(pause));

    it.each([
      ["destroy()", undefined],
      ["destroy(err)", new Error("boom")],
    ])("is destroyed by client session.%s", async (_, error) => {
      const { server, client, req, sessionClosed } = await unreadResponse();
      try {
        const errors = [];
        req.on("error", err => errors.push(err));
        client.destroy(error);
        await sessionClosed;
        expect({ destroyed: req.destroyed, errors, rstCode: req.rstCode }).toEqual({
          destroyed: true,
          errors: error ? [error] : [],
          rstCode: NGHTTP2_NO_ERROR,
        });
      } finally {
        server.close();
      }
    });

    it("is destroyed by server session.destroy()", async () => {
      const { server, client, stream } = await unreadRequest(pause);
      try {
        stream.session.destroy();
        expect(stream.destroyed).toBe(true);
      } finally {
        client.destroy();
        server.close();
      }
    });

    it.each(["client", "server"])("is destroyed by %s session.destroy() right after session.close()", async side => {
      const { server, client, stream } = await unreadStream(side);
      try {
        const closed = once(stream, "close");
        stream.session.close();
        stream.session.destroy();
        expect(stream.destroyed).toBe(true);
        await closed;
      } finally {
        client.destroy();
        server.close();
      }
    });

    it.each([
      ["client", "ends", unreadResponse, socket => socket.end(), []],
      // It read one byte and has no reader since.
      ["server", "ends", () => unreadRequest(s => s.once("readable", () => s.read(1))), socket => socket.end(), []],
      ...(isLinux ? [["client", "is reset", unreadResponse, socket => socket.resetAndDestroy(), ["ECONNRESET"]]] : []),
    ])("is destroyed on the %s when the connection %s", async (_, __, setup, drop, errors) => {
      const { server, client, stream, peerSocket, sessionClosed } = await setup();
      try {
        const events = [];
        stream.on("error", err => events.push(err.code));
        stream.on("close", () => events.push("close"));
        drop(peerSocket);
        await sessionClosed;
        expect({ destroyed: stream.destroyed, events, rstCode: stream.rstCode }).toEqual({
          destroyed: true,
          events: [...errors, "close"],
          rstCode: NGHTTP2_NO_ERROR,
        });
      } finally {
        client.destroy();
        server.close();
      }
    });

    // Node destroys it and drops the data.
    it.each(["client", "server"])("stays readable for a paused %s reader when the connection ends", async side => {
      const { server, client, stream, body, peerSocket, sessionClosed } = await unreadStream(side);
      try {
        stream.pause();
        peerSocket.end();
        await sessionClosed;
        expect(stream.destroyed).toBe(false);
        const events = [];
        stream.setEncoding("utf8").on("data", chunk => events.push(chunk));
        stream.on("end", () => events.push("end"));
        stream.resume();
        await once(stream, "close");
        expect(events).toEqual([body, "end"]);
      } finally {
        client.destroy();
        server.close();
      }
    });

    it("stays readable after client session.close()", async () => {
      const { server, client, req, sessionClosed } = await unreadResponse();
      try {
        client.close();
        await sessionClosed;
        let body = "";
        req.setEncoding("utf8").on("data", chunk => (body += chunk));
        await once(req, "close");
        expect(body).toBe("hello");
      } finally {
        server.close();
      }
    });
  });

  it("session.state is {} after destroy()", async () => {
    const server = http2.createServer();
    await once(server.listen(0, "127.0.0.1"), "listening");
    const accepted = once(server, "session");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const [session] = await accepted;
      client.destroy();
      session.destroy();
      expect([client.state, session.state]).toEqual([{}, {}]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("server session.destroy() doesn't end an open response with END_STREAM", async () => {
    const server = http2.createServer();
    server.on("stream", stream => {
      stream.respond({ ":status": 200 });
      stream.write("partial");
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const session = once(server, "session");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const req = client.request({ ":path": "/" });
      await once(req, "data");
      // The client sees the connection end or get reset. Only a reset cancels the request with an error.
      const errors = [];
      req.on("error", err => errors.push(err.code));
      const closed = new Promise(resolve => req.on("close", resolve));
      (await session)[0].destroy();
      await closed;
      expect(req.rstCode).toBe(http2.constants.NGHTTP2_CANCEL);
      expect(errors.filter(code => code !== "ERR_HTTP2_STREAM_CANCEL")).toEqual([]);
    } finally {
      client.destroy();
      server.close();
    }
  });
});

// A pull-mode consumer (pause() then on('readable')/read()) must reopen the receive
// window via _read(): the 'resume' event never fires on that path, so without _read()
// clearing the paused gate the peer stalls at the initial ~64KB stream window.
it("Http2Stream pull-mode read() after pause() replenishes the receive window", async () => {
  const PAYLOAD = 200_000; // > 65535 initial stream window
  const server = http2.createServer();
  const { promise, resolve, reject } = Promise.withResolvers();
  server.on("stream", stream => {
    // Server-side stream already has an id, so pause() reaches setStreamReading().
    stream.pause();
    let received = 0;
    stream.on("readable", () => {
      let c;
      while ((c = stream.read()) !== null) received += c.length;
    });
    stream.on("end", () => {
      stream.respond({ ":status": 200 });
      stream.end();
      resolve(received);
    });
    stream.on("error", reject);
  });
  await new Promise(r => server.listen(0, r));
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    client.on("error", reject);
    const req = client.request({ ":path": "/", ":method": "POST" });
    req.on("error", reject);
    req.end(Buffer.alloc(PAYLOAD, "x"));
    const received = await promise;
    expect(received).toBe(PAYLOAD);
  } finally {
    client.close();
    server.close();
  }
});

it("frames from the peer refresh the session's idle timer", async () => {
  const server = http2.createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    await once(client, "remoteSettings");
    client.setTimeout(60_000);
    const timer = Object.getOwnPropertySymbols(client)
      .map(key => client[key])
      .find(value => typeof value?.refresh === "function");
    let refreshes = 0;
    const { refresh } = timer;
    timer.refresh = function () {
      refreshes++;
      return refresh.call(this);
    };
    // Resolves with the number of refresh() calls between `send()` and `event`.
    async function refreshesUntil(emitter, event, send) {
      const before = refreshes;
      const received = once(emitter, event);
      send();
      await received;
      return refreshes - before;
    }
    const req = client.request({ ":path": "/" });
    const [stream] = await once(server, "stream");
    expect({
      HEADERS: await refreshesUntil(req, "response", () => stream.respond({ ":status": 200 })),
      DATA: await refreshesUntil(req, "data", () => stream.write("a")),
      PING: await refreshesUntil(client, "ping", () => stream.session.ping(() => {})),
      SETTINGS: await refreshesUntil(client, "remoteSettings", () => stream.session.settings({ maxFrameSize: 16385 })),
    }).toEqual({ HEADERS: 1, DATA: 1, PING: 1, SETTINGS: 1 });
  } finally {
    client.destroy();
    server.close();
  }
});

describe("Http2Stream.setTimeout()", () => {
  // "/" answers at once and "/idle" never answers.
  async function withClient(run) {
    const server = http2.createServer();
    server.on("stream", (stream, headers) => {
      stream.on("error", () => {});
      if (headers[":path"] === "/") stream.respond({ ":status": 200 }, { endStream: true });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      await run(client);
    } finally {
      client.destroy();
      server.close();
    }
  }

  it("drops the callback when the request finishes", async () => {
    await withClient(async client => {
      const onTimeout = mock();
      for (let i = 0; i < 3; i++) {
        const req = client.request({ ":path": "/" });
        req.setTimeout(60_000, onTimeout);
        req.resume();
        await once(req, "close");
        expect(req.listenerCount("timeout")).toBe(0);
      }
      expect(client.listenerCount("timeout")).toBe(0);
      client.setTimeout(1);
      await once(client, "timeout");
      expect(onTimeout).not.toHaveBeenCalled();
    });
  });

  it("fires on an idle stream and leaves the session's timer alone", async () => {
    await withClient(async client => {
      const onSessionTimeout = mock();
      client.on("timeout", onSessionTimeout);
      const req = client.request({ ":path": "/idle" });
      req.on("error", () => {});
      const { promise, resolve } = Promise.withResolvers();
      expect(req.setTimeout(1, resolve)).toBe(req);
      expect({ stream: req.timeout, session: client.timeout }).toEqual({ stream: 1, session: undefined });
      await promise;
      expect(onSessionTimeout).not.toHaveBeenCalled();
    });
  });

  it("a session timeout doesn't emit 'timeout' on open streams", async () => {
    await withClient(async client => {
      const onStreamTimeout = mock();
      const req = client.request({ ":path": "/idle" });
      req.on("error", () => {});
      req.on("timeout", onStreamTimeout);
      client.setTimeout(1);
      await once(client, "timeout");
      expect(onStreamTimeout).not.toHaveBeenCalled();
    });
  });

  it("a timeout of the socket under a session isn't the session's", async () => {
    const server = http2.createServer();
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const socket = net.connect(port, "127.0.0.1");
    const client = http2.connect(`http://127.0.0.1:${port}`, { createConnection: () => socket });
    try {
      const onSessionTimeout = mock();
      client.on("timeout", onSessionTimeout);
      await once(client, "connect");
      socket.setTimeout(1);
      await once(socket, "timeout");
      expect(onSessionTimeout).not.toHaveBeenCalled();
    } finally {
      client.destroy();
      server.close();
    }
  });
});

it("end(callback) on a GET request, which request() already ended, calls back asynchronously", async () => {
  const server = http2.createServer((req, res) => res.end("ok"));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    const req = client.request({ ":path": "/" });
    req.resume();
    const closed = once(req, "close");
    const finished = once(req, "finish");

    const first = Promise.withResolvers();
    let insideEnd = true;
    const returned = req.end(err => first.resolve({ sync: insideEnd, err }));
    insideEnd = false;
    await finished;
    const second = Promise.withResolvers();
    req.end(err => second.resolve(err?.code));
    const results = [await first.promise, await second.promise];
    // Assert after 'close', so a failure doesn't leave a request for the session teardown to cancel.
    await closed;

    expect(returned).toBe(req);
    expect(results).toEqual([{ sync: false, err: null }, "ERR_STREAM_ALREADY_FINISHED"]);
  } finally {
    client.close();
    server.close();
  }
});

// The raw client never sends WINDOW_UPDATE, so the PING is the first inbound frame after the write on B.
// A DATA frame that had to wait for a flush shows up after the PING ACK.
it("sends DATA on one stream while another stream's DATA waits for its own send window", async () => {
  const STREAM_WINDOW = 16384; // the connection window stays at the default 65535
  const server = http2.createServer();
  let socket;
  try {
    const serverStreams = [];
    server.on("stream", stream => {
      stream.on("error", () => {});
      if (serverStreams.push(stream) === 1) {
        stream.respond({ ":status": 200 });
        stream.write(Buffer.alloc(4 * STREAM_WINDOW, "a"));
      } else {
        stream.respond({ ":status": 200 }, { waitForTrailers: true });
      }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

    // HPACK: :method GET, :scheme http, :path /, :authority localhost
    const requestBlock = Buffer.concat([Buffer.from([0x82, 0x86, 0x84, 0x01, 9]), Buffer.from("localhost")]);
    const settings = http2.getPackedSettings({ initialWindowSize: STREAM_WINDOW });
    socket = net.connect(server.address().port, "127.0.0.1", () => {
      socket.write(http2utils.kClientMagic);
      socket.write(Buffer.concat([new http2utils.Frame(settings.length, 4, 0, 0).data, settings]));
      socket.write(new http2utils.HeadersFrame(1, requestBlock, 0, true, true).data); // A
      socket.write(new http2utils.HeadersFrame(3, requestBlock, 0, true, true).data); // B
    });

    const wireOrder = []; // B's DATA frames and PING ACKs
    let aBytes = 0;
    let bResponded = false;
    let closed;
    let progress = Promise.withResolvers();
    const notify = () => {
      progress.resolve();
      progress = Promise.withResolvers();
    };
    const until = async condition => {
      while (!condition()) {
        if (closed) throw closed;
        await progress.promise;
      }
    };
    socket.on("error", err => ((closed = err), notify()));
    socket.on("close", () => ((closed ??= new Error("the server closed the connection")), notify()));
    let received = Buffer.alloc(0);
    socket.on("data", chunk => {
      received = Buffer.concat([received, chunk]);
      while (received.length >= 9) {
        const length = received.readUIntBE(0, 3);
        if (received.length < 9 + length) break;
        const type = received[3];
        const endFlag = (received[4] & 1) !== 0; // END_STREAM on DATA, ACK on PING
        const streamId = received.readUInt32BE(5) & 0x7fffffff;
        const payload = received.subarray(9, 9 + length).toString();
        received = received.subarray(9 + length);
        if (type === 0 && streamId === 1) aBytes += length;
        if (type === 1 && streamId === 3) bResponded = true;
        if (type === 0 && streamId === 3) wireOrder.push({ data: payload, endStream: endFlag });
        if (type === 6 && endFlag) wireOrder.push("PING ACK");
      }
      notify();
    });

    await until(() => aBytes === STREAM_WINDOW && bResponded);
    const b = serverStreams[1];
    b.write("hello from b");
    socket.write(new http2utils.PingFrame(false).data);
    await until(() => wireOrder.includes("PING ACK"));
    expect(wireOrder).toEqual([{ data: "hello from b", endStream: false }, "PING ACK"]);

    // sendTrailers({}) ends B with an empty DATA frame, which has its own branch in the writer.
    const wantTrailers = new Promise(resolve => b.once("wantTrailers", resolve));
    b.end();
    await wantTrailers;
    b.sendTrailers({});
    await until(() => wireOrder.length === 3);
    expect(wireOrder[2]).toEqual({ data: "", endStream: true });
    expect(aBytes).toBe(STREAM_WINDOW);
  } finally {
    socket?.destroy();
    server.close();
  }
});

// The outbound cork buffer is thread-local across every Http2Session. Interleaving
// respond()/write() across two sessions used to let the second session's corked
// HEADERS be prepended to the first session's multi-frame DATA batch and sent to
// the wrong peer: one client saw a foreign HEADERS frame, the other never saw its
// own (test/js/web/fetch/fetch-backpressure.test.ts went intermittently red on
// Windows CI once #32488 widened the interleaving window).
it("http2 server sends each session's frames to its own peer under interleaved respond()/write()", async () => {
  const BIG = Buffer.alloc(64 * 1024, 65);
  const N = 10;
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: false });
  const streams = [];
  const bothStreams = Promise.withResolvers();
  server.on("error", bothStreams.reject);
  server.on("stream", stream => {
    stream.on("error", () => {});
    streams.push(stream);
    if (streams.length === 2) bothStreams.resolve();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const results = Promise.all(
      [0, 1].map(
        i =>
          new Promise(resolve => {
            let total = 0;
            let status;
            const fail = e => {
              bothStreams.reject(e);
              resolve({ i, status, total, err: String(e) });
            };
            const client = http2.connect(`https://127.0.0.1:${server.address().port}`, TLS_OPTIONS);
            client.on("error", fail);
            const req = client.request({ ":path": "/" });
            req.on("response", h => (status = h[":status"]));
            req.on("data", c => (total += c.length));
            req.on("end", () => {
              client.close();
              resolve({ i, status, total });
            });
            req.on("error", fail);
            req.end();
          }),
      ),
    );
    await bothStreams.promise;
    // A.respond() corks A's HEADERS; B.respond() force-uncorks A (to A's socket)
    // then corks B's HEADERS. A.write(64KB) takes the multi-frame DATA path,
    // which drains the thread-local cork: without the ownership check it pulls
    // B's HEADERS into A's batch.
    streams[0].respond({ ":status": 200 });
    streams[1].respond({ ":status": 200 });
    for (let k = 0; k < N; k++) {
      streams[0].write(BIG);
      streams[1].write(BIG);
    }
    streams[0].end();
    streams[1].end();
    expect(await results).toEqual([
      { i: 0, status: 200, total: BIG.length * N },
      { i: 1, status: 200, total: BIG.length * N },
    ]);
  } finally {
    server.close();
  }
});

describe("frames written while another session's transport hands over the cork", () => {
  // `other` has a frame corked, so the next write of any session runs its transport's write(), which calls `nested`.
  async function withHandover(run) {
    const server = http2.createServer();
    await once(server.listen(0, "127.0.0.1"), "listening");
    const connect = () => http2.connect(`http://127.0.0.1:${server.address().port}`);
    let nested;
    const transport = new Duplex({
      read() {},
      write(chunk, encoding, callback) {
        const call = nested;
        nested = undefined;
        call?.();
        callback();
      },
    });
    const sessions = [connect(), connect(), http2.connect("http://localhost", { createConnection: () => transport })];
    const [client, third, other] = sessions;
    try {
      await Promise.all([once(client, "remoteSettings"), once(third, "remoteSettings"), once(other, "connect")]);
      await run({
        server,
        client,
        third,
        arm(call) {
          other.ping(() => {});
          nested = call;
        },
      });
      expect(nested).toBeUndefined();
    } finally {
      for (const session of sessions) session.destroy();
      server.close();
    }
  }
  const echo = (stream, headers) => stream.respond({ "x-echo": headers["x-name"] }, { endStream: true });
  // Not a GET, whose end() flushes the cork.
  const post = (session, name) => once(session.request({ ":method": "POST", "x-name": name }), "response");
  const echoed = async responses => (await Promise.all(responses)).map(([headers]) => headers["x-echo"]);

  it.each(["client", "third"])("a request of the %s session goes out", which =>
    withHandover(async ctx => {
      ctx.server.on("stream", echo);
      const responses = [];
      ctx.arm(() => responses.push(post(ctx[which], "nested")));
      responses.push(post(ctx.client, "outer"));
      expect(await echoed(responses)).toEqual(["nested", "outer"]);
    }),
  );

  it("a queued request is submitted once", () =>
    withHandover(async ({ server, client, arm }) => {
      const names = [];
      server.on("stream", (stream, headers) => names.push(headers["x-name"]));
      client.request({ ":method": "POST", "x-name": "first" }).on("error", () => {});
      const [{ session }] = await once(server, "stream");
      session.settings({ maxConcurrentStreams: 1 });
      await once(client, "remoteSettings");
      const dropped = client.request({ ":method": "POST", "x-name": "dropped" });
      client.request({ ":method": "POST", "x-name": "last" }).on("error", () => {});
      client.once("remoteSettings", () => arm(() => dropped.destroy()));
      session.settings({ maxConcurrentStreams: 2 });
      await once(server, "stream");
      expect(names).toEqual(["first", "last"]);
    }));

  describe.each(["GET", "POST"])("a %s request", method => {
    const { NGHTTP2_CANCEL, NGHTTP2_INTERNAL_ERROR, NGHTTP2_PROTOCOL_ERROR, NGHTTP2_REFUSED_STREAM } = http2.constants;
    const mine = () => Object.assign(new Error(), { code: "MINE" });
    async function outcome(req) {
      const [err] = await once(req, "error");
      return { code: err.code, rstCode: req.rstCode, id: req.id, aborted: req.aborted };
    }
    const expected = (code, rstCode) => ({ code, rstCode, id: undefined, aborted: method === "POST" });

    it.each([
      ["close()", client => client.close(), "ERR_HTTP2_GOAWAY_SESSION", NGHTTP2_REFUSED_STREAM],
      ["destroy()", client => client.destroy(), "ERR_HTTP2_STREAM_CANCEL", NGHTTP2_CANCEL],
      ["destroy(err)", client => client.destroy(mine()), "MINE", NGHTTP2_INTERNAL_ERROR],
      ["destroy(err, code)", client => client.destroy(mine(), NGHTTP2_PROTOCOL_ERROR), "MINE", NGHTTP2_PROTOCOL_ERROR],
    ])("fails when its session gets %s", (_, end, code, rstCode) =>
      withHandover(async ({ client, arm }) => {
        client.on("error", () => {});
        arm(() => end(client));
        expect(await outcome(client.request({ ":method": method }))).toEqual(expected(code, rstCode));
      }),
    );

    it.each([0, 2])("is refused when its session reads GOAWAY(%d)", code =>
      withHandover(async ({ arm }) => {
        const [transport, peer] = duplexPair();
        const client = http2.connect("http://localhost", { createConnection: () => transport });
        try {
          client.on("error", () => {});
          await once(client, "connect");
          await Promise.all([once(client, "remoteSettings"), peer.resume().write(new http2utils.SettingsFrame().data)]);
          arm(() => transport.push(new http2utils.GoAwayFrame(code, 0).data));
          expect(await outcome(client.request({ ":method": method }))).toEqual(
            expected("ERR_HTTP2_GOAWAY_SESSION", NGHTTP2_REFUSED_STREAM),
          );
        } finally {
          client.destroy();
        }
      }),
    );

    it("of a destroyed session can be closed", () =>
      withHandover(async ({ client, arm }) => {
        arm(() => client.destroy());
        const req = client.request({ ":method": method }).on("error", () => {});
        await new Promise(resolve => req.close(NGHTTP2_PROTOCOL_ERROR, resolve));
        expect(req.rstCode).toBe(NGHTTP2_PROTOCOL_ERROR);
      }));
  });

  it("invalid headers still throw when the session closes", () =>
    withHandover(async ({ client, arm }) => {
      arm(() => client.close());
      expect(() => client.request({ "content-type": ["a", "b"] })).toThrow(
        expect.objectContaining({ code: "ERR_HTTP2_HEADER_SINGLE_VALUE" }),
      );
    }));

  it.each([undefined, "small"])("a request that is destroyed does not end(%j)", body =>
    withHandover(async ({ server, client, arm }) => {
      const req = client.request({ ":method": "POST" }).on("error", () => {});
      const [stream] = await once(server, "stream");
      const events = [];
      for (const name of ["data", "end"]) stream.on(name, () => events.push(name));
      const onSent = () => events.push("bodyChunkSent");
      dc.subscribe("http2.client.stream.bodyChunkSent", onSent);
      try {
        arm(() => req.destroy(new Error()));
        req.end(body);
        await once(stream, "error");
        expect(events).toEqual([]);
      } finally {
        dc.unsubscribe("http2.client.stream.bodyChunkSent", onSent);
      }
    }),
  );

  it("nothing is pushed on a session that closes", () =>
    withHandover(async ({ server, client, arm }) => {
      client.request().on("error", () => {});
      const [stream] = await once(server, "stream");
      arm(() => stream.session.close());
      const err = await new Promise(resolve => stream.pushStream({}, resolve));
      expect(err?.code).toBe("ERR_HTTP2_PUSH_DISABLED");
    }));

  it("a stream that responds meanwhile sends one response", () =>
    withHandover(async ({ server, client, arm }) => {
      const req = client.request();
      const [stream] = await once(server, "stream");
      arm(() => stream.end("nested"));
      stream.respond();
      expect(Buffer.concat(await req.toArray()).toString()).toBe("nested");
      await new Promise((resolve, reject) => client.ping(err => (err ? reject(err) : resolve())));
    }));

  // Each block adds a field to the HPACK table and then names it by index, so the peer has to decode the blocks in the order of their encoding.
  it.each([
    ["respond()", "response", (stream, fields) => stream.respond(fields)],
    ["additionalHeaders()", "headers", (stream, fields) => stream.additionalHeaders({ ":status": 103, ...fields })],
    ["sendTrailers()", "trailers", (stream, fields) => stream.sendTrailers(fields)],
    [
      "pushStream()",
      "stream",
      (stream, fields) => stream.pushStream(fields, (_, pushed) => pushed.on("error", () => {})),
    ],
  ])("%s keeps header blocks in order", (_, event, send) =>
    withHandover(async ({ server, client, arm }) => {
      const received = [];
      const done = Promise.withResolvers();
      const onBlock = headers => received.push(headers["x-name"]) === 2 && done.resolve();
      client.on("error", done.reject);
      client.on("stream", (pushed, headers) => onBlock(headers));
      const streams = [];
      for (let i = 0; i < 2; i++) {
        client.request().on(event, onBlock).on("error", done.reject).resume();
        const [stream] = await once(server, "stream");
        streams.push(stream.on("error", () => {}));
        if (event !== "trailers") continue;
        stream.respond({}, { waitForTrailers: true });
        await Promise.all([once(stream, "wantTrailers"), stream.end()]);
      }
      arm(() => send(streams[1], { "x-name": ["nested", "nested"] }));
      send(streams[0], { "x-name": ["outer", "outer"] });
      await done.promise;
      expect(received).toEqual(["nested, nested", "outer, outer"]);
    }),
  );
});

it.each([
  ["string", value => ({ "test-header": value })],
  ["array", value => ({ "test-header": ["short", value] })],
  ["raw list", value => ["test-header", value]],
])("fails the whole session when an outbound header block cannot be encoded (%s)", async (_, headers) => {
  // A header block the HPACK encoder cannot emit is a COMPRESSION_ERROR (9) against the
  // session in node, so the session and the in-flight request both see
  // ERR_HTTP2_SESSION_ERROR rather than a per-stream error.
  const server = http2.createServer();
  try {
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    const client = http2.connect(`http://localhost:${port}`, { maxSendHeaderBlockLength: 100000 });
    const sessionError = new Promise(resolve => client.on("error", resolve));
    const requestError = new Promise(resolve => {
      const req = client.request(headers(Buffer.alloc(90000, "A").toString()));
      req.on("error", resolve);
      req.end();
    });

    const [sessionErr, reqErr] = await Promise.all([sessionError, requestError]);
    expect(sessionErr.code).toBe("ERR_HTTP2_SESSION_ERROR");
    expect(sessionErr.message).toBe("Session closed with error code 9");
    expect(reqErr.code).toBe("ERR_HTTP2_SESSION_ERROR");
  } finally {
    server.close();
  }
});

it("delivers a session error from the event loop, not inside the call that detected it", async () => {
  // node surfaces session errors from the event loop, so the submit call that tripped one
  // still returns and its stream stays usable for the rest of the tick.
  const server = http2.createServer({ maxSendHeaderBlockLength: 100000 });
  try {
    const observed = {};
    const sessionError = new Promise(resolve => server.on("sessionError", resolve));
    server.on("stream", stream => {
      stream.on("error", () => {});
      stream.additionalHeaders({ "test-header": Buffer.alloc(90000, "A").toString() });
      observed.destroyedAfterSubmit = stream.destroyed;
      stream.respond();
      stream.end();
      observed.submitsReturned = true;
    });

    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    const client = http2.connect(`http://localhost:${port}`);
    client.on("error", () => {});
    const req = client.request();
    req.on("error", () => {});
    req.end();

    const err = await sessionError;
    expect(err.code).toBe("ERR_HTTP2_SESSION_ERROR");
    expect(err.message).toBe("Session closed with error code 9");
    expect(observed.destroyedAfterSubmit).toBe(false);
    expect(observed.submitsReturned).toBe(true);
    client.destroy();
  } finally {
    server.close();
  }
});

it("delivers the reserved push stream and fails the session when its headers cannot be encoded", async () => {
  // Verified against node v26.3.0: pushStream's callback still receives the reserved
  // stream (so the caller can attach handlers), and the session then dies with
  // COMPRESSION_ERROR (9); the callback never sees an error, the pushed stream's
  // 'error' listener receives the session error.
  const server = http2.createServer({ maxSendHeaderBlockLength: 100000 });
  try {
    const sessionError = new Promise(resolve => server.on("sessionError", resolve));
    const pushCallback = Promise.withResolvers();
    const pushStreamError = Promise.withResolvers();
    server.on("stream", stream => {
      stream.on("error", () => {});
      stream.pushStream({ ":path": "/pushed", "x-big": Buffer.alloc(90000, "A").toString() }, (err, push) => {
        pushCallback.resolve(err ?? null);
        if (push) {
          push.on("error", pushStreamError.resolve);
          push.on("close", () => pushStreamError.reject(new Error("pushed stream closed without an error")));
        } else {
          pushStreamError.reject(new Error("callback received no pushed stream"));
        }
      });
      stream.respond();
      stream.end("x");
    });
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    const client = http2.connect(`http://localhost:${port}`);
    client.on("error", () => {});
    const req = client.request();
    req.on("error", () => {});
    req.resume();
    req.end();

    const [cbErr, err, pushErr] = await Promise.all([pushCallback.promise, sessionError, pushStreamError.promise]);
    expect(cbErr).toBeNull();
    expect(err.code).toBe("ERR_HTTP2_SESSION_ERROR");
    expect(err.message).toBe("Session closed with error code 9");
    expect(pushErr.code).toBe("ERR_HTTP2_SESSION_ERROR");
    expect(pushErr.message).toBe("Session closed with error code 9");
    client.destroy();
  } finally {
    server.close();
  }
});

it.skipIf(!isLinux)("a send that the kernel refuses, and takes in the same turn, hides no session error", async () => {
  const { symbols: libc } = dlopen(libcPathForDlopen(), {
    close: { args: ["int"], returns: "int" },
    dup: { args: ["int"], returns: "int" },
    dup2: { args: ["int", "int"], returns: "int" },
    socket: { args: ["int", "int", "int"], returns: "int" },
  });
  const server = http2.createServer();
  const accepted = [];
  let client, neighbor;
  server.on("stream", stream => {
    stream.on("error", () => {});
    stream.respond();
    stream.end("ok");
  });
  server.on("session", session => {
    session.on("error", () => {});
    accepted.push(session);
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const socket = net.connect(port, "127.0.0.1");
    client = http2.connect(`http://127.0.0.1:${port}`, {
      createConnection: () => socket,
      maxSendHeaderBlockLength: 100000,
    });
    // What it writes takes the cork: the client sends what it has corked.
    neighbor = http2.connect(`http://127.0.0.1:${port}`);
    await Promise.all([client, neighbor].map(session => once(session, "remoteSettings")));
    await Promise.all([client, neighbor].map(session => new Promise(resolve => session.ping(resolve))));

    const sessionErrors = [];
    client.on("error", err => sessionErrors.push(`${err.code}: ${err.message}`));
    let closes = 0;
    const closed = new Promise(resolve => client.on("close", () => resolve(closes++)));
    const peer = accepted.find(session => session.socket.remotePort === socket.localPort);
    const goaways = [];
    peer.on("goaway", code => goaways.push(code));
    const peerClosed = new Promise(resolve => peer.on("close", resolve));
    const request = headers => {
      const errors = [];
      const req = client.request(headers);
      req.on("error", err => errors.push(err.code));
      req.resume();
      req.end();
      return new Promise(resolve => req.on("close", () => resolve(errors)));
    };

    const { fd } = socket._handle;
    const connection = libc.dup(fd);
    const unconnected = libc.socket(2 /* AF_INET */, 1 /* SOCK_STREAM */, 0);
    if (Math.min(fd, connection, unconnected) <= 2) throw new Error("no descriptors");
    // A send on a socket without a connection is EPIPE.
    libc.dup2(unconnected, fd);
    const encodable = request({ ":path": "/encodable" });
    neighbor.ping(() => {});
    libc.dup2(connection, fd);
    // A copy that outlives the socket would keep its connection open.
    libc.close(connection);
    libc.close(unconnected);
    const unencodable = request({ ":path": "/", "test-header": Buffer.alloc(90000, "A").toString() });
    client.ping(() => {});
    neighbor.ping(() => {});

    expect({ encodable: await encodable, unencodable: await unencodable, sessionErrors }).toEqual({
      // The peer refuses the long field, behind its answer to the first request.
      encodable: [],
      unencodable: ["ERR_HTTP2_SESSION_ERROR"],
      sessionErrors: ["ERR_HTTP2_SESSION_ERROR: Session closed with error code 9"],
    });
    await Promise.all([closed, peerClosed]);
    neighbor.close();
    // Calls back only once every session is closed.
    await new Promise(resolve => server.close(resolve));
    expect({ goaways, closes, sessionErrors: sessionErrors.length }).toEqual({
      goaways: [],
      closes: 1,
      sessionErrors: 1,
    });
  } finally {
    client?.destroy();
    neighbor?.destroy();
    server.close();
  }
});

it.skipIf(!isLinux)("a send that the kernel refuses hides no session error of a push in the same turn", async () => {
  const { symbols: libc } = dlopen(libcPathForDlopen(), {
    close: { args: ["int"], returns: "int" },
    dup: { args: ["int"], returns: "int" },
    dup2: { args: ["int", "int"], returns: "int" },
    socket: { args: ["int", "int", "int"], returns: "int" },
  });
  const server = http2.createServer({ maxSendHeaderBlockLength: 100000 });
  const sockets = [];
  const sessionErrors = [];
  const closed = Promise.withResolvers();
  let client, neighbor;
  server.on("connection", socket => sockets.push(socket));
  server.on("stream", stream => {
    const { session } = stream;
    stream.on("error", () => {});
    session.on("error", err => sessionErrors.push(`${err.code}: ${err.message}`));
    session.on("close", closed.resolve);
    const { fd } = sockets.find(socket => socket.remotePort === session.socket.remotePort)._handle;
    // Outside of the read, so that only the neighbor takes the cork.
    setImmediate(() => {
      const connection = libc.dup(fd);
      const unconnected = libc.socket(2 /* AF_INET */, 1 /* SOCK_STREAM */, 0);
      if (Math.min(fd, connection, unconnected) <= 2) return closed.reject(new Error("no descriptors"));
      libc.dup2(unconnected, fd);
      stream.respond();
      neighbor.ping(() => {});
      libc.dup2(connection, fd);
      libc.close(connection);
      libc.close(unconnected);
      stream.pushStream({ ":path": "/", "test-header": Buffer.alloc(90000, "A").toString() }, (err, pushed) =>
        pushed?.on("error", () => {}),
      );
      session.ping(() => {});
      neighbor.ping(() => {});
    });
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    [client, neighbor] = [0, 1].map(() => http2.connect(`http://127.0.0.1:${server.address().port}`));
    await Promise.all([client, neighbor].map(session => once(session, "remoteSettings")));
    await Promise.all([client, neighbor].map(session => new Promise(resolve => session.ping(resolve))));
    const goaways = [];
    client.on("error", () => {}).on("goaway", code => goaways.push(code));
    const peerClosed = new Promise(resolve => client.on("close", resolve));
    const req = client.request({ ":path": "/" }).on("error", () => {});
    const [headers] = await once(req, "response");
    await Promise.all([closed.promise, peerClosed]);
    expect({ status: headers[":status"], sessionErrors, goaways }).toEqual({
      status: 200,
      sessionErrors: ["ERR_HTTP2_SESSION_ERROR: Session closed with error code 9"],
      goaways: [http2.constants.NGHTTP2_COMPRESSION_ERROR],
    });
  } finally {
    client?.destroy();
    neighbor?.destroy();
    server.close();
  }
});

it("PerformanceObserver receives http2 session and stream entries", async () => {
  const entries = [];
  // Two streams (client+server) + two sessions (client+server): resolve once
  // the observer has delivered at least four entries instead of sleeping.
  const observed = Promise.withResolvers();
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) entries.push(entry);
    if (entries.length >= 4) observed.resolve();
  });
  observer.observe({ type: "http2" });
  const server = http2.createServer();
  try {
    server.on("stream", stream => {
      stream.respond({ ":status": 200 });
      stream.end("ok");
    });
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    const client = http2.connect(`http://localhost:${port}`);
    client.on("error", observed.reject);
    const req = client.request({ ":path": "/" });
    req.on("error", observed.reject);
    req.resume();
    await new Promise((resolve, reject) => {
      req.on("end", resolve);
      req.on("error", reject);
    });
    await new Promise(resolve => {
      client.on("close", resolve);
      client.close();
    });
    await observed.promise;

    const sessions = entries.filter(e => e.name === "Http2Session");
    const streams = entries.filter(e => e.name === "Http2Stream");
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    expect(streams.length).toBeGreaterThanOrEqual(2);
    const clientSession = sessions.find(e => e.detail.type === "client");
    expect(clientSession.entryType).toBe("http2");
    expect(clientSession.detail.streamCount).toBe(1);
    expect(clientSession.detail.framesReceived).toBeGreaterThanOrEqual(4);
    expect(typeof clientSession.detail.framesSent).toBe("number");
    expect(typeof clientSession.detail.streamAverageDuration).toBe("number");
    const streamEntry = streams[0];
    expect(typeof streamEntry.detail.bytesRead).toBe("number");
    expect(typeof streamEntry.detail.bytesWritten).toBe("number");
    expect(typeof streamEntry.detail.timeToFirstHeader).toBe("number");
  } finally {
    observer.disconnect();
    server.close();
  }
});

it("write() and end() on a request that waits for a stream slot", async () => {
  const server = http2.createServer({ settings: { maxConcurrentStreams: 1 } });
  server.on("stream", stream => {
    stream.respond();
    stream.pipe(stream);
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    await once(client, "remoteSettings");
    const [first, second] = [1, 2].map(() => client.request({ ":method": "POST" }));
    second.write("second");
    // A request is corked for its first tick.
    await new Promise(resolve => process.nextTick(resolve));
    second.end();
    first.end("first");
    const bodies = await Promise.all([first.toArray(), second.toArray()]);
    expect(bodies.map(chunks => Buffer.concat(chunks).toString())).toEqual(["first", "second"]);
  } finally {
    client.destroy();
    server.close();
  }
});

it("packs END_STREAM onto the DATA frame produced by end(chunk)", async () => {
  // node sends one DATA frame with END_STREAM for stream.end(data); bun used to append a
  // separate empty END_STREAM frame after it. Counted through the client's own
  // perf_hooks frame stats (which exclude the GOAWAY, as node's do).
  const server = http2.createServer();
  try {
    server.on("stream", stream => {
      stream.respond({ ":status": 200 });
      stream.end("OK");
    });
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));

    const received = Promise.withResolvers();
    const observer = new PerformanceObserver((list, obs) => {
      for (const entry of list.getEntries()) {
        if (entry.name !== "Http2Session" || entry.detail.type !== "client") continue;
        obs.disconnect();
        received.resolve(entry.detail.framesReceived);
        return;
      }
    });
    observer.observe({ type: "http2" });

    const client = http2.connect(`http://localhost:${port}`);
    client.on("error", received.reject);
    const req = client.request({ ":path": "/" });
    req.on("error", received.reject);
    req.resume();
    req.on("end", () => client.close());
    req.end();

    // SETTINGS + SETTINGS ack + HEADERS + one DATA carrying END_STREAM.
    expect(await received.promise).toBe(4);
  } finally {
    server.close();
  }
});

it("end(chunk) on a HALF_CLOSED_REMOTE stream still emits 'finish'", async () => {
  // _write carries END_STREAM on the final chunk; when the peer's END_STREAM has already
  // arrived that transitions the native stream to CLOSED and re-enters streamEnd(7) before
  // Writable.end() has set kEnding. The mid-finish guard must defer destroy on 'finish'.
  const server = http2.createServer();
  try {
    const serverFinish = Promise.withResolvers();
    server.on("stream", async stream => {
      stream.on("error", serverFinish.reject);
      stream.respond({ ":status": 200 });
      for await (const _ of stream);
      stream.on("finish", () => serverFinish.resolve(true));
      stream.on("close", () => serverFinish.resolve(false));
      stream.end("ok");
    });
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    const client = http2.connect(`http://127.0.0.1:${port}`);
    client.on("error", serverFinish.reject);
    const req = client.request({ ":method": "POST", ":path": "/" });
    req.on("error", serverFinish.reject);
    req.resume();
    req.end("body");
    expect(await serverFinish.promise).toBe(true);
    client.close();
  } finally {
    server.close();
  }
});

it("write() completes its callback on a later turn, not inside write()", async () => {
  // _write hands the chunk to the native session with the write callback deferred, so the
  // chunk is still counted in writableLength when write() returns and the Writable settles it
  // later, like node, where a write only completes once the session has flushed it. Were the
  // callback invoked inside the native call, writableLength would already be 0 here.
  const server = http2.createServer();
  let client;
  try {
    const lengths = Promise.withResolvers();
    server.on("stream", async stream => {
      try {
        stream.respond({ ":status": 200 });
        const chunk = Buffer.from("hello");
        const written = new Promise((resolve, reject) => stream.write(chunk, err => (err ? reject(err) : resolve())));
        const afterWrite = stream.writableLength;
        await written;
        lengths.resolve({ afterWrite, afterCallback: stream.writableLength });
        stream.end();
      } catch (err) {
        lengths.reject(err);
      }
    });
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    client = http2.connect(`http://127.0.0.1:${port}`);
    client.on("error", lengths.reject);
    const req = client.request({ ":path": "/" });
    const body = new Promise((resolve, reject) => {
      const chunks = [];
      req.on("error", reject);
      req.on("data", chunk => chunks.push(chunk));
      req.on("end", () => resolve(Buffer.concat(chunks).toString()));
    });
    req.end();
    expect(await Promise.all([lengths.promise, body])).toEqual([{ afterWrite: 5, afterCallback: 0 }, "hello"]);
  } finally {
    client?.close();
    server.close();
  }
});

it.each([
  ["one of several", { "x-a": ["a", "b\nc"], "x-b": "b\0c", "x-c": "c" }, ["x-a", "a", "x-c", "c"]],
  ["the only one", { "x-a": "b\rc" }, []],
])("an invalid trailer value (%s): addTrailers() omits it, sendTrailers() throws", async (_, trailers, expected) => {
  const { promise, resolve, reject } = Promise.withResolvers();
  const seen = { request: undefined, response: [] };
  const server = http2.createServer((req, res) => {
    req.stream.on("error", reject);
    req.resume().on("end", () => {
      seen.request = req.rawTrailers;
      res.addTrailers(trailers);
      res.end("ok");
    });
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`).on("error", reject);
  try {
    const req = client.request({ ":method": "POST" }, { waitForTrailers: true });
    req.on("trailers", (headers, flags, raw) => (seen.response = raw));
    req.on("error", reject).on("close", resolve).resume();
    const sent = once(req, "wantTrailers").then(() => {
      expect(() => req.sendTrailers(trailers)).toThrow(
        expect.objectContaining({ code: "ERR_HTTP2_INVALID_HEADER_VALUE" }),
      );
      req.sendTrailers({ "x-retry": "1" });
    });
    req.end("ok");
    await Promise.all([sent, promise]);
    expect({ ...seen, rstCode: req.rstCode }).toEqual({ request: ["x-retry", "1"], response: expected, rstCode: 0 });
  } finally {
    client.destroy();
    server.close();
  }
});

it("sendTrailers({}) ends the stream without a trailer block", async () => {
  // An empty trailer object ends the stream with an empty END_STREAM DATA frame rather than a
  // HEADERS frame: the peer sees the body end and no 'trailers' event, and the stream closes
  // cleanly on both sides.
  const server = http2.createServer();
  let client;
  try {
    const serverClose = Promise.withResolvers();
    server.on("stream", stream => {
      stream.on("error", serverClose.reject);
      stream.on("wantTrailers", () => stream.sendTrailers({}));
      stream.on("close", () => serverClose.resolve(stream.rstCode));
      stream.respond({ ":status": 200 }, { waitForTrailers: true });
      stream.end("OK");
    });
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    client = http2.connect(`http://127.0.0.1:${port}`);
    client.on("error", serverClose.reject);
    const req = client.request({ ":path": "/" });
    const trailerEvents = [];
    req.on("trailers", headers => trailerEvents.push(headers));
    const body = new Promise((resolve, reject) => {
      const chunks = [];
      req.on("error", reject);
      req.on("data", chunk => chunks.push(chunk));
      req.on("end", () => resolve(Buffer.concat(chunks).toString()));
    });
    req.end();
    expect(await Promise.all([body, serverClose.promise])).toEqual(["OK", 0]);
    expect(trailerEvents).toEqual([]);
  } finally {
    client?.close();
    server.close();
  }
});

it("additionalHeaders() sends a 1xx block on a HEAD request", async () => {
  // With no 'checkContinue' listener the compat layer calls writeContinue(), which calls additionalHeaders().
  const server = http2.createServer((req, res) => {
    res.stream.additionalHeaders({ ":status": 103, link: "</style.css>; rel=preload" });
    res.end();
  });
  let client;
  try {
    const port = await new Promise(resolve => server.listen(0, () => resolve(server.address().port)));
    client = http2.connect(`http://127.0.0.1:${port}`);
    const req = client.request({ ":method": "HEAD", ":path": "/", expect: "100-continue" });
    const events = [];
    req.on("continue", () => events.push(["continue"]));
    req.on("headers", headers => events.push(["headers", headers[":status"], headers.link]));
    req.on("response", headers => events.push(["response", headers[":status"]]));
    await new Promise((resolve, reject) => {
      client.on("error", reject);
      req.on("error", reject);
      req.on("close", resolve);
      req.resume();
      req.end();
    });
    expect(events).toEqual([
      ["continue"],
      ["headers", 100, undefined],
      ["headers", 103, "</style.css>; rel=preload"],
      ["response", 200],
    ]);
  } finally {
    client?.close();
    server.close();
  }
});

// Linux only. The kernel has to deliver the bytes queued ahead of the reset before it reports the close.
it.skipIf(!isLinux)("a frame written after the transport closed counts as sent", async () => {
  // :method GET, :scheme http and :path / from the static table, then a literal :authority.
  const requestBlock = Buffer.concat([Buffer.from([0x82, 0x86, 0x84, 0x01, 0x09]), Buffer.from("localhost")]);
  for (const allowHalfOpen of [false, true]) {
    const events = [];
    const server = http2.createServer({ allowHalfOpen });
    server.on("sessionError", err => events.push(`sessionError:${err.code}`));
    const streamClosed = Promise.withResolvers();
    server.on("stream", stream => {
      stream.on("error", err => events.push(`error:${err.code}`));
      stream.on("finish", () => events.push("finish"));
      stream.on("close", () => {
        events.push(`close:${stream.rstCode}`);
        streamClosed.resolve();
      });
      stream.respond({ ":status": 200 });
      stream.end("hello");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const socket = net.connect(server.address().port, "127.0.0.1", () => {
      socket.write(
        Buffer.concat([
          http2utils.kClientMagic,
          new http2utils.SettingsFrame().data,
          new http2utils.HeadersFrame(1, requestBlock, 0, true, true).data,
        ]),
      );
      socket.resetAndDestroy();
    });
    socket.on("error", () => {});
    await streamClosed.promise;
    // Calls back only once the server has released the session and its socket.
    await new Promise(resolve => server.close(resolve));
    expect(events).toEqual(["finish", "close:0"]);
  }
});

it.skipIf(!isLinux)("a stream closes without an error when its write finds the connection reset", async () => {
  // :method POST, :scheme http and :path / from the static table, then a literal :authority.
  const requestBlock = Buffer.concat([Buffer.from([0x83, 0x86, 0x84, 0x01, 0x09]), Buffer.from("localhost")]);
  const events = [];
  const server = http2.createServer();
  server.on("sessionError", err => events.push(`sessionError:${err.code}`));
  const streamClosed = Promise.withResolvers();
  let socket;
  server.on("stream", stream => {
    stream.on("error", err => events.push(`error:${err.code}`));
    stream.on("aborted", () => events.push("aborted"));
    stream.on("close", () => {
      events.push(`close:${stream.rstCode}`);
      streamClosed.resolve();
    });
    stream.once("data", () => {
      socket.resetAndDestroy();
      stream.respond({ ":status": 200 });
      stream.write("x");
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  socket = net.connect(server.address().port, "127.0.0.1", () => {
    socket.write(
      Buffer.concat([
        http2utils.kClientMagic,
        new http2utils.SettingsFrame().data,
        new http2utils.HeadersFrame(1, requestBlock, 0, true, false).data,
        new http2utils.DataFrame(1, Buffer.from("hello"), 0, false).data,
      ]),
    );
  });
  socket.on("error", () => {});
  await streamClosed.promise;
  await new Promise(resolve => server.close(resolve));
  expect(events).toEqual(["aborted", "close:8"]);
});

it.skipIf(!isLinux)("a TLS session closes without an error when its write finds the connection reset", async () => {
  // :method GET, :scheme https and :path / from the static table, then a literal :authority.
  const requestBlock = Buffer.concat([Buffer.from([0x82, 0x87, 0x84, 0x01, 0x09]), Buffer.from("localhost")]);
  for (const endStream of [true, false]) {
    const errors = [];
    const server = http2.createSecureServer(TLS_CERT);
    server.on("sessionError", err => errors.push(`sessionError:${err.code}`));
    const streamClosed = Promise.withResolvers();
    let socket;
    server.on("stream", stream => {
      stream.on("error", err => errors.push(`error:${err.code}`));
      stream.on("close", streamClosed.resolve);
      socket.resetAndDestroy();
      stream.respond({ ":status": 200 });
      stream.end("hello");
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    socket = net.connect(server.address().port, "127.0.0.1");
    socket.on("error", () => {});
    const peer = tls.connect({ socket, ALPNProtocols: ["h2"], ...TLS_OPTIONS, servername: "localhost" }, () => {
      peer.write(
        Buffer.concat([
          http2utils.kClientMagic,
          new http2utils.SettingsFrame().data,
          new http2utils.HeadersFrame(1, requestBlock, 0, true, endStream).data,
        ]),
      );
    });
    peer.on("error", () => {});
    await streamClosed.promise;
    await new Promise(resolve => server.close(resolve));
    expect(errors).toEqual([]);
  }
});

it.skipIf(!isLinux)("streams build no frames for what they have buffered when the transport closes", async () => {
  // :method GET, :scheme https and :path / from the static table, then a literal :authority.
  const requestBlock = Buffer.concat([Buffer.from([0x82, 0x87, 0x84, 0x01, 0x09]), Buffer.from("localhost")]);
  const chunk = Buffer.alloc(1000, "x");
  const errors = [];
  let streams = 0;
  let completed = 0;
  const failed = {};
  let batches = 0;
  const server = http2.createSecureServer(TLS_CERT);
  server.on("sessionError", err => errors.push(`sessionError:${err.code}`));
  const sessionClosed = Promise.withResolvers();
  server.on("session", session => session.on("close", sessionClosed.resolve));
  let socket;
  server.on("stream", stream => {
    streams++;
    stream.on("error", err => errors.push(`error:${err.code}`));
    socket.resetAndDestroy();
    stream.respond({ ":status": 200 });
    for (let i = 0; i < 4000; i++) {
      stream.write(chunk, err => (err ? (failed[err.code] = (failed[err.code] ?? 0) + 1) : completed++));
    }
    stream.end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  socket = net.connect(server.address().port, "127.0.0.1");
  socket.on("error", () => {});
  const peer = tls.connect({ socket, ALPNProtocols: ["h2"], ...TLS_OPTIONS, servername: "localhost" });
  peer.on("error", () => {});
  await once(peer, "secureConnect");
  // A stream joins its buffered chunks before it frames them.
  const concat = Buffer.concat;
  Buffer.concat = function (list, ...rest) {
    if (list.length > 1000) batches++;
    return concat.call(this, list, ...rest);
  };
  try {
    peer.write(
      concat([
        http2utils.kClientMagic,
        new http2utils.SettingsFrame().data,
        ...[1, 3, 5, 7, 9].map(id => new http2utils.HeadersFrame(id, requestBlock, 0, true, true).data),
      ]),
    );
    await sessionClosed.promise;
  } finally {
    Buffer.concat = concat;
  }
  await new Promise(resolve => server.close(resolve));
  // Only the first stream's write completed while the transport was open. The other four had one write in flight and the rest buffered.
  expect({ errors, streams, completed, failed, batches }).toEqual({
    errors: [],
    streams: 5,
    completed: 4000 + 4,
    failed: { ERR_STREAM_DESTROYED: 4 * 3999 },
    batches: 1,
  });
});

it("end(chunk) sends its chunk after an end() that threw", async () => {
  const endTwice = stream => {
    expect(() => stream.end({ not: "a chunk" })).toThrow(expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }));
    stream.end("fallback");
  };
  const text = async stream => {
    let body = "";
    await once(
      stream.on("data", chunk => (body += chunk)),
      "end",
    );
    return body;
  };
  const server = http2.createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    const req = client.request({ ":method": "POST" });
    endTwice(req);
    const [stream] = await once(server, "stream");
    const request = await text(stream);
    stream.respond();
    endTwice(stream);
    expect({ request, response: await text(req) }).toEqual({ request: "fallback", response: "fallback" });
  } finally {
    client.destroy();
    server.close();
  }
});

it("res.end() calls its callback once when the client leaves before the response is sent", async () => {
  const chunk = Buffer.alloc(65536, "x");
  for (const requests of [1, 5]) {
    const callbacks = [];
    const server = http2.createServer((req, res) => {
      let calls = 0;
      for (let i = 0; i < 64; i++) res.write(chunk);
      res.end(() => calls++);
      res.on("close", () => callbacks.push(calls));
    });
    const sessionClosed = Promise.withResolvers();
    server.on("session", session => session.on("close", sessionClosed.resolve));
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("error", () => {});
    for (let i = 0; i < requests; i++) {
      const req = client.request({ ":path": "/" });
      req.on("error", () => {});
      req.once("data", () => client.destroy());
    }
    await sessionClosed.promise;
    await new Promise(resolve => server.close(resolve));
    expect(callbacks).toEqual(Array(requests).fill(1));
  }
});

for (const secure of [true, false]) {
  it.skipIf(!isLinux)(
    `a session whose client is gone ends without an error on its streams${secure ? "" : ", without TLS"}`,
    async () => {
      // :method GET, :scheme and :path / from the static table, then a literal :authority.
      const requestBlock = Buffer.concat([
        Buffer.from([0x82, secure ? 0x87 : 0x86, 0x84, 0x01, 0x09]),
        Buffer.from("localhost"),
      ]);
      const bytes = Buffer.concat([
        http2utils.kClientMagic,
        new http2utils.SettingsFrame().data,
        new http2utils.HeadersFrame(1, requestBlock, 0, true, true).data,
        new http2utils.HeadersFrame(1, Buffer.from([0, 1, 97, 1, 98]), 0, true, true).data,
      ]);
      const streamErrors = [];
      let streams = 0;
      const allStreams = Promise.withResolvers();
      const server = secure ? http2.createSecureServer(TLS_CERT) : http2.createServer();
      server.on("stream", stream => {
        stream.on("error", err => streamErrors.push(err.code));
        // Wait for 'close'. Otherwise server.close() below can run between the last session's two HEADERS frames.
        stream.on("close", () => {
          if (++streams === 10) allStreams.resolve();
        });
        stream.respond({ ":status": 200 });
        stream.end("ok");
      });
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const clientsAreGone = new Int32Array(new SharedArrayBuffer(4));
      const clients = new Worker(
        `const { parentPort, workerData } = require("node:worker_threads");
        const { port, secure, bytes, clientsAreGone } = workerData;
        const connect = () => new Promise(resolve => {
          const socket = require(secure ? "node:tls" : "node:net").connect({
            port,
            host: "127.0.0.1",
            ALPNProtocols: ["h2"],
            rejectUnauthorized: false,
          });
          // The server's settings. Their send is the last one that the kernel takes.
          socket.once("data", () => resolve(socket)).on("error", () => {});
        });
        const leave = socket => new Promise(resolve => {
          socket.on("close", resolve).write(bytes, () => socket.resetAndDestroy());
        });
        Promise.all(Array.from({ length: 10 }, connect)).then(sockets => {
          parentPort.once("message", async () => {
            await Promise.all(sockets.map(leave));
            Atomics.store(clientsAreGone, 0, 1);
            Atomics.notify(clientsAreGone, 0);
          });
          parentPort.postMessage("connected");
        });`,
        { eval: true, workerData: { port: server.address().port, secure, bytes, clientsAreGone } },
      );
      const exited = once(clients, "exit");
      // Rejects with an error of the worker. An exit that comes first answers with its code.
      expect(await Promise.race([once(clients, "message"), exited])).toEqual(["connected"]);
      clients.postMessage("write and leave");
      // This loop reads nothing meanwhile, so each client is gone by the time it answers.
      const waited = Atomics.wait(clientsAreGone, 0, 0, 30_000);
      if (waited === "timed-out") {
        server.close();
        await clients.terminate();
      }
      expect(["ok", "not-equal"]).toContain(waited);
      await allStreams.promise;
      const [exitCode] = await exited;
      // Calls back only once every session is closed.
      await new Promise(resolve => server.close(resolve));
      expect({ exitCode, streams, streamErrors }).toEqual({ exitCode: 0, streams: 10, streamErrors: [] });
    },
  );
}

it.skipIf(!isLinux)("a session reports its own error after its client left", async () => {
  const bytes = Buffer.concat([
    http2utils.kClientMagic,
    new http2utils.SettingsFrame().data,
    new http2utils.Frame(8, 7, 0, 0).data,
    Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]),
  ]);
  for (const secure of [false, true]) {
    const server = secure ? http2.createSecureServer(TLS_CERT) : http2.createServer();
    const sessionError = once(server, "sessionError");
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const socket = secure
      ? tls.connect({ port, host: "127.0.0.1", ALPNProtocols: ["h2"], ...TLS_OPTIONS, servername: "localhost" })
      : net.connect(port, "127.0.0.1");
    socket.on("error", () => {});
    await once(socket, secure ? "secureConnect" : "connect");
    socket.write(bytes);
    socket.destroy();
    const [err] = await sessionError;
    expect(err.code).toBe("ERR_HTTP2_ERROR");
    await new Promise(resolve => server.close(resolve));
  }
});

it.skipIf(!isLinux)("a session reports ECONNRESET when its read finds the connection reset", async () => {
  for (const secure of [false, true]) {
    const server = secure ? http2.createSecureServer(TLS_CERT) : http2.createServer();
    server.on("stream", stream => {
      stream.respond({ ":status": 200 });
      stream.end("hello");
    });
    const sessionError = once(server, "sessionError");
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const socket = net.connect(server.address().port, "127.0.0.1");
    socket.on("error", () => {});
    const client = http2.connect(`${secure ? "https" : "http"}://localhost`, {
      createConnection: () =>
        secure ? tls.connect({ socket, ALPNProtocols: ["h2"], ...TLS_OPTIONS, servername: "localhost" }) : socket,
    });
    client.on("error", () => {});
    const req = client.request({ ":path": "/" });
    req.resume();
    await once(req, "close");
    // After this round trip the server has nothing left to write.
    await new Promise(resolve => client.ping(resolve));
    socket.resetAndDestroy();
    const [err] = await sessionError;
    await new Promise(resolve => server.close(resolve));
    expect(err.code).toBe("ECONNRESET");
  }
});

it("pushStream() reports ERR_HTTP2_OUT_OF_STREAMS through its callback", async () => {
  const server = http2.createServer();
  const pushed = Promise.withResolvers();
  server.on("stream", stream => {
    stream.pushStream({ ":path": "/pushed" }, err => pushed.resolve(err?.code));
    stream.respond({ ":status": 200 });
    stream.end();
  });
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    await once(client, "connect");
    client.setNextStreamID(2 ** 31 - 1);
    const req = client.request({ ":path": "/" });
    const [headers] = await once(req, "response");
    req.resume();
    expect(headers[":status"]).toBe(200);
    expect(await pushed.promise).toBe("ERR_HTTP2_OUT_OF_STREAMS");
  } finally {
    client?.close();
    server.close();
  }
});

it("a server push stream closes once its response ends", async () => {
  const server = http2.createServer();
  const closed = Promise.withResolvers();
  server.on("stream", stream => {
    stream.pushStream({ ":path": "/pushed" }, (err, push) => {
      if (err) return closed.reject(err);
      push.on("close", () => closed.resolve(push.rstCode));
      push.respond({ ":status": 200 });
      push.end("pushed");
    });
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    client.on("stream", pushed => pushed.resume());
    client.request({ ":path": "/" }).resume();
    expect(await closed.promise).toBe(0);
  } finally {
    client?.close();
    server.close();
  }
});

it("client connects over a user Duplex that already has a 'data' listener", async () => {
  // A 'data' listener attached before connect() puts the stream in flowing mode, so the
  // peer's first frames can arrive before the connect callback has run. The preface must
  // survive that: it used to be dropped, silently stalling the session.
  const [clientSide, serverSide] = duplexPair();
  const server = http2.createServer();
  server.on("stream", stream => {
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });
  server.emit("connection", serverSide);

  clientSide.on("data", () => {});
  const client = http2.connect("http://localhost", { createConnection: () => clientSide });

  const req = client.request({ ":path": "/" });
  let status = 0;
  let body = "";
  req.setEncoding("utf8");
  req.on("response", headers => {
    status = headers[":status"];
  });
  req.on("data", chunk => (body += chunk));
  await new Promise((resolve, reject) => {
    req.on("end", resolve);
    req.on("error", reject);
    client.on("error", reject);
  });
  expect(status).toBe(200);
  expect(body).toBe("ok");
  client.close();
  server.close();
});

// node's Http2Session.remoteSettings/localSettings getters return `{}` while the session is
// connecting or destroyed and a cached Settings object once the handle is live, so
// `session.remoteSettings.maxConcurrentStreams` is always a safe read. Bun previously returned
// `null` in the connect()-to-first-SETTINGS window, throwing TypeError on property access.
it("remoteSettings/localSettings are never null before the peer's SETTINGS arrives", async () => {
  const server = http2.createServer();
  server.on("stream", stream => {
    stream.respond({ ":status": 200 });
    stream.end("ok");
  });
  const { promise: serverSessionPromise, resolve: resolveServerSession } = Promise.withResolvers();
  server.on("session", resolveServerSession);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));

  let client;
  try {
    client = http2.connect(`http://127.0.0.1:${server.address().port}`, {
      settings: { enablePush: false, initialWindowSize: 99999 },
    });
    const { promise: donePromise, resolve: resolveDone, reject: rejectDone } = Promise.withResolvers();
    const { promise: remotePromise, resolve: resolveRemote, reject: rejectRemote } = Promise.withResolvers();
    const { promise: localPromise, resolve: resolveLocal, reject: rejectLocal } = Promise.withResolvers();
    client.on("error", err => {
      rejectRemote(err);
      rejectLocal(err);
      rejectDone(err);
    });
    client.once("remoteSettings", resolveRemote);
    client.once("localSettings", resolveLocal);

    // Synchronously after connect(): node returns a fresh {} each read; bun used to return null.
    expect(client.remoteSettings).toEqual({});
    expect(client.localSettings).toEqual({});
    // The documented use (deciding how many requests to pipeline) must not throw.
    expect(client.remoteSettings.maxConcurrentStreams).toBeUndefined();

    const remote = await remotePromise;
    expect(typeof remote.maxConcurrentStreams).toBe("number");
    // After the peer's SETTINGS arrives the getter reports it and caches the object identity.
    expect(client.remoteSettings).toBe(remote);
    expect(client.remoteSettings).toBe(client.remoteSettings);

    const local = await localPromise;
    // localSettings reflects the ACKed values (the constructor's submitted settings), not pre-ACK.
    expect(local.enablePush).toBe(false);
    expect(local.initialWindowSize).toBe(99999);
    expect(client.localSettings).toBe(local);

    // Server side: the incoming socket is already connected, so the getter falls through to the
    // protocol defaults immediately (never `{}` on the server path).
    const serverSession = await serverSessionPromise;
    expect(typeof serverSession.remoteSettings).toBe("object");
    expect(serverSession.remoteSettings).not.toBeNull();
    expect(typeof serverSession.remoteSettings.maxConcurrentStreams).toBe("number");
    expect(typeof serverSession.localSettings).toBe("object");
    expect(serverSession.localSettings).not.toBeNull();

    client.on("close", resolveDone);
    client.destroy();
    await donePromise;
    // After destroy both getters go back to {}.
    expect(client.remoteSettings).toEqual({});
    expect(client.localSettings).toEqual({});
  } finally {
    client?.destroy();
    server.close();
  }
});

// node's ServerHttp2Session exposes the Http2Server/Http2SecureServer that accepted the connection
// as a `server` getter on its prototype (still set after the session is destroyed);
// performServerHandshake() sessions have no owning server and ClientHttp2Session has no such
// property at all. Bun had no getter, so `session.server` was undefined everywhere.
describe.concurrent("ServerHttp2Session.server", () => {
  async function acceptOneSession(server, scheme, connectOptions) {
    const accepted = Promise.withResolvers();
    server.on("session", accepted.resolve);
    server.on("error", accepted.reject);
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`${scheme}://127.0.0.1:${server.address().port}`, connectOptions);
    client.on("error", accepted.reject);
    try {
      const session = await accepted.promise;
      expect(session.server).toBe(server);
      // node's shape: an accessor on the prototype, not an own property written by the constructor.
      expect(Object.hasOwn(session, "server")).toBe(false);
      const { get, set, enumerable, configurable } = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(session),
        "server",
      );
      expect({ get: typeof get, set, enumerable, configurable }).toEqual({
        get: "function",
        set: undefined,
        enumerable: false,
        configurable: true,
      });
      // The client side never gets one.
      expect("server" in client).toBe(false);

      const closed = new Promise(resolve => session.once("close", resolve));
      session.destroy();
      await closed;
      expect(session.destroyed).toBe(true);
      expect(session.server).toBe(server);
    } finally {
      client.destroy();
      await new Promise(resolve => server.close(resolve));
    }
  }

  it("is the Http2Server that accepted the connection", async () => {
    await acceptOneSession(http2.createServer(), "http");
  });

  it("is the Http2SecureServer that accepted the connection", async () => {
    await acceptOneSession(http2.createSecureServer(TLS_CERT), "https", TLS_OPTIONS);
  });

  it("is undefined for a performServerHandshake() session", () => {
    const [clientSide, serverSide] = duplexPair();
    const session = http2.performServerHandshake(serverSide);
    try {
      expect("server" in session).toBe(true);
      expect(session.server).toBeUndefined();
    } finally {
      session.destroy();
      clientSide.destroy();
    }
  });
});

describe("frames issued from inside a user-supplied Duplex transport's _write", () => {
  // A transport wrapper that sends a frame of its own from its _write (a keepalive ping, a
  // settings update, a goaway, another request) must see that frame sequenced AFTER the unit
  // whose bytes it is currently being handed: never spliced between a frame's header and payload,
  // never between a HEADERS frame and its CONTINUATIONs, and no byte may be handed to it twice.
  // The session used to flush its 16 KiB cork mid-frame (re-entering _write) and cork the frame's
  // remainder behind whatever the nested call serialized, so the nested frame landed inside the
  // DATA payload and the body's tail spilled past the declared length (peer framing desync).
  const PREFACE = Buffer.from("PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n");
  const FRAME = { DATA: 0, HEADERS: 1, SETTINGS: 4, PUSH_PROMISE: 5, PING: 6, GOAWAY: 7, CONTINUATION: 9 };
  const END_HEADERS = 0x4;
  function parseFrames(buf) {
    let i = buf.subarray(0, PREFACE.length).equals(PREFACE) ? PREFACE.length : 0;
    const frames = [];
    while (i + 9 <= buf.length) {
      const len = buf.readUIntBE(i, 3);
      const end = i + 9 + len;
      if (end > buf.length) break;
      frames.push({
        type: buf[i + 3],
        flags: buf[i + 4],
        len,
        streamId: buf.readUInt32BE(i + 5) & 0x7fffffff,
        payload: buf.subarray(i + 9, end),
      });
      i = end;
    }
    // RFC 9113 4.3: from a HEADERS/PUSH_PROMISE without END_HEADERS to the CONTINUATION that
    // carries it, no other frame may appear on the connection.
    let headerBlocksContiguous = true;
    for (let k = 0; k < frames.length; k++) {
      const f = frames[k];
      if ([FRAME.HEADERS, FRAME.PUSH_PROMISE, FRAME.CONTINUATION].includes(f.type) && !(f.flags & END_HEADERS)) {
        const next = frames[k + 1];
        if (next && !(next.type === FRAME.CONTINUATION && next.streamId === f.streamId)) headerBlocksContiguous = false;
      }
    }
    return { frames, complete: i === buf.length, headerBlocksContiguous };
  }
  const nestedBody = Buffer.alloc(40000, 0x42);
  const nested = {
    ping: { type: FRAME.PING, issue: sess => sess.ping(Buffer.from("NESTPING"), () => {}) },
    settings: { type: FRAME.SETTINGS, issue: sess => sess.settings({ enablePush: false }) },
    goaway: { type: FRAME.GOAWAY, issue: sess => sess.goaway(0, 0, Buffer.from("NESTGOAWAY")) },
    request: {
      type: FRAME.HEADERS,
      issue: sess => sess.request({ ":method": "GET", ":path": "/nested" }, { endStream: true }).on("error", () => {}),
    },
    // A request whose body spans several DATA frames (the batched multi-frame send path).
    data: {
      type: FRAME.HEADERS,
      issue: sess => {
        const r = sess.request({ ":method": "POST", ":path": "/nested" }, { endStream: false });
        r.on("error", () => {});
        return r.end(nestedBody);
      },
    },
  };
  // outer "data": the nested call fires while the 16374-byte body's DATA frame overflows the cork
  // behind the corked ~11 KiB HEADERS. outer "continuation": it fires while a header block larger
  // than one frame (HEADERS + CONTINUATION) is being handed to the transport.
  const body = Buffer.alloc(16374, 0x41);
  // arm() runs right before the write the nested call has to fire in. Resolves once the session
  // has serialized the body (the stream is corked until the tick after request()).
  function sendOuterRequest(sess, outer, arm) {
    // 15000 'p's HPACK-encode to ~11 KiB (one HEADERS frame); 30000 to ~22 KiB, which needs a
    // CONTINUATION frame after a full 16384-byte HEADERS frame.
    const pad = Buffer.alloc(outer === "continuation" ? 30000 : 15000, 0x70).toString();
    if (outer === "continuation") arm();
    const req = sess.request({ ":method": "POST", ":path": "/", "x-pad": pad }, { endStream: false });
    req.on("error", () => {});
    arm();
    return new Promise(resolve => req.write(body, resolve));
  }
  function expectNestedAfterOuterUnit(parsed, kind, outer) {
    // Every byte the transport received belongs to exactly one complete frame, and header
    // blocks are never interleaved with other frames.
    expect(parsed.complete).toBe(true);
    expect(parsed.headerBlocksContiguous).toBe(true);
    // One connection preface + SETTINGS (a second one mid-stream would not even parse), one
    // request header block on stream 1, one DATA frame carrying exactly the body.
    expect(parsed.frames.filter(f => f.type === FRAME.SETTINGS).length).toBe(kind === "settings" ? 2 : 1);
    expect(parsed.frames.filter(f => f.type === FRAME.HEADERS && f.streamId === 1).length).toBe(1);
    expect(parsed.frames.some(f => f.type === FRAME.CONTINUATION && f.streamId === 1)).toBe(outer === "continuation");
    const dataFrames = parsed.frames.filter(f => f.type === FRAME.DATA && f.streamId === 1);
    expect(dataFrames.length).toBe(1);
    expect(dataFrames[0].payload.equals(body)).toBe(true);
    // The nested frames are well-formed frames of their own, after the unit they were issued
    // from: the stream-1 header block, and (when issued during the body write) its DATA frame.
    const blockEnd = parsed.frames.findIndex(
      f => [FRAME.HEADERS, FRAME.CONTINUATION].includes(f.type) && f.streamId === 1 && f.flags & END_HEADERS,
    );
    expect(blockEnd).toBeGreaterThanOrEqual(0);
    const issuedAfter = outer === "continuation" ? blockEnd : parsed.frames.indexOf(dataFrames[0]);
    const after = parsed.frames.slice(issuedAfter + 1);
    const before = parsed.frames.slice(0, issuedAfter + 1);
    expect(before.filter(f => f.streamId === 3).length).toBe(0);
    if (kind === "request" || kind === "data") {
      expect(after.filter(f => f.type === FRAME.HEADERS && f.streamId === 3).length).toBe(1);
    } else {
      expect(before.slice(1).filter(f => f.type === nested[kind].type).length).toBe(0);
      expect(after.filter(f => f.type === nested[kind].type).length).toBe(1);
    }
    if (kind === "data") {
      const nestedData = Buffer.concat(
        after.filter(f => f.type === FRAME.DATA && f.streamId === 3).map(f => f.payload),
      );
      expect(nestedData.equals(nestedBody)).toBe(true);
    }
  }
  const cases = [];
  for (const kind of Object.keys(nested)) {
    cases.push(
      [kind, "data", false],
      [kind, "data", true],
      [kind, "continuation", false],
      [kind, "continuation", true],
    );
  }

  it.each(cases)(
    "nested %s() issued during the outer %s write (transport backpressured: %p)",
    async (kind, outer, backpressured) => {
      const chunks = [];
      let armed = false;
      let issued = false;
      let sess;
      const transport = new Duplex({
        // A 1-byte highWaterMark makes every socket.write() report backpressure, which routes the
        // session's follow-up bytes through its native pending buffer instead of straight to JS.
        writableHighWaterMark: backpressured ? 1 : undefined,
        read() {},
        write(chunk, enc, cb) {
          chunks.push(Buffer.from(chunk));
          if (armed && !issued) {
            issued = true;
            nested[kind].issue(sess);
          }
          cb();
        },
      });

      sess = http2.connect("http://localhost:1", { createConnection: () => transport });
      sess.on("error", () => {});
      try {
        await new Promise(resolve => sess.once("connect", resolve));
        sendOuterRequest(sess, outer, () => (armed = true));

        // Wait (by condition, not time) until the outer frames and the nested frames are all out.
        const done = parsed => {
          if (!parsed.complete) return false;
          const di = parsed.frames.findIndex(f => f.type === FRAME.DATA && f.streamId === 1);
          if (di === -1) return false;
          if (!parsed.frames.some(f => f.type === nested[kind].type && (f.type !== FRAME.HEADERS || f.streamId === 3)))
            return false;
          if (kind === "data") {
            const got = parsed.frames
              .filter(f => f.type === FRAME.DATA && f.streamId === 3)
              .reduce((n, f) => n + f.len, 0);
            if (got < nestedBody.length) return false;
          }
          return true;
        };
        let parsed;
        for (let tick = 0; tick < 400; tick++) {
          await new Promise(resolve => setImmediate(resolve));
          parsed = parseFrames(Buffer.concat(chunks));
          if (done(parsed)) break;
        }

        expect(issued).toBe(true);
        expectNestedAfterOuterUnit(parsed, kind, outer);
      } finally {
        sess.destroy();
      }
    },
  );

  // The same transport under a TLS socket. tls.connect({ socket: duplex }) is a native socket to
  // the session, but every write to it hands a TLS record to the Duplex, so it runs _write just
  // as synchronously. The frames are read from what a TLS server decrypts.
  // outer "connect": the nested call fires while the session hands the transport the bytes that
  // waited for the connect (the connection preface and SETTINGS). The session used to keep them
  // pending until that write returned, so a frame or a flush issued from inside it sent them again.
  function expectNestedAfterConnectFlush(bytes, parsed, kind) {
    expect(bytes.indexOf(PREFACE)).toBe(0);
    expect(bytes.indexOf(PREFACE, 1)).toBe(-1);
    expect(parsed.complete).toBe(true);
    expect(parsed.headerBlocksContiguous).toBe(true);
    expect(parsed.frames[0].type).toBe(FRAME.SETTINGS);
    expect(parsed.frames.filter(f => f.type === FRAME.SETTINGS).length).toBe(kind === "settings" ? 2 : 1);
    // The nested request is the session's first stream here.
    const after = parsed.frames.slice(1);
    if (kind === "request") {
      expect(after.filter(f => f.type === FRAME.HEADERS && f.streamId === 1).length).toBe(1);
    } else {
      expect(after.filter(f => f.type === nested[kind].type).length).toBe(1);
    }
  }
  const tlsCases = [
    ...["ping", "settings", "request", "data"].flatMap(kind => [
      [kind, "data"],
      [kind, "continuation"],
    ]),
    ["settings", "connect"],
    ["request", "connect"],
    ["settings", "connect behind a corked frame"],
  ];
  it.each(tlsCases)(
    "nested %s() issued during the outer %s write (transport under a TLSSocket)",
    async (kind, outer) => {
      const received = [];
      // Sent once every other frame is serialized, so it is the session's last frame: when the
      // server has it, it has them all. Nothing is held back, because this transport reports no
      // backpressure and both bodies fit the default flow-control windows.
      const lastPing = Buffer.from("LASTPING");
      const receivedAll = Promise.withResolvers();
      receivedAll.promise.catch(() => {});
      const server = tls.createServer({ ...TLS_CERT, ALPNProtocols: ["h2"] }, socket => {
        socket.on("error", () => {});
        socket.on("data", chunk => {
          received.push(chunk);
          if (Buffer.concat(received).includes(lastPing)) receivedAll.resolve();
        });
      });
      await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
      const raw = net.connect(server.address().port, "127.0.0.1");
      raw.on("error", () => {});
      let armed = false;
      let issued = false;
      let nestedResult;
      let sess;
      let socket;
      const transport = new Duplex({
        read() {},
        write(chunk, enc, cb) {
          if (armed && !issued) {
            issued = true;
            nestedResult = nested[kind].issue(sess);
          }
          raw.write(chunk, cb);
        },
      });
      transport.on("error", () => {});
      raw.on("data", chunk => transport.push(chunk));
      try {
        await once(raw, "connect");
        socket = tls.connect({ socket: transport, ALPNProtocols: ["h2"], ...TLS_OPTIONS });
        socket.on("error", () => {});
        if (outer.startsWith("connect")) {
          // Runs right before the session's own listener attaches the socket and flushes. Armed
          // for that tick only: the nested call has to fire from inside that flush.
          socket.once("secureConnect", () => {
            // The flush then writes this frame, with the waiting bytes ahead of it.
            if (outer !== "connect") sess.ping(Buffer.from("CORKPING"), () => {});
            armed = true;
            process.nextTick(() => (armed = false));
          });
        }
        sess = http2.connect("https://localhost", { createConnection: () => socket });
        sess.on("error", () => {});
        sess.once("close", () => receivedAll.reject(new Error("the session closed before the server had every frame")));
        await once(sess, "connect");
        expect(socket._handle).toBeTruthy();

        if (!outer.startsWith("connect")) await sendOuterRequest(sess, outer, () => (armed = true));
        expect(issued).toBe(true);
        // node sends a PING ahead of DATA frames that are still queued.
        if (kind === "data" && !nestedResult.writableFinished) await once(nestedResult, "finish");
        sess.ping(lastPing, () => {});
        await receivedAll.promise;

        const bytes = Buffer.concat(received);
        const parsed = parseFrames(bytes);
        parsed.frames = parsed.frames.filter(f => !(f.type === FRAME.PING && f.payload.equals(lastPing)));
        if (outer.startsWith("connect")) expectNestedAfterConnectFlush(bytes, parsed, kind);
        else expectNestedAfterOuterUnit(parsed, kind, outer);
      } finally {
        sess?.destroy();
        socket?.destroy();
        transport.destroy();
        raw.destroy();
        server.close();
      }
    },
  );
});

it("session.socket is undefined after the session is destroyed", async () => {
  const server = http2.createServer();
  await once(server.listen(0, "127.0.0.1"), "listening");
  const accepted = once(server, "session");
  const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    await once(client, "connect");
    const [session] = await accepted;
    // Read the getter while the socket is attached, so each session caches its proxy.
    const proxies = [client.socket, session.socket];
    const closed = Promise.all([once(client, "close"), new Promise(resolve => session.on("close", resolve))]);
    client.destroy();
    await closed;
    expect([client.socket, session.socket]).toEqual([undefined, undefined]);
    for (const proxy of proxies) {
      expect(() => proxy instanceof net.Socket).toThrow(expect.objectContaining({ code: "ERR_HTTP2_SOCKET_UNBOUND" }));
    }
  } finally {
    client.destroy();
    server.close();
  }
});

it.each([
  ["localhost", 443, "https://localhost"],
  ["LocalHost", 8443, "https://localhost:8443"],
  // Node throws ERR_INVALID_URL.
  ["no host", 443, "https://no host:443"],
])("originSet has the serialized origin of %s, port %d, until a 421", async (servername, remotePort, origin) => {
  const server = http2.createSecureServer(TLS_CERT);
  server.on("stream", stream => stream.respond({ ":status": 421 }, { endStream: true }));
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address();
  const socket = tls.connect({ ...TLS_OPTIONS, port, host: "127.0.0.1", ALPNProtocols: ["h2"] });
  const client = http2.connect(`https://localhost:${remotePort}`, { createConnection: () => socket });
  try {
    await once(client, "connect");
    Object.defineProperties(socket, { servername: { value: servername }, remotePort: { value: remotePort } });
    expect(client.originSet).toEqual([origin]);
    await once(client.request(), "response");
    expect(client.originSet).toEqual(servername === "no host" ? [origin] : []);
  } finally {
    client.destroy();
    server.close();
  }
});

it("originSet is undefined on a destroyed TLS session that never read it", async () => {
  const server = http2.createSecureServer({ ...TLS_CERT, allowHTTP1: false });
  const { promise: listening, resolve: onListening } = Promise.withResolvers();
  server.listen(0, onListening);
  await listening;
  try {
    const client = http2.connect(`https://localhost:${server.address().port}`, TLS_OPTIONS);
    const { promise: connected, resolve: onConnect, reject } = Promise.withResolvers();
    client.on("error", reject);
    client.on("connect", onConnect);
    await connected;
    const { promise: closed, resolve: onClose } = Promise.withResolvers();
    client.on("close", onClose);
    client.destroy();
    await closed;
    expect({ encrypted: client.encrypted, destroyed: client.destroyed, originSet: client.originSet }).toEqual({
      encrypted: true,
      destroyed: true,
      originSet: undefined,
    });
  } finally {
    server.close();
  }
});

it("a session over TLS whose peer reset is first seen by a write ends without a hang", async () => {
  // How the reset looks differs by kernel, in Node as well: a clean end on Linux (the failed send()
  // consumed the socket's error), ECONNRESET on Windows. Never EBADF.
  using dir = tempDir("h2-tls-write-sees-reset", {});
  const resetDoneFile = path.join(String(dir), "reset-done");
  const fixture = `
    const http2 = require("node:http2");
    const fs = require("node:fs");
    const state = { requested: false, sawResponse: false, streamClosed: false, sessionClosed: false, errors: [] };
    let reported = false;
    function report() {
      if (reported) return;
      reported = true;
      fs.writeSync(1, JSON.stringify(state) + "\\n");
      process.exit(0);
    }
    function closed() {
      if (state.streamClosed && state.sessionClosed) report();
    }
    const session = http2.connect("https://127.0.0.1:" + process.env.H2_PEER_PORT, { rejectUnauthorized: false });
    session.on("error", err => state.errors.push(err.code));
    session.on("close", () => {
      state.sessionClosed = true;
      closed();
    });
    session.on("remoteSettings", () => {
      // Block the loop until the parent has reset the connection. Nothing is
      // polled in between, so the request's write meets the reset first.
      fs.writeSync(1, "busy\\n");
      const cell = new Int32Array(new SharedArrayBuffer(4));
      const deadline = Date.now() + 30000;
      while (!fs.existsSync(process.env.RESET_DONE_FILE) && Date.now() < deadline) {
        Atomics.wait(cell, 0, 0, 5);
      }
      const req = session.request({ ":path": "/" });
      state.requested = true;
      req.on("response", () => (state.sawResponse = true));
      req.on("error", err => state.errors.push(err.code));
      req.on("close", () => {
        state.streamClosed = true;
        closed();
      });
      req.resume();
      req.end();
    });
    // Report whatever happened if the teardown never completes.
    setTimeout(report, 20000);
  `;
  const frame = (type, flags) => Buffer.from([0, 0, 0, type, flags, 0, 0, 0, 0]);
  // The raw TCP socket under the server's TLSSocket: resetting it sends the RST
  // with no TLS alert in front of it.
  let raw = null;
  const server = tls.createServer({ ...TLS_CERT, ALPNProtocols: ["h2"] }, socket => {
    socket.on("error", () => {});
    socket.write(frame(4, 0)); // empty SETTINGS
    socket.once("data", () => socket.write(frame(4, 1))); // ACK the client's SETTINGS
  });
  server.on("connection", socket => {
    raw = socket;
    socket.on("error", () => {});
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", fixture],
      env: { ...bunEnv, H2_PEER_PORT: String(server.address().port), RESET_DONE_FILE: resetDoneFile },
      stdout: "pipe",
      stderr: "pipe",
    });
    const stderrText = proc.stderr.text();
    let stdout = "";
    let reset = false;
    for await (const chunk of proc.stdout) {
      stdout += Buffer.from(chunk).toString();
      if (!reset && stdout.includes("busy\n")) {
        reset = true;
        const rawClosed = new Promise(resolve => raw.once("close", resolve));
        raw.resetAndDestroy();
        await rawClosed;
        fs.writeFileSync(resetDoneFile, "");
      }
    }
    const [stderr, exitCode] = await Promise.all([stderrText, proc.exited]);
    const lines = stdout.trim().split("\n");
    const state = JSON.parse(lines[lines.length - 1]);
    // Debug builds may write benign diagnostics to stderr, so it is only shown
    // when the fixture failed.
    expect({
      reset,
      ...state,
      errors: state.errors.filter(code => code !== "ECONNRESET" && code !== "EPIPE"),
      failureDetail: exitCode === 0 ? "" : stderr,
    }).toEqual({
      reset: true,
      requested: true,
      sawResponse: false,
      streamClosed: true,
      sessionClosed: true,
      errors: [],
      failureDetail: "",
    });
    expect(exitCode).toBe(0);
  } finally {
    server.close();
  }
});

describe("http2 server responses", () => {
  /** Runs `handler` on one request and resolves with what the client saw. */
  async function roundTrip(handler, requestHeaders = {}) {
    const server = http2.createServer();
    server.on("stream", (stream, headers) => {
      stream.on("error", () => {});
      handler(stream, headers);
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const seen = { status: undefined, body: "", error: undefined };
      const req = client.request({ ":path": "/", ...requestHeaders });
      req.on("response", headers => (seen.status = headers[":status"]));
      req.on("error", err => (seen.error = err.message));
      req.setEncoding("utf8").on("data", chunk => (seen.body += chunk));
      await new Promise(resolve => req.on("close", resolve));
      return seen;
    } finally {
      client.destroy();
      server.close();
    }
  }
  const codeOf = fn => {
    try {
      fn();
      return "ok";
    } catch (err) {
      return err.code;
    }
  };

  it("sentHeaders is undefined until respond()", async () => {
    const sent = [];
    await roundTrip(
      stream => {
        sent.push(stream.sentHeaders);
        stream.respond({ ":status": 200, "x-a": "1" }, { sendDate: false });
        sent.push({ ...stream.sentHeaders });
        stream.end();
      },
      { authorization: "Bearer secret" },
    );
    expect(sent).toEqual([undefined, { ":status": 200, "x-a": "1" }]);
  });

  it("sentHeaders of a pushed stream is the PUSH_PROMISE block on the server and undefined on the client", async () => {
    const server = http2.createServer();
    const serverSide = Promise.withResolvers();
    server.on("stream", stream => {
      stream.pushStream({ ":path": "/pushed" }, (err, pushed) => {
        if (err) return serverSide.reject(err);
        serverSide.resolve(pushed.sentHeaders[":path"]);
        pushed.respond({ ":status": 200 });
        pushed.end();
      });
      stream.respond({ ":status": 200 });
      stream.end();
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const clientSide = new Promise(resolve => client.on("stream", pushed => resolve(pushed.sentHeaders)));
      client.request({ ":path": "/" }).resume();
      expect([await serverSide.promise, await clientSide]).toEqual(["/pushed", undefined]);
    } finally {
      client.destroy();
      server.close();
    }
  });

  it("validates :status like Node", async () => {
    const file = import.meta.path;
    let codes;
    const seen = await roundTrip(stream => {
      codes = {
        "additionalHeaders '101'": codeOf(() => stream.additionalHeaders({ ":status": "101" })),
        "additionalHeaders '200'": codeOf(() => stream.additionalHeaders({ ":status": "200" })),
        "respond 100": codeOf(() => stream.respond({ ":status": 100 })),
        "respond 101": codeOf(() => stream.respond({ ":status": 101 })),
        "respond 600": codeOf(() => stream.respond({ ":status": 600 })),
        "respondWithFile '204'": codeOf(() => stream.respondWithFile(file, { ":status": "204" })),
        "respondWithFile 102": codeOf(() => stream.respondWithFile(file, { ":status": 102 })),
        "respondWithFD '304'": codeOf(() => stream.respondWithFD(0, { ":status": "304" })),
        "respondWithFD 600": codeOf(() => stream.respondWithFD(0, { ":status": 600 })),
        "additionalHeaders '103'": codeOf(() => stream.additionalHeaders({ ":status": "103" })),
      };
      stream.respond({ ":status": "201" });
      stream.end();
    });
    expect(codes).toEqual({
      "additionalHeaders '101'": "ERR_HTTP2_STATUS_101",
      "additionalHeaders '200'": "ERR_HTTP2_INVALID_INFO_STATUS",
      "respond 100": "ERR_HTTP2_STATUS_INVALID",
      "respond 101": "ERR_HTTP2_STATUS_INVALID",
      "respond 600": "ERR_HTTP2_STATUS_INVALID",
      "respondWithFile '204'": "ERR_HTTP2_PAYLOAD_FORBIDDEN",
      "respondWithFile 102": "ERR_HTTP2_STATUS_INVALID",
      "respondWithFD '304'": "ERR_HTTP2_PAYLOAD_FORBIDDEN",
      "respondWithFD 600": "ERR_HTTP2_STATUS_INVALID",
      "additionalHeaders '103'": "ok",
    });
    expect(seen).toEqual({ status: 201, body: "", error: undefined });
  });

  it.each([
    { parent: -1 },
    { weight: 0 },
    { parent: "x" },
    { silent: 1 },
    { exclusive: 1 },
    { signal: {} },
    { endStream: 0 },
    { endStream: null },
  ])("respond() ignores %j", async options => {
    const seen = await roundTrip(stream => {
      stream.respond({ ":status": 200 }, options);
      stream.end("ok");
    });
    expect(seen).toEqual({ status: 200, body: "ok", error: undefined });
  });

  it.each([5, true, "str"])("respond() throws when options is %j", async options => {
    let code;
    const seen = await roundTrip(stream => {
      code = codeOf(() => stream.respond({ ":status": 200 }, options));
      stream.respond({ ":status": 500 });
      stream.end();
    });
    expect({ code, ...seen }).toEqual({ code: "ERR_INVALID_ARG_TYPE", status: 500, body: "", error: undefined });
  });

  it("respondWithFile() and respondWithFD() ignore endStream", async () => {
    using dir = tempDir("http2-file-end-stream", { "file.txt": "file body" });
    const file = path.join(String(dir), "file.txt");
    expect(await roundTrip(stream => stream.respondWithFile(file, {}, { endStream: true }))).toEqual({
      status: 200,
      body: "file body",
      error: undefined,
    });
    const fd = fs.openSync(file, "r");
    try {
      expect(await roundTrip(stream => stream.respondWithFD(fd, {}, { endStream: true }))).toEqual({
        status: 200,
        body: "file body",
        error: undefined,
      });
    } finally {
      fs.closeSync(fd);
    }
  });

  it("respondWithFile() on a directory resets the stream without sending headers", async () => {
    using dir = tempDir("http2-file-directory", {});
    const serverError = Promise.withResolvers();
    const seen = await roundTrip(stream => {
      stream.on("error", err => serverError.resolve(err.code));
      stream.respondWithFile(String(dir));
    });
    expect({ serverError: await serverError.promise, ...seen }).toEqual({
      serverError: "ERR_HTTP2_SEND_FILE",
      status: undefined,
      body: "",
      error: "Stream closed with error code NGHTTP2_INTERNAL_ERROR",
    });
  });
});

// Once a paused stream has closed on the wire, only the session can end its empty readable side.
describe.concurrent("a paused server stream", () => {
  function record(emitter, events, names, prefix = "") {
    for (const name of names) emitter.on(name, () => events.push(prefix + name));
  }

  async function withClient(server, body) {
    let client;
    try {
      await once(server.listen(0, "127.0.0.1"), "listening");
      client = http2.connect(`http://127.0.0.1:${server.address().port}`);
      return await body(client);
    } finally {
      client?.destroy();
      server.close();
    }
  }

  // The PING is acknowledged after the server has processed everything the client sent before it.
  async function settled(client, req) {
    req.resume();
    await once(req, "close");
    await new Promise((resolve, reject) => client.ping(err => (err ? reject(err) : resolve())));
  }

  function respond(stream) {
    stream.respond({ ":status": 200 });
    stream.end("hello");
  }

  it("emits 'end' and 'close' when the request has no body", async () => {
    const events = [];
    const server = http2.createServer();
    server.on("stream", stream => {
      stream.pause();
      record(stream, events, ["end", "close"]);
      respond(stream);
    });
    await withClient(server, async client => {
      await settled(client, client.request({ ":path": "/" }));
      expect(events).toEqual(["end", "close"]);
    });
  });

  it("still emits 'finish' when it responds after the request ended", async () => {
    // END_STREAM closes the stream inside end(). An 'end' right then would destroy it before 'finish'.
    const events = [];
    const server = http2.createServer();
    server.on("stream", stream => {
      stream.pause();
      record(stream, events, ["end", "finish", "close"]);
      setImmediate(() => {
        stream.respond({ ":status": 200 });
        stream.end("hello", err => events.push(err ? err.code : "end callback"));
      });
    });
    await withClient(server, async client => {
      await settled(client, client.request({ ":path": "/" }));
      // Node emits 'end' before 'finish', Bun after it.
      expect({ last: events.at(-1), all: events.toSorted() }).toEqual({
        last: "close",
        all: ["close", "end", "end callback", "finish"],
      });
    });
  });

  it("emits 'end' and 'close' when it was paused after its last chunk", async () => {
    const events = [];
    let req;
    const server = http2.createServer();
    server.on("stream", stream => {
      record(stream, events, ["end", "close"]);
      stream.on("data", () => {
        stream.pause();
        req.end();
      });
      respond(stream);
    });
    await withClient(server, async client => {
      req = client.request({ ":path": "/", ":method": "POST" });
      req.write("body");
      await settled(client, req);
      expect(events).toEqual(["end", "close"]);
    });
  });

  it("finishes the compat request and response that wrap it", async () => {
    const events = [];
    const server = http2.createServer((req, res) => {
      req.pause();
      record(req, events, ["close"], "req ");
      record(res, events, ["finish", "close"], "res ");
      res.end("hello");
    });
    await withClient(server, async client => {
      await settled(client, client.request({ ":path": "/" }));
      expect(events).toEqual(["req close", "res finish", "res close"]);
    });
  });

  it("keeps unread data until it's read", async () => {
    const events = [];
    let stream;
    const server = http2.createServer();
    server.on("stream", serverStream => {
      stream = serverStream;
      stream.pause();
      record(stream, events, ["end", "close"]);
      respond(stream);
    });
    await withClient(server, async client => {
      const req = client.request({ ":path": "/", ":method": "POST" });
      req.end("body");
      await settled(client, req);
      expect({ events, destroyed: stream.destroyed, readableLength: stream.readableLength }).toEqual({
        events: [],
        destroyed: false,
        readableLength: 4,
      });
      const closed = once(stream, "close");
      expect(String(stream.read())).toBe("body");
      await closed;
      expect(events).toEqual(["end", "close"]);
    });
  });
});

describe.concurrent("a response with no body, sent after the request ended", () => {
  async function post(server) {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    try {
      const req = client.request({ ":path": "/", ":method": "POST" });
      req.end("body");
      await once(req.resume(), "close");
    } finally {
      client.destroy();
      server.close();
    }
  }

  it.each([
    ["respond({ ':status': 204 })", stream => stream.respond({ ":status": 204 })],
    [
      "respond({ ':status': 200 }, { endStream: true })",
      stream => stream.respond({ ":status": 200 }, { endStream: true }),
    ],
  ])("%s emits 'finish' and 'close' but not 'aborted'", async (_, respond) => {
    const events = [];
    const { promise: closed, resolve } = Promise.withResolvers();
    const server = http2.createServer();
    server.on("stream", stream => {
      for (const name of ["aborted", "finish", "close"]) stream.on(name, () => events.push(name));
      finished(stream, err => events.push(`finished(${err ? err.code : ""})`));
      stream.on("close", () => resolve(stream.aborted));
      stream.resume().on("end", () => respond(stream));
    });
    await post(server);
    expect({ aborted: await closed, events: events.toSorted() }).toEqual({
      aborted: false,
      events: ["close", "finish", "finished()"],
    });
  });

  it("doesn't mark the compat request as aborted", async () => {
    const { promise: closed, resolve } = Promise.withResolvers();
    const onAborted = mock();
    const server = http2.createServer((req, res) => {
      req.on("aborted", onAborted);
      req.on("close", () => resolve(req.aborted));
      req.resume().on("end", () => {
        res.writeHead(204);
        res.end();
      });
    });
    await post(server);
    expect({ aborted: await closed, emitted: onAborted.mock.calls.length }).toEqual({ aborted: false, emitted: 0 });
  });
});

// The peer is a hand-written HTTP/2 framer, so each test controls which frames arrive before the RST_STREAM.
describe.concurrent("RST_STREAM from the peer while the readable side is open", () => {
  const { NGHTTP2_NO_ERROR, NGHTTP2_CANCEL } = http2.constants;
  const FRAME_HEADERS = 1;
  const FRAME_SETTINGS = 4;
  const FRAME_PING = 6;
  const FLAG_ACK = 1;
  const BODY = Buffer.alloc(100, "a");
  // HPACK: ":status: 200".
  const RESPONSE_HEADERS = Buffer.from([0x88]);
  // HPACK: ":method: POST", ":scheme: http", ":path: /", ":authority: x".
  const REQUEST_HEADERS = Buffer.from([0x83, 0x86, 0x84, 0x01, 0x01, 0x78]);
  // HPACK: "x: y".
  const TRAILERS = Buffer.from([0x00, 0x01, 0x78, 0x01, 0x79]);
  const SERVER_PREFACE = Buffer.concat([
    new http2utils.SettingsFrame(false).data,
    new http2utils.SettingsFrame(true).data,
  ]);
  const rstStream = (id, code) => {
    const payload = Buffer.alloc(4);
    payload.writeUInt32BE(code, 0);
    return Buffer.concat([new http2utils.Frame(4, 3, 0, id).data, payload]);
  };

  // Returns a function to feed the peer's input to. It calls onFrame(type, flags, streamId) for
  // every complete frame.
  function frameReader(prefaceLength, onFrame) {
    let buffered = Buffer.alloc(0);
    return chunk => {
      buffered = Buffer.concat([buffered, chunk]);
      if (prefaceLength > 0) {
        if (buffered.length < prefaceLength) return;
        buffered = buffered.subarray(prefaceLength);
        prefaceLength = 0;
      }
      while (buffered.length >= 9) {
        const length = buffered.readUIntBE(0, 3);
        if (buffered.length < 9 + length) break;
        onFrame(buffered[3], buffered[4], buffered.readUInt32BE(5) & 0x7fffffff);
        buffered = buffered.subarray(9 + length);
      }
    };
  }

  const ping = session =>
    new Promise((resolve, reject) => session.ping(Buffer.alloc(8), err => (err ? reject(err) : resolve())));
  // The peer writes the reset before it acks the first PING, so the session has read the reset
  // when that ping returns. The session handles a reset in process.nextTick(): the second round
  // trip lets that run.
  async function resetWasHandled(session) {
    await ping(session);
    await ping(session);
  }

  // events.once() rejects when 'error' comes first, so it cannot wait for the 'close' of a
  // stream that is destroyed with an error.
  const closed = stream => new Promise(resolve => stream.once("close", resolve));

  function recordEvents(stream, names) {
    const events = [];
    for (const name of names) stream.on(name, () => events.push(name));
    return events;
  }

  // Runs `run(client, req, events, framesFromClient)` against a raw server that answers each
  // request with `responseFrames(id)`. `framesFromClient` lists "type#streamId" for the frames the
  // client sent, apart from SETTINGS, PING and HEADERS.
  async function withRawServer(responseFrames, requestArgs, run, { sessionErrors = [] } = {}) {
    const framesFromClient = [];
    const server = net.createServer(socket => {
      socket.on("error", () => {});
      socket.write(SERVER_PREFACE);
      socket.on(
        "data",
        frameReader(http2utils.kClientMagic.length, (type, flags, id) => {
          if (type === FRAME_PING) {
            if ((flags & FLAG_ACK) === 0) socket.write(new http2utils.PingFrame(true).data);
          } else if (type === FRAME_HEADERS) {
            socket.write(Buffer.concat(responseFrames(id)));
          } else if (type !== FRAME_SETTINGS) {
            framesFromClient.push(`${type}#${id}`);
          }
        }),
      );
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${server.address().port}`);
    const seenSessionErrors = [];
    client.on("error", err => seenSessionErrors.push(err.message));
    try {
      const req = client.request(...requestArgs);
      const events = recordEvents(req, ["response", "trailers", "aborted", "end", "error", "close"]);
      await run(client, req, events, framesFromClient);
      expect(seenSessionErrors).toEqual(sessionErrors);
    } finally {
      client.destroy();
      server.close();
    }
  }

  const responseThenReset = code => id => [
    new http2utils.HeadersFrame(id, RESPONSE_HEADERS, 0, true).data,
    new http2utils.DataFrame(id, BODY).data,
    rstStream(id, code),
  ];

  it("delivers data received before RST_STREAM(NO_ERROR) to a 'data' listener added later", async () => {
    await withRawServer(responseThenReset(NGHTTP2_NO_ERROR), [{ ":path": "/" }], async (client, req, events) => {
      await once(req, "response");
      await resetWasHandled(client);
      // The stream is closed, but it isn't destroyed until it's read to 'end'.
      expect({
        events,
        closed: req.closed,
        destroyed: req.destroyed,
        rstCode: req.rstCode,
        readableLength: req.readableLength,
      }).toEqual({
        events: ["response"],
        closed: true,
        destroyed: false,
        rstCode: NGHTTP2_NO_ERROR,
        readableLength: BODY.length,
      });

      const chunks = [];
      req.on("data", chunk => chunks.push(chunk));
      await once(req, "close");
      expect({ body: Buffer.concat(chunks).toString(), events }).toEqual({
        body: BODY.toString(),
        events: ["response", "end", "close"],
      });
    });
  });

  it("keeps the data for a paused reader until resume()", async () => {
    await withRawServer(responseThenReset(NGHTTP2_NO_ERROR), [{ ":path": "/" }], async (client, req, events) => {
      const chunks = [];
      req.pause();
      req.on("data", chunk => chunks.push(chunk));
      await once(req, "response");
      await resetWasHandled(client);
      expect({ received: chunks.length, events, destroyed: req.destroyed }).toEqual({
        received: 0,
        events: ["response"],
        destroyed: false,
      });

      req.resume();
      await once(req, "close");
      expect({ body: Buffer.concat(chunks).toString(), events }).toEqual({
        body: BODY.toString(),
        events: ["response", "end", "close"],
      });
    });
  });

  it("delivers a complete response followed by RST_STREAM(NO_ERROR) while the request is still open", async () => {
    // RFC 9113 8.1: a server that needs no more of the request sends its complete response and
    // then RST_STREAM(NO_ERROR). gRPC servers do this.
    const frames = id => [
      new http2utils.HeadersFrame(id, RESPONSE_HEADERS, 0, true).data,
      new http2utils.DataFrame(id, BODY).data,
      new http2utils.HeadersFrame(id, TRAILERS, 0, true, true).data,
      rstStream(id, NGHTTP2_NO_ERROR),
    ];
    const requestArgs = [{ ":path": "/", ":method": "POST" }, { endStream: false }];
    await withRawServer(frames, requestArgs, async (client, req, events) => {
      const chunks = [];
      req.pause();
      req.on("data", chunk => chunks.push(chunk));
      await once(req, "response");
      await resetWasHandled(client);
      expect({ received: chunks.length, events, destroyed: req.destroyed }).toEqual({
        received: 0,
        events: ["response", "trailers", "aborted"],
        destroyed: false,
      });

      req.resume();
      await once(req, "close");
      expect({ body: Buffer.concat(chunks).toString(), events }).toEqual({
        body: BODY.toString(),
        events: ["response", "trailers", "aborted", "end", "close"],
      });
    });
  });

  it("destroys the stream right away on RST_STREAM(CANCEL), without 'data' or 'end'", async () => {
    await withRawServer(responseThenReset(NGHTTP2_CANCEL), [{ ":path": "/" }], async (client, req, events) => {
      await once(req, "response");
      await resetWasHandled(client);
      const chunks = [];
      req.on("data", chunk => chunks.push(chunk));
      await ping(client);
      expect({ received: chunks.length, events, destroyed: req.destroyed, rstCode: req.rstCode }).toEqual({
        received: 0,
        events: ["response", "close"],
        destroyed: true,
        rstCode: NGHTTP2_CANCEL,
      });
    });
  });

  it("emits 'aborted', 'finish' and 'close' when the peer cancels an open request", async () => {
    const requestArgs = [{ ":path": "/", ":method": "POST" }, { endStream: false }];
    await withRawServer(responseThenReset(NGHTTP2_CANCEL), requestArgs, async (client, req, events) => {
      req.on("finish", () => events.push("finish"));
      await closed(req);
      expect(events.filter(name => name !== "response")).toEqual(["aborted", "finish", "close"]);
    });
  });

  // A server that answers an upload early ends the response and then sends RST_STREAM(NO_ERROR) (RFC 9113 §8.1).
  it("emits 'end', 'aborted', 'finish' and 'close' when the peer ends the response and then resets an open request", async () => {
    const requestArgs = [{ ":path": "/", ":method": "POST" }, { endStream: false }];
    const completeResponseThenReset = id => [
      new http2utils.HeadersFrame(id, RESPONSE_HEADERS, 0, true).data,
      new http2utils.DataFrame(id, BODY, 0, true).data,
      rstStream(id, NGHTTP2_NO_ERROR),
    ];
    await withRawServer(completeResponseThenReset, requestArgs, async (client, req, events) => {
      req.on("finish", () => events.push("finish"));
      req.resume();
      await closed(req);
      expect(events.filter(name => name !== "response")).toEqual(["end", "aborted", "finish", "close"]);
    });
  });

  // In Node the write() is an uncaught ERR_STREAM_WRITE_AFTER_END.
  it("without an 'error' listener, drops a write() after RST_STREAM(NO_ERROR) and still delivers the unread response", async () => {
    const requestArgs = [{ ":path": "/", ":method": "POST" }, { endStream: false }];
    await withRawServer(responseThenReset(NGHTTP2_NO_ERROR), requestArgs, async (client, req, events) => {
      await once(req, "response");
      await resetWasHandled(client);
      req.removeAllListeners("error");
      const written = Promise.withResolvers();
      expect(req.write("more of the upload", written.resolve)).toBe(false);
      expect((await written.promise)?.code).toBe("ERR_STREAM_WRITE_AFTER_END");
      const body = [];
      req.on("data", chunk => body.push(chunk));
      await closed(req);
      expect({ length: Buffer.concat(body).length, events }).toEqual({
        length: BODY.length,
        events: ["response", "aborted", "end", "close"],
      });
    });
  });

  it("state, endAfterHeaders and util.inspect() don't throw while a reset stream waits for its reader", async () => {
    await withRawServer(responseThenReset(NGHTTP2_NO_ERROR), [{ ":path": "/" }], async (client, req) => {
      await once(req, "response");
      await resetWasHandled(client);
      expect({ closed: req.closed, destroyed: req.destroyed }).toEqual({ closed: true, destroyed: false });
      expect(() => [req.state, util.inspect(req)]).not.toThrow();
      expect(req.endAfterHeaders).toBe(false);
    });
  });

  it.each([
    ["destroy()", undefined, ["response", "close"]],
    ["destroy(error)", new Error("boom"), ["response", "error", "close"]],
  ])("session.%s destroys a reset stream that still has unread data", async (_, error, expected) => {
    const run = async (client, req, events) => {
      await once(req, "response");
      await resetWasHandled(client);
      expect({ events, destroyed: req.destroyed }).toEqual({ events: ["response"], destroyed: false });

      const bothClosed = Promise.all([closed(req), closed(client)]);
      client.destroy(error);
      await bothClosed;
      expect({ events, rstCode: req.rstCode }).toEqual({ events: expected, rstCode: NGHTTP2_NO_ERROR });
    };
    const sessionErrors = error ? [error.message] : [];
    await withRawServer(responseThenReset(NGHTTP2_NO_ERROR), [{ ":path": "/" }], run, { sessionErrors });
  });

  it("destroy(error) after the reset keeps rstCode 0 and sends no RST_STREAM", async () => {
    const run = async (client, req, events, framesFromClient) => {
      await once(req, "response");
      await resetWasHandled(client);
      expect(req.destroyed).toBe(false);
      req.destroy(new Error("boom"));
      await closed(req);
      await resetWasHandled(client);
      expect({ events, rstCode: req.rstCode, framesFromClient }).toEqual({
        events: ["response", "error", "close"],
        rstCode: NGHTTP2_NO_ERROR,
        framesFromClient: [],
      });
    };
    await withRawServer(responseThenReset(NGHTTP2_NO_ERROR), [{ ":path": "/" }], run);
  });

  it("ends an open request when a Duplex transport delivers the reset and another chunk in one tick", async () => {
    // A session over a user-supplied Duplex reads from JS. The second chunk makes the native side
    // drop its entry for the stream before the session handles the reset.
    const transport = new Duplex({
      read() {},
      write(chunk, encoding, callback) {
        onClientBytes(chunk);
        callback();
      },
    });
    const onClientBytes = frameReader(http2utils.kClientMagic.length, (type, flags, id) => {
      if (type === FRAME_PING && (flags & FLAG_ACK) === 0) {
        setImmediate(() => transport.push(new http2utils.PingFrame(true).data));
      } else if (type === FRAME_HEADERS) {
        setImmediate(() => {
          transport.push(Buffer.concat(responseThenReset(NGHTTP2_NO_ERROR)(id)));
          transport.push(new http2utils.PingFrame(false).data);
        });
      }
    });
    transport.push(SERVER_PREFACE);
    const client = http2.connect("http://localhost", { createConnection: () => transport });
    const sessionErrors = [];
    client.on("error", err => sessionErrors.push(err));
    try {
      const req = client.request({ ":path": "/", ":method": "POST" }, { endStream: false });
      const events = recordEvents(req, ["aborted", "end", "error", "close"]);
      await once(req, "response");
      await resetWasHandled(client);
      expect({ events, destroyed: req.destroyed, readableLength: req.readableLength }).toEqual({
        events: ["aborted"],
        destroyed: false,
        readableLength: BODY.length,
      });

      const chunks = [];
      req.on("data", chunk => chunks.push(chunk));
      await once(req, "close");
      expect({ body: Buffer.concat(chunks).toString(), events, sessionErrors }).toEqual({
        body: BODY.toString(),
        events: ["aborted", "end", "close"],
        sessionErrors: [],
      });
    } finally {
      client.destroy();
      transport.destroy();
    }
  });

  // Runs `run(stream, events, chunks, framesFromServer)` for the server stream of a raw client that
  // sends a request with some data and then RST_STREAM(code). `onStream` sets the stream up
  // before any data. `framesFromServer` lists "type#streamId" for the frames the server sent,
  // apart from SETTINGS and PING.
  async function withRawClient(onStream, run, code = NGHTTP2_NO_ERROR) {
    const server = http2.createServer();
    const sessionErrors = [];
    server.on("sessionError", err => sessionErrors.push(err));
    const { promise: gotStream, resolve: resolveStream } = Promise.withResolvers();
    const events = [];
    const chunks = [];
    server.on("stream", stream => {
      for (const name of ["aborted", "end", "error", "close"]) stream.on(name, () => events.push(name));
      onStream(stream, chunks);
      resolveStream(stream);
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const socket = net.connect(server.address().port, "127.0.0.1");
    try {
      socket.on("error", () => {});
      const framesFromServer = [];
      let onPingAck;
      socket.on(
        "data",
        frameReader(0, (type, flags, id) => {
          if (type === FRAME_SETTINGS) {
            if ((flags & FLAG_ACK) === 0) socket.write(new http2utils.SettingsFrame(true).data);
          } else if (type === FRAME_PING) {
            if ((flags & FLAG_ACK) !== 0) onPingAck();
          } else {
            framesFromServer.push(`${type}#${id}`);
          }
        }),
      );
      const pingRoundTrip = () => {
        const { promise, resolve } = Promise.withResolvers();
        onPingAck = resolve;
        socket.write(new http2utils.PingFrame(false).data);
        return promise;
      };
      // Same two round trips as resetWasHandled(), from the peer's side.
      const settle = async () => {
        await pingRoundTrip();
        await pingRoundTrip();
      };
      socket.write(
        Buffer.concat([
          http2utils.kClientMagic,
          new http2utils.SettingsFrame(false).data,
          new http2utils.HeadersFrame(1, REQUEST_HEADERS, 0, true).data,
          new http2utils.DataFrame(1, BODY).data,
          rstStream(1, code),
        ]),
      );
      const stream = await gotStream;
      await settle();
      await run(stream, events, chunks, framesFromServer, settle, socket);
      expect(sessionErrors).toEqual([]);
    } finally {
      socket.destroy();
      server.close();
    }
  }

  const pausedWithDataListener = (stream, chunks) => {
    stream.pause();
    stream.on("data", chunk => chunks.push(chunk));
  };

  it("keeps the request data for a paused server stream", async () => {
    await withRawClient(pausedWithDataListener, async (stream, events, chunks) => {
      expect({ received: chunks.length, events, closed: stream.closed, destroyed: stream.destroyed }).toEqual({
        received: 0,
        events: ["aborted"],
        closed: true,
        destroyed: false,
      });

      stream.resume();
      await once(stream, "close");
      expect({ body: Buffer.concat(chunks).toString(), events, rstCode: stream.rstCode }).toEqual({
        body: BODY.toString(),
        events: ["aborted", "end", "close"],
        rstCode: NGHTTP2_NO_ERROR,
      });
    });
  });

  it("session.destroy() destroys a reset server stream that still has unread data", async () => {
    await withRawClient(pausedWithDataListener, async (stream, events, chunks) => {
      expect({ events, destroyed: stream.destroyed }).toEqual({ events: ["aborted"], destroyed: false });
      stream.session.destroy();
      await once(stream, "close");
      expect({ received: chunks.length, events, rstCode: stream.rstCode }).toEqual({
        received: 0,
        events: ["aborted", "close"],
        rstCode: NGHTTP2_NO_ERROR,
      });
    });
  });

  it("destroys a reset server stream with no reader when the socket closes", async () => {
    // read() from a one-time 'readable' listener: the stream was read, and nothing reads it now.
    const onStream = stream => stream.once("readable", () => stream.read(10));
    await withRawClient(onStream, async (stream, events, chunks, framesFromServer, settle, socket) => {
      expect({
        destroyed: stream.destroyed,
        readableDidRead: stream.readableDidRead,
        readableFlowing: stream.readableFlowing,
      }).toEqual({ destroyed: false, readableDidRead: true, readableFlowing: null });
      socket.destroy();
      await closed(stream);
      expect(events).toEqual(["aborted", "close"]);
    });
  });

  it("respond() throws on a reset server stream that still has unread data", async () => {
    await withRawClient(pausedWithDataListener, async (stream, events, chunks, framesFromServer, settle) => {
      expect({ closed: stream.closed, destroyed: stream.destroyed }).toEqual({ closed: true, destroyed: false });
      for (const respond of [
        () => stream.respond({ ":status": 200 }),
        () => stream.respondWithFile(import.meta.path),
        () => stream.respondWithFD(0),
      ]) {
        expect(respond).toThrow(expect.objectContaining({ code: "ERR_HTTP2_INVALID_STREAM" }));
      }
      await settle();
      expect({ framesFromServer, headersSent: stream.headersSent, events }).toEqual({
        framesFromServer: [],
        headersSent: false,
        events: ["aborted"],
      });
    });
  });

  it.each([
    ["doesn't emit 'aborted' after end(body)", "end", false],
    ["emits 'aborted' after write(body)", "write", true],
  ])("%s when the peer cancels with the body still queued", async (_, method, aborted) => {
    // Twice the flow-control window, so END_STREAM can't have left when the reset arrives.
    const body = Buffer.alloc(65535 * 2, "b");
    const onStream = stream => {
      stream.respond({ ":status": 200 });
      stream[method](body);
    };
    const run = async (stream, events) => {
      if (!stream.destroyed) await closed(stream);
      expect({ aborted: stream.aborted, emitted: events.includes("aborted") }).toEqual({ aborted, emitted: aborted });
    };
    await withRawClient(onStream, run, NGHTTP2_CANCEL);
  });
});

it.concurrent.each([
  ["stream", "boom", "() => {}"],
  ["response", `stream => (stream.respond({ ":status": 200 }), stream.end("ok"))`, "boom"],
])("an uncaught throw in a '%s' listener ends the process", async (_, onStream, onResponse) => {
  await expectToEndAtThrow(`
    const http2 = require("http2");
    const server = http2.createServer().on("stream", ${onStream}).listen(0, "127.0.0.1", () => {
      const client = http2.connect("http://127.0.0.1:" + server.address().port).on("error", () => {});
      client.request({ ":path": "/" }).on("response", ${onResponse}).on("error", () => {}).end();
    });`);
});

// No collection can free it, and the collector would count it until the next full one.
it.concurrent("DATA that waits for the flow-control window does not count as memory of the JS heap", async () => {
  const source = `
    import { heapStats } from "bun:jsc";
    import http2 from "node:http2";
    const body = Buffer.alloc(16 << 20);
    const server = http2.createServer().on("stream", stream => {
      stream.respond();
      Bun.gc(true);
      const before = heapStats().extraMemorySize;
      stream.end(body);
      console.log(heapStats().extraMemorySize - before < body.length / 2);
      process.exit(0);
    });
    server.listen(0, "127.0.0.1", () => http2.connect("http://127.0.0.1:" + server.address().port).request());`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], env: bunEnv, stderr: "inherit" });
  expect(await proc.stdout.text()).toBe("true\n");
  expect(await proc.exited).toBe(0);
});

it.concurrent("a write callback that throws is an uncaught exception, and the stream goes on", async () => {
  const source = `
    import http2 from "node:http2";
    const events = [];
    process.on("uncaughtException", error => events.push("uncaught " + error.message));
    const server = http2.createServer().on("stream", stream => {
      stream.respond();
      // Larger than the flow-control window, so that native code calls the callbacks.
      stream.write(Buffer.alloc(200_000), () => {
        throw new Error("boom");
      });
      stream.write(Buffer.alloc(200_000), () => events.push("second callback"));
      stream.end();
    });
    server.listen(0, "127.0.0.1", () => {
      let received = 0;
      const request = http2.connect("http://127.0.0.1:" + server.address().port).request();
      request.on("data", chunk => (received += chunk.length));
      request.on("end", () => {
        console.log(JSON.stringify({ received, events }));
        process.exit(0);
      });
    });`;
  await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], env: bunEnv, stderr: "inherit" });
  expect(await proc.stdout.json()).toEqual({ received: 400_000, events: ["uncaught boom", "second callback"] });
  expect(await proc.exited).toBe(0);
});

describe("pskCallback", () => {
  const psk = Buffer.alloc(16, 1);
  const suites = { ciphers: "PSK", maxVersion: "TLSv1.2" };

  async function request(key) {
    const names = [];
    const server = http2.createSecureServer(
      { ...suites, pskIdentityHint: "hint", pskCallback: (socket, identity) => (names.push(identity), psk) },
      (req, res) => res.end(`${req.httpVersion} ${req.socket.getCipher().name}`),
    );
    await once(server.listen(0, "127.0.0.1"), "listening");
    const session = http2.connect(`https://127.0.0.1:${server.address().port}`, {
      ...suites,
      checkServerIdentity() {},
      pskCallback: hint => (names.push(hint), { psk: key, identity: "alice" }),
    });
    try {
      await once(session, "connect");
      const body = await session.request().setEncoding("utf8").toArray();
      return { names, outcome: body.join("") };
    } catch (error) {
      return { names, outcome: error.code };
    } finally {
      session.destroy();
      server.close();
    }
  }

  it("serves a request", async () => {
    expect(await request(psk)).toEqual({ names: ["hint", "alice"], outcome: "2.0 ECDHE-PSK-CHACHA20-POLY1305" });
  });

  it("fails with the wrong key", async () => {
    expect(await request(Buffer.alloc(16, 2))).toEqual({
      names: ["hint", "alice"],
      outcome: "ERR_SSL_SSLV3_ALERT_BAD_RECORD_MAC",
    });
  });
});

it("request() on a client session that failed finds its socket until 'close'", async () => {
  const server = http2.createServer();
  server.on("stream", stream => stream.on("error", () => {}).respond());
  await once(server.listen(0, "127.0.0.1"), "listening");
  const session = http2.connect(`http://127.0.0.1:${server.address().port}`);
  try {
    session.on("error", () => {});
    const request = session.request();
    await once(request, "response");
    request.on("error", () => {});
    const closed = new Promise(resolve => session.once("close", resolve));
    const failed = once(session, "error");
    session.destroy(new Error("failed"));
    await failed;
    expect(session.socket).toBeUndefined();
    session.request().on("error", () => {});
    expect(session.socket.destroyed).toBe(false);
    await undefined;
    expect(session.socket).toBeUndefined();
    await closed;
    session.request().on("error", () => {});
    expect(session.socket).toBeUndefined();
  } finally {
    session.destroy();
    server.close();
  }
});

describe.each([
  // More than the kernel takes in one send.
  ["secureConnection", "TLSv1.3", 8 << 20],
  ["secureConnection", "TLSv1.2", 8 << 20],
])("a server whose '%s' listener ends the socket behind a pending write, %s", (event, maxVersion, size) => {
  it.each([
    ["end(data)", (socket, data) => socket.end(data)],
    ["end(data, destroy)", (socket, data) => socket.end(data, () => socket.destroy())],
    ["write(data), destroySoon()", (socket, data) => (socket.write(data), socket.destroySoon())],
  ])("serves no request after %s", async (_, turnAway) => {
    let requests = 0;
    const server = http2.createSecureServer(TLS_CERT, (req, res) => (requests++, res.end("secret")));
    server.on("sessionError", () => {});
    server.prependListener(event, socket => {
      socket.on("error", () => {});
      turnAway(socket, Buffer.alloc(size));
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const { port } = server.address();
    const client = tls.connect({ ...TLS_OPTIONS, port, host: "127.0.0.1", ALPNProtocols: ["h2"], maxVersion });
    try {
      // GET, https, / and the authority "x".
      const headers = new http2utils.HeadersFrame(1, Buffer.from([0x82, 0x87, 0x84, 1, 1, 0x78]), 0, true, true);
      client.write(Buffer.concat([http2utils.kClientMagic, new http2utils.SettingsFrame().data, headers.data]));
      await once(client, "secureConnect");
      const refusal = Buffer.from([0, 0, 4, 3, 0, 0, 0, 0, 1, 0, 0, 0, http2.constants.NGHTTP2_REFUSED_STREAM]);
      let tail = Buffer.alloc(0);
      await new Promise(resolve => {
        client.on("error", () => {}).once("close", resolve);
        client.on("data", chunk => {
          tail = Buffer.concat([tail.subarray(-refusal.length), chunk]);
          if (tail.includes(refusal) || tail.includes("secret")) resolve();
        });
      });
      expect(requests).toBe(0);
    } finally {
      client.destroy();
      server.close();
    }
  });
});

describe("a server whose socket is no longer writable", () => {
  const preface = Buffer.concat([http2utils.kClientMagic, new http2utils.SettingsFrame().data]);
  const request = id =>
    new http2utils.HeadersFrame(id, Buffer.from([0x82, 0x86, 0x84, 1, 1, 0x78]), 0, true, true).data;

  async function visit(server, requests, event = "close") {
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = net.connect(server.address().port, "127.0.0.1").on("error", () => {});
    try {
      client.write(Buffer.concat([preface, ...Array.from({ length: requests }, (_, i) => request(2 * i + 1))]));
      await new Promise((resolve, reject) => {
        const fail = () => reject(new Error(`closed before the session's '${event}'`));
        client.once("close", fail);
        server.once("session", session => {
          client.off("close", fail);
          session.once(event, resolve).once("close", fail);
        });
      });
    } finally {
      client.destroy();
      server.close();
    }
  }

  it("serves no request that follows destroy() in the same read", async () => {
    const served = [];
    let socket;
    const server = http2.createServer().on("connection", accepted => (socket = accepted));
    server.on("stream", stream => {
      served.push(stream.on("error", () => {}).id);
      socket.destroy();
    });
    await visit(server, 3);
    expect(served).toEqual([1]);
  });

  it("ends the session instead of refusing requests without limit", async () => {
    let served = 0;
    let destroyed = false;
    const server = http2.createServer(() => served++);
    server.on("sessionError", (_, session) => (destroyed = session.destroyed));
    server.prependListener("connection", socket => socket.on("error", () => {}).end(Buffer.alloc(8 << 20)));
    await visit(server, 20_000, "error");
    expect({ served, destroyed }).toEqual({ served: 0, destroyed: true });
  });
});
