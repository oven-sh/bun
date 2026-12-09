"use dough";
"use on demand";
// Whom to trust if nothing is said.
import { asciiLower, declassify, getenv, isFirstTo, latin1, load32 } from "dough";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { decodeLoosely } from "../simd/base64.ts";
import { fromHex, isEqual } from "./bytes.ts";
import { Store } from "./chain.ts";
import { Digest, digestOf, Hash } from "./hash.ts";
import { blocksIn } from "./keys.ts";
import type { Block } from "./keys.ts";
import { Reader, Tag } from "./reader.ts";
import type { Bytes } from "./reader.ts";
import mozilla from "./roots.txt" with { type: "text" };
import { canonical, Certificate, subjectOf } from "./x509.ts";

const BUNDLES =
  "/etc/ssl/certs/ca-certificates.crt /etc/pki/tls/certs/ca-bundle.crt /etc/ssl/ca-bundle.pem /etc/pki/tls/cert.pem " +
  "/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem /usr/local/etc/openssl/cert.pem /usr/local/share/ca-certificates/ca-certificates.crt";
const DIRECTORIES =
  "/etc/ssl/certs:/etc/pki/tls/certs:/usr/share/ca-certificates:/usr/local/share/certs:/etc/openssl/certs:/var/ssl/certs:/usr/local/etc/openssl/certs";
const FOR_SERVERS = fromHex("2b06010505070301");
const FOR_ANYTHING = fromHex("551d2500");

/** The last of `--use-system-ca`, `--use-openssl-ca` and `--use-bundled-ca` */
export const choice = { flag: "" };

export function usesBundled(): boolean {
  return choice.flag !== "--use-openssl-ca";
}

export function usesSystem(): boolean {
  return choice.flag === "--use-system-ca" || (usesBundled() && ["1", "true"].includes(getenv("NODE_USE_SYSTEM_CA") ?? ""));
}

class Once {
  private all: Bytes[] | null = null;
  constructor(private readonly load: () => Bytes[]) {}

  get(): Bytes[] {
    return (this.all ??= this.load()).slice();
  }
}

function textAt(path: string): string {
  try {
    return latin1(readFileSync(path));
  } catch {
    return "";
  }
}

function namesIn(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).map(entry => entry.name).sort().slice();
  } catch {
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

function lists(ids: Bytes): boolean {
  for (const all = new Reader(ids); !all.isEmpty(); ) {
    const id = all.contents(Tag.Id);
    if (isEqual(id, FOR_SERVERS) || isEqual(id, FOR_ANYTHING)) return true;
  }
  return false;
}

/** Null if it is none, or if what is noted behind it rules out servers */
function certificateIn(block: Block): Bytes | null {
  const both = new Reader(block.der), der = both.whole(Tag.Sequence);
  subjectOf(der);
  if (both.isEmpty()) return der;
  const notes = both.inside(Tag.Sequence), isLimited = notes.tag() === Tag.Sequence, trusted = notes.optional(Tag.Sequence);
  return (isLimited && !lists(trusted)) || lists(notes.optional(Tag.Explicit)) ? null : der;
}

/** `into` has those before the first that cannot be read. */
function collect(pem: string, into: Bytes[]): boolean {
  try {
    const { all, trouble } = blocksIn(pem, "CERTIFICATE");
    for (const block of all) {
      const der = certificateIn(block);
      if (der !== null) into.push(der);
    }
    return trouble === "";
  } catch {
    return false;
  }
}

function distinct(all: Bytes[], known: Bytes[]): Bytes[] {
  const seen = new Set<string>(known.map(der => latin1(der)));
  return all.filter(der => seen.size < seen.add(latin1(der)).size);
}

export const bundled = new Once(() =>
  mozilla.trimEnd().split("\n").map<Bytes>(line => {
    const der: Bytes = new Uint8Array(line.length);
    return der.subarray(0, decodeLoosely(new TextEncoder().encode(line), der));
  }),
);

export const extra = new Once(() => {
  const path = getenv("NODE_EXTRA_CA_CERTS") ?? "", all: Bytes[] = [];
  if (path === "") return all;
  let reason = "";
  try {
    const isWhole = collect(latin1(readFileSync(path)), all);
    reason = !isWhole ? "error:09000064:PEM routines:OPENSSL_internal:BAD_BASE64_DECODE" : all.length === 0 ? "error:10000009:SSL routines:OPENSSL_internal:PEM routines" : "";
    if (reason === "") reason = "error:0c00006d:ASN.1 encoding routines:OPENSSL_internal:DECODE_ERROR";
    else all.length = 0;
    for (const der of all) new Certificate(der);
    if (all.length > 0) return all;
  } catch {
    reason ||= isFile(path) ? "Permission denied" : namesIn(path).length > 0 ? "Is a directory" : "No such file or directory";
  }
  if (isFirstTo(0)) console.error("Warning: Ignoring extra certs from `" + path + "`, load failed: " + reason);
  return [];
});

/** It may be a pipe. */
let usualFile: string | null = null;

function textOfUsualFile(): string {
  return (usualFile ??= textAt(getenv("SSL_CERT_FILE") ?? "/etc/ssl/cert.pem"));
}

const inUsualFile = new Once(() => {
  const all: Bytes[] = [];
  return collect(textOfUsualFile(), all) ? distinct(all, usesBundled() ? bundled.get() : []) : [];
});

function directories(otherwise: string): string[] {
  return (getenv("SSL_CERT_DIR") ?? otherwise).split(":").filter(path => path !== "");
}

export const ofSystem = new Once(() => {
  const all: Bytes[] = [], seen = new Set<string>();
  const read = (text: string): void => void (seen.size < seen.add(text).size && collect(text, all));
  read(textOfUsualFile());
  if (getenv("SSL_CERT_FILE") == null) for (const path of BUNDLES.split(" ")) read(textAt(path));
  for (const directory of directories(DIRECTORIES)) {
    for (const path of namesIn(directory).map(name => directory + "/" + name)) if (isFile(path)) read(textAt(path));
  }
  return distinct(all, []);
});

/** Directories in which the name of a file comes from the subject */
function hashedFor(subject: Bytes): Bytes[] {
  const all: Bytes[] = [];
  try {
    for (const digest of [digestOf(Digest.Sha1, canonical(subject)), digestOf(Digest.Md5, subject)]) {
      for (const start of directories("/etc/ssl/certs").map(path => path + "/" + load32(digest, 0).toString(16).padStart(8, "0") + ".")) {
        for (let n = 0; isFile(start + n); n++) collect(textAt(start + n), all);
      }
    }
  } catch {}
  return distinct(all.filter(der => isEqual(subjectOf(der), subject)), []);
}

class Usual extends Store {
  private readonly asked = new Set<string>();

  named(subject: Bytes): Certificate[] {
    const known = super.named(subject);
    if (known.length > 0 || this.asked.size > 256 || this.asked.size === this.asked.add(latin1(subject)).size) return known;
    for (const der of hashedFor(subject)) this.enter(der);
    return super.named(subject);
  }
}

function loaded(): Bytes[] {
  return (usesBundled() ? bundled.get() : []).concat(inUsualFile.get()).concat(extra.get()).concat(usesSystem() ? ofSystem.get() : []);
}

let usual: Store | null = null;

export function usualStore(): Store {
  if (usual !== null) return usual;
  const store = (usual = new Usual());
  for (const der of loaded()) store.enter(der);
  return store;
}

function isHashed(name: string): boolean {
  const small = asciiLower(name) ?? "";
  return small.indexOf(".") === 8 && small.split("").every((c, i) => i === 8 || (i < 8 ? "0123456789abcdef" : "0123456789").includes(c));
}

const inUsualDirectory = new Once(() => {
  const all: Bytes[] = [], known = new Set<string>(loaded().map(der => latin1(subjectOf(der))));
  for (const directory of directories("/etc/ssl/certs")) {
    for (const path of namesIn(directory).filter(isHashed).map(name => directory + "/" + name)) if (isFile(path)) collect(textAt(path), all);
  }
  let found: Bytes[] = [];
  for (const subject of all.map(subjectOf)) if (known.size < known.add(latin1(subject)).size) found = found.concat(hashedFor(subject));
  return found;
});

function everyRoot(): Bytes[] {
  try {
    return loaded().concat(inUsualDirectory.get());
  } catch {
    return [];
  }
}

/** What is where OpenSSL looks */
export function ofOpenSsl(): Bytes[] {
  return inUsualFile.get().concat(inUsualDirectory.get());
}

let digest: Uint8Array | null = null;

export function digestOfUsualStore(): Uint8Array {
  if (digest !== null) return digest.slice();
  const all = new Hash(Digest.Sha256);
  for (const each of distinct(everyRoot(), []).map(der => latin1(der)).sort().slice()) all.update(new TextEncoder().encode(each));
  return (digest = declassify(all.finish()).slice()).slice();
}
