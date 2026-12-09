import * as idna from "../../bun/url/idna.ts";
import { reading, unescape } from "../../bun/url/sets.ts";
import { Scheme, urlOfPath } from "../../bun/url/url.ts";
import { $CodedTypeError, $mustBe } from "./coded.ts";
import { resolve as resolveOnWindows } from "./node-path-win32.ts";
import { resolve } from "./node-path.ts";
import { URL } from "./url.ts";
import { decodeURIComponent } from "./uri.ts";

export { URL, URLSearchParams } from "./url.ts";

function pathIn(url: URL, isPlain: boolean, isOfWindows: boolean): string {
  const path = url.pathname, lower = path.toLowerCase();
  if (url.$url.scheme !== Scheme.File) throw new $CodedTypeError("ERR_INVALID_URL_SCHEME", "The URL must be of scheme file");
  if (isOfWindows) {
    if (lower.includes("%2f") || lower.includes("%5c")) throw new $CodedTypeError("ERR_INVALID_FILE_URL_PATH", "File URL path must not include encoded \\ or / characters");
    const all = decodeURIComponent(path.$$replaceAll("/", "\\")), letter = all.length > 2 ? all.charCodeAt(1) | 32 : 0;
    if (url.hostname !== "") return "\\\\" + domainToUnicode(url.hostname) + all;
    if (letter < 97 || letter > 122 || all[2] !== ":") throw new $CodedTypeError("ERR_INVALID_FILE_URL_PATH", "File URL path must be absolute");
    return all.slice(1);
  }
  if (url.hostname !== "") throw new $CodedTypeError("ERR_INVALID_FILE_URL_HOST", 'File URL host must be "localhost" or empty on linux');
  if (lower.includes("%2f")) throw new $CodedTypeError("ERR_INVALID_FILE_URL_PATH", "File URL path must not include encoded / characters");
  if (!isPlain) return decodeURIComponent(path);
  const out = new Uint8Array(path.length);
  return validUtf8(out.subarray(0, reading(path, true, bytes => unescape(bytes, out, false)))) ?? "";
}

export function fileURLToPath<T>(given: T, options?): string {
  const isPlain = !(options != null && "windows" in options && options.windows !== undefined), isOfWindows = isOn(options, "windows", false);
  return $asMade(given, (it): string => {
    if (it instanceof URL) return pathIn(it, isPlain, isOfWindows);
    if (typeof it !== "string") $mustBe("path", "of type string or an instance of URL", it);
    if (isPlain && !URL.canParse(it)) throw new $CodedTypeError("ERR_INVALID_URL_SCHEME", "The URL must be of scheme file");
    return pathIn(new URL(it), isPlain, isOfWindows);
  });
}

function urlOnWindows(path: string): URL {
  const isLong = path.startsWith("\\\\?\\UNC\\"), isShared = path.startsWith("\\\\"), slashed = (text: string): string => urlOfPath(text.$$replaceAll("\\", "/"))!.href.slice(7);
  if (isShared) {
    const from = isLong ? 8 : 2, end = path.indexOf("\\", from);
    if (end < 0) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'path' Missing UNC resource path. Received '" + path.$$replaceAll("\\", "\\\\") + "'");
    check(end > from && (isLong || path[2] !== "?"));
    return new URL("file://" + path.slice(from, end) + slashed(path.slice(end)));
  }
  const all = resolveOnWindows(path).$$replaceAll("\\", "/"), isDirectory = (path.endsWith("/") || path.endsWith("\\")) && !all.endsWith("/");
  return new URL("file://" + slashed((all.startsWith("/") ? "" : "/") + all + (isDirectory ? "/" : "")));
}

export function pathToFileURL<T>(given: T, options?): URL {
  const path = $asMade(given, (it): string => (typeof it === "string" ? it : $mustBe("path", "of type string", it)));
  if ($mentions("windows") && isOn(options, "windows", false)) return urlOnWindows(path);
  const all = resolve(path);
  return new URL(urlOfPath(path.endsWith("/") && !all.endsWith("/") ? all + "/" : all)!.href);
}

export function domainToASCII(domain: string): string {
  return URL.parse("ws://" + domain)?.hostname ?? "";
}

export function domainToUnicode(domain: string): string {
  return idna.domainToUnicode(domainToASCII(domain));
}

function isOn(options, name, otherwise: boolean): boolean {
  return options != null && name in options && options[name] != null ? !!options[name] : otherwise;
}

export function format<T>(given: T, options?): string {
  if (!$isOpened() && !$fits<URL>(given)) $leaveClosed("This is there for programs without types");
  return $asMade(given, (url): string => {
    if (!(url instanceof URL)) return check(false), "";
    if (options == null) return url.href;
    let text = url.protocol;
    if (url.href.startsWith(text + "//")) {
      text += "//";
      if (isOn(options, "auth", true) && url.username + url.password !== "") text += url.username + (url.password === "" ? "" : ":" + url.password) + "@";
      text += (isOn(options, "unicode", false) ? domainToUnicode(url.hostname) : url.hostname) + (url.port === "" ? "" : ":" + url.port);
    }
    return text + url.pathname + (isOn(options, "search", true) ? url.search : "") + (isOn(options, "fragment", true) ? url.hash : "");
  });
}

export function urlToHttpOptions(url: URL): Record<string, unknown> {
  const made = new $Record<unknown>();
  made.$isBare = true;
  if ($isUntyped() && $lookAside(url) !== null) made.$assign($lookAside(url)!);
  made.$set("protocol", url.protocol);
  made.$set("hostname", url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname);
  made.$set("hash", url.hash);
  made.$set("search", url.search);
  made.$set("pathname", url.pathname);
  made.$set("path", url.pathname + url.search);
  made.$set("href", url.href);
  if (url.port !== "") made.$set("port", Number(url.port));
  if (url.username + url.password !== "") made.$set("auth", decodeURIComponent(url.username) + ":" + decodeURIComponent(url.password));
  return made;
}
