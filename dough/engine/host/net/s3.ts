"use dough";
// Bun.S3Client
import { CONTENT_LENGTH, CONTENT_TYPE, ETAG, LAST_MODIFIED } from "../../../bun/http/fields.ts";
import { byExtension, OTHER } from "../../../bun/http/mime.ts";
import { METHODS } from "../../../bun/http/request-head.ts";
import { bytesIn } from "../../../bun/net/bytewise.ts";
import { Bytes, Reused, WORTH_REUSING } from "../../../bun/net/queue.ts";
import { escaped } from "../../../bun/s3/signing.ts";
import { Manner } from "../../../bun/s3/upload.ts";
import type { Element } from "../../../bun/s3/xml.ts";
import { parseDate } from "../../builtins/date-parse.ts";
import { DateObject } from "../../builtins/date.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, Loose, P, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { throwCoded } from "../../web/dom-exception.ts";
import { Printable, Printer } from "../inspect.ts";
import { eachGlobal, former } from "../renewal.ts";
import { ReadableObject } from "../streams/readable.ts";
import { bytesOf, expose } from "../system.ts";
import { blobFrom, BlobObject, textOf, UNKNOWN } from "./blob.ts";
import { Remote, remotes } from "./remote.ts";
import { Message } from "./body.ts";
import { archives } from "./file-blobs.ts";
import { streamFrom } from "./incoming.ts";
import { methodNamed } from "./response.ts";
import { credentialsOfEnvironment, int32In, LONGEST_PART, Terms, textIn } from "./s3-options.ts";
import { Answer, ask, download, expectSigned, Extras, Failure } from "./s3-request.ts";
import { NetworkSink, writerFor } from "./s3-sink.ts";
import { files, isBinary, Native, newUint8Array, option, promiseOf, refuse, then, typeErrorWith } from "./shared.ts";

const shapes = { file: E.NO_SHAPE, stat: E.NO_SHAPE, client: E.NO_SHAPE };
eachGlobal<E.Shape>(it => former(shapes.file, (shapes.file = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.stat, (shapes.stat = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.client, (shapes.client = it)), () => E.NO_SHAPE);

/** What follows the scheme, if there is one */
function keyIn(name: string): string {
  let key = name.slice(name.includes("://") && name.indexOf("/") > name.indexOf("://") ? name.indexOf("://") + 2 : 0);
  if (key.endsWith("\\")) key = key.slice(0, -1);
  return key.startsWith("/") || key.startsWith("\\") ? key.slice(1) : key;
}

function decoded(field: string | null): string {
  return textOf(bytesIn(field ?? ""));
}

class StatObject extends Loose {
  readonly etag: string;
  readonly type: string;
  readonly modified: JS;

  constructor(
    answer: Answer,
    readonly size: number,
  ) {
    super(shapes.stat);
    this.etag = decoded(answer.fields.get(ETAG));
    this.type = decoded(answer.fields.get(CONTENT_TYPE));
    this.modified = new DateObject(E.rootShape(realm.intrinsic("Date.prototype")), parseDate(answer.fields.get(LAST_MODIFIED) ?? ""));
  }
}

function sizeIn(answer: Answer): number {
  const text = answer.fields.get(CONTENT_LENGTH) ?? "";
  return [...text].every(c => c >= "0" && c <= "9") ? Number(text) : 0;
}

/** `make` returns what has gone wrong, or the value. */
function settled(path: string | null, start: (then: Own<(answer: Answer) => void>) => void, make: Own<(answer: Answer) => JS | Failure>): JSPromise {
  const promise = E.newPromise();
  start(answer =>
    E.attempt<void>(
      () => {
        const made = make(answer);
        if (made instanceof Failure) promise.reject(made.toError(path));
        else promise.resolve(made);
      },
      thrown => promise.reject(thrown),
    ),
  );
  return promise;
}

function isAmong(answer: Answer, ...statuses: int[]): boolean {
  return answer.failure === null && statuses.includes(answer.status);
}

class Stored extends Remote {
  constructor(
    name: string,
    readonly terms: Terms,
  ) {
    super(name, keyIn(name));
  }

  get shape(): E.Shape {
    return shapes.file;
  }

  private part(blob: BlobObject): Extras {
    const extras = new Extras(), { offset, size } = blob;
    if (size !== UNKNOWN) extras.range = "bytes=" + offset + "-" + (offset + Math.max(size - 1, 0));
    else if (offset > 0) extras.range = "bytes=" + offset + "-";
    return extras;
  }

  read(blob: BlobObject): JSPromise {
    return settled(
      this.name,
      then => ask(this.terms.credentials, this.terms.errand("GET", this.key), this.part(blob), then),
      answer => (isAmong(answer, 200, 204, 206) ? newUint8Array(answer.body.take()) : answer.complaint(true)),
    );
  }

  stream(blob: BlobObject): ReadableObject {
    return streamFrom(download(this.terms.credentials, this.terms.errand("GET", this.key), this.part(blob)));
  }

  private look(make: Own<(answer: Answer) => JS | Failure>): JSPromise {
    return settled(this.key, then => ask(this.terms.credentials, this.terms.errand("HEAD", this.key), new Extras(), then), make);
  }

  exists(): JSPromise {
    return this.look(answer => (isAmong(answer, 200, 404) ? answer.status === 200 : answer.complaint(true)));
  }

  size(): JSPromise {
    return this.look(answer => (isAmong(answer, 200) ? sizeIn(answer) : answer.complaint(true)));
  }

  stat(): JSPromise {
    return this.look(answer => (isAmong(answer, 200) ? new StatObject(answer, sizeIn(answer)) : answer.complaint(true)));
  }

  unlink(options: JS): JSPromise {
    const terms = this.terms.with(options);
    return settled(
      this.name,
      then => ask(terms.credentials, terms.errand("DELETE", this.key), new Extras(), then),
      answer => isAmong(answer, 200, 204) || answer.complaint(true),
    );
  }

  private typeOf(blob: BlobObject): string {
    return blob.contentType || (byExtension(this.name) ?? OTHER);
  }

  private put(to: BlobObject, body: Bytes, name: string | null, terms: Terms): JSPromise {
    const extras = new Extras();
    extras.body = body;
    return settled(
      body.bytes.length === 0 ? this.name : name || null,
      then => ask(terms.credentials, terms.describing("PUT", this.key, this.typeOf(to)), extras, then),
      answer => (isAmong(answer, 200) ? body.bytes.length : answer.complaint(false)),
    );
  }

  private pipe(to: BlobObject, stream: ReadableObject, terms: Terms, manner: Manner): JSPromise {
    return new NetworkSink(terms.credentials, terms.describing("PUT", this.key, this.typeOf(to)), manner).pipe(stream);
  }

  private store(to: BlobObject, data: JS, terms: Terms): JS {
    if (data instanceof JSPromise) return then(data, bytes => this.store(to, bytes, terms));
    if (data instanceof ReadableObject) return this.pipe(to, data, terms, terms.manner);
    if (isBinary(data) && E.byteCount(bytesOf(data, "data").length) >= WORTH_REUSING) return this.put(to, Reused.of(bytesOf(data, "data")), null, terms);
    const from = blobFrom(data, false);
    if (from.isInMemory && from.size <= LONGEST_PART) return this.put(to, new Bytes(from.view()), from.name, terms);
    if (from.isInMemory) return this.pipe(to, from.toStream(), terms, terms.manner);
    return this.pipe(to, from.toStream(), terms, this.terms.manner);
  }

  write(to: BlobObject, data: JS, options: JS): JS {
    return promiseOf(() => {
      const terms = this.terms.with(options);
      const packed = archives.write === undefined ? undefined : E.callWith(archives.write, undefined, [undefined, data]);
      return this.store(to, data instanceof Message ? data.take() : (packed ?? data), terms);
    });
  }

  writer(blob: BlobObject, options: JS): JSObject {
    if (!(options instanceof JSObject)) {
      const errand = this.terms.errand("PUT", this.key);
      errand.type = this.typeOf(blob);
      return writerFor(new NetworkSink(this.terms.credentials, errand, new Manner()));
    }
    const type = option(options, "type");
    if (type != null && typeof type !== "string") refuse("Expected options.type to be a string for 'write'.");
    if (type != null && type !== "") blob.setLongType(type);
    for (const name of ["contentDisposition", "contentEncoding"] as Atom[]) {
      const v = option(options, name);
      if (v != null && typeof v !== "string") refuse("Expected options." + name + " to be a string for 'write'.");
    }
    const terms = this.terms.with(options), errand = terms.describing("PUT", this.key, this.typeOf(blob));
    errand.acl = "";
    return writerFor(new NetworkSink(terms.credentials, errand, terms.manner));
  }

  link(seconds: int): string {
    return expectSigned(this.terms.credentials.sign(new Terms(this.terms.credentials).errand("GET", this.key), seconds)).url;
  }

  presign(args: Args, at: int): JS {
    const options = args.at(at);
    if (args.length <= at) return expectSigned(this.terms.credentials.sign(this.terms.errand("GET", this.key), 86400)).url;
    const given = options instanceof JSObject ? option(options, "method") : undefined;
    const method = given == null || given === "" ? 0 : typeof given === "string" ? methodNamed(given) : -1;
    if (method < 0) refuse("method must be GET, PUT, DELETE or HEAD when using s3 protocol");
    const seconds = (options instanceof JSObject ? int32In(options, "expiresIn") : null) ?? 86400;
    if (seconds <= 0) refuse("expiresIn must be greater than 0");
    const terms = this.terms.with(options);
    return expectSigned(terms.credentials.sign(terms.describing(given == null || given === "" ? "GET" : METHODS[method], this.key, terms.type), seconds)).url;
  }

  get bucket(): JS {
    const key = this.key.startsWith("/") ? this.key.slice(1) : this.key;
    return this.terms.credentials.bucket || key.slice(0, Math.max(key.indexOf("/"), 0)) || undefined;
  }

  print(to: Printer, blob: BlobObject): void {
    const { bucket } = this.terms;
    to.pretty("<r>S3Ref<r> (");
    to.tinted("\x1b[32m", '"' + (bucket === "" ? "" : bucket + "/") + this.key + '"');
    to.pretty(")<r> {");
    to.indented(() => {
      if (blob.type !== "") {
        to.line("type<d>:<r> ");
        to.tinted("\x1b[32m", '"' + blob.type + '"');
        to.comma();
      }
      if (blob.offset > 0) {
        if (blob.type !== "") to.newLine();
        else to.writeIndent();
        to.pretty("offset<d>:<r> <yellow>" + blob.offset + "<r>");
        to.comma();
      }
      this.terms.printMembers(to);
    });
    to.line("}");
    to.resetLine();
  }
}

// ── lists ──

function queryFor(options: JS): string {
  if (!(options instanceof JSObject)) return "?list-type=2";
  const part = (name: string, key: Atom): string[] => {
    const text = textIn(options, key, false);
    return text === "" ? [] : [name + "=" + (key === "encodingType" ? "url" : escaped(text))];
  };
  const first = [...part("continuation-token", "continuationToken"), ...part("delimiter", "delimiter"), ...part("encoding-type", "encodingType")];
  const owner = option(options, "fetchOwner");
  if (owner != null && owner !== "") first.push("fetch-owner=" + E.toBoolean(owner));
  first.push("list-type=2");
  const most = option(options, "maxKeys");
  if (typeof most === "number") first.push("max-keys=" + int32In(options, "maxKeys"));
  return "?" + [...first, ...part("prefix", "prefix"), ...part("start-after", "startAfter")].join("&");
}

function put(into: JSObject, name: Atom, value: string | number | boolean | null): void {
  if (value !== null) into.create(name, value);
}

function numberIn(element: Element, name: string): number | null {
  const text = element.textOf(name)?.trim() ?? "", digits = text.slice(text.startsWith("-") || text.startsWith("+") ? 1 : 0);
  for (let i = 0; i < digits.length; i++) if (digits[i] < "0" || digits[i] > "9") return null;
  return digits !== "" && Number(digits) <= 2 ** 63 ? Number(text) : null;
}

function describeObject(from: Element): JSObject {
  const o = E.newObject(), algorithm = from.textOf("ChecksumAlgorithm"), owner = from.all("Owner").at(0);
  put(o, "key", from.textOf("Key"));
  put(o, "eTag", from.textOf("ETag"));
  put(o, "checksumAlgorithm", algorithm);
  if (algorithm !== null) o.append("checksumAlgorithme", algorithm, P.Hidden);
  put(o, "checksumType", from.textOf("ChecksumType"));
  put(o, "lastModified", from.textOf("LastModified"));
  put(o, "size", numberIn(from, "Size"));
  put(o, "storageClass", from.textOf("StorageClass"));
  const id = owner?.textOf("ID") || null, name = owner?.textOf("DisplayName") || null;
  if (id === null && name === null) return o;
  const who = E.newObject();
  put(who, "id", id);
  put(who, "displayName", name);
  o.create("owner", who);
  return o;
}

function describePrefix(prefix: string): JSObject {
  const o = E.newObject();
  o.create("prefix", prefix);
  return o;
}

function listing(answer: Answer): JS | Failure {
  if (!isAmong(answer, 200)) return answer.complaint(true);
  const root = answer.rootNamed("ListBucketResult"), contents = root?.all("Contents") ?? [];
  if (root === null || contents.some(each => each.textOf("Key") === null)) {
    const advice = '(if keys can contain control characters, pass encodingType: "url")';
    return new Failure("InvalidResponse", "ListObjectsV2 response is not a well-formed <ListBucketResult> document " + advice);
  }
  const o = E.newObject(), isCut = root.textOf("IsTruncated")?.trim();
  put(o, "name", root.textOf("Name"));
  put(o, "prefix", root.textOf("Prefix") || null);
  put(o, "delimiter", root.textOf("Delimiter"));
  put(o, "startAfter", root.textOf("StartAfter"));
  put(o, "encodingType", root.textOf("EncodingType"));
  put(o, "continuationToken", root.textOf("ContinuationToken"));
  put(o, "nextContinuationToken", root.textOf("NextContinuationToken"));
  put(o, "isTruncated", isCut === "true" || isCut === "false" ? isCut === "true" : null);
  put(o, "keyCount", numberIn(root, "KeyCount"));
  put(o, "maxKeys", numberIn(root, "MaxKeys"));
  if (contents.length > 0) o.create("contents", E.arrayOf(contents.map(describeObject)));
  const prefixes = root.all("CommonPrefixes").flatMap(each => each.all("Prefix").map(prefix => prefix.text ?? "")).filter(text => text !== "");
  if (prefixes.length > 0) o.create("commonPrefixes", E.arrayOf(prefixes.map(describePrefix)));
  return o;
}

function list(usual: Terms, args: Args): JS {
  const { credentials } = usual.with(args.at(1)), input = args.at(0);
  if (input != null && !(input instanceof JSObject)) refuse("S3Client.list() expects an options object as its first argument");
  const errand = new Terms(credentials).errand("GET", "");
  errand.query = queryFor(input);
  errand.mayLackKey = true;
  return settled("", then => ask(credentials, errand, new Extras(), then), listing);
}

// ── the classes ──

class ClientObject extends Printable {
  constructor(
    shape: E.Shape,
    readonly terms: Terms,
  ) {
    super(shape);
  }

  print(to: Printer): void {
    const { bucket } = this.terms;
    to.pretty("<r>S3Client<r>");
    if (bucket !== "") {
      to.out.add(" (");
      to.tinted("\x1b[32m", '"' + bucket + '"');
      to.pretty(")<r>");
    }
    to.out.add(" {");
    to.indented(() => this.terms.printMembers(to));
    to.line("}");
    to.resetLine();
  }
}

function fileAt(name: string, usual: Terms, options: JS): BlobObject {
  const blob = new BlobObject(new Stored(name, usual.with(options)));
  if (options instanceof JSObject) blob.setLongType(option(options, "type") || undefined);
  return blob;
}

function storedIn(blob: BlobObject, verb: string = ""): Stored {
  const { remote } = blob;
  if (remote instanceof Stored) return remote;
  throw typeErrorWith("ERR_INVALID_THIS", verb + " is only possible for s3:// files");
}

function pathFrom(v: JS): string | null {
  const path = typeof v === "number" ? null : files.call("pathOrNothing", v);
  return typeof path === "string" ? path : null;
}

function expectData(args: Args, verb: string): JS {
  const data = args.at(1);
  if (data === undefined) throwCoded("ERR_MISSING_ARGS", "Expected data to " + verb + ": a string, ArrayBuffer, TypedArray, Blob, Response or Request");
  return data ?? refuse("Bun.write(pathOrFdOrBlob, data) expects data to write: a string, ArrayBuffer, TypedArray, Blob, Response or Request");
}

function defineMethods(c: Native<ClientObject>): void {
  const file = (client: ClientObject, args: Args, complaint: string, isAlwaysMissing: boolean = false): BlobObject => {
    const path = pathFrom(args.at(0));
    if (path !== null) return fileAt(path, client.terms, args.at(1));
    return isAlwaysMissing || args.at(0) === undefined ? throwCoded("ERR_MISSING_ARGS", complaint) : refuse(complaint.trimEnd());
  };
  const unlink = (client: ClientObject, args: Args): JS => storedIn(file(client, args, "Expected a path to unlink", true)).unlink(args.at(1));
  c.method("delete", 2, unlink);
  c.method("exists", 2, (client, args) => storedIn(file(client, args, "Expected a path to check if it exists")).exists());
  c.method("file", 2, (client, args) => file(client, args, "Expected a path "));
  c.method("list", 2, (client, args) => list(client.terms, args));
  c.method("presign", 2, (client, args) => storedIn(file(client, args, "Expected a path to presign")).presign(args, 1));
  c.method("size", 2, (client, args) => storedIn(file(client, args, "Expected a path to check the size of")).size());
  c.method("stat", 2, (client, args) => storedIn(file(client, args, "Expected a path to check the stat of")).stat());
  c.method("unlink", 2, unlink);
  c.method("write", 2, (client, args) => {
    const path = pathFrom(args.at(0)) ?? throwCoded("ERR_MISSING_ARGS", "Expected a path to write to"), data = expectData(args, "write");
    const blob = fileAt(path, client.terms, args.at(2));
    return storedIn(blob).write(blob, data, args.at(2));
  });
}

export function usualTerms(): Terms {
  return new Terms(credentialsOfEnvironment());
}

function defineStatics(on: JSObject): void {
  const place = (v: JS, verb: string): BlobObject | string => {
    const found = v instanceof BlobObject ? v : files.call("placeOf", v, true);
    return typeof found === "string" || (found instanceof BlobObject && found.remote !== null) ? found : refuse("Expected an S3 file or a path to " + verb);
  };
  const file = (where: BlobObject | string, options: JS): BlobObject => (typeof where === "string" ? fileAt(where, usualTerms(), options) : where);
  const stored = (args: Args, verb: string): Stored => storedIn(file(place(args.at(0), verb), args.at(1)));
  const method = (name: Atom, body: Own<(args: Args) => JS>): void => on.append(name, E.newNative(name, 2, (self, args) => body(args)), P.Enumerable | P.Writable);
  method("delete", args => stored(args, "delete").unlink(args.at(1)));
  method("exists", args => stored(args, "check if it exists").exists());
  method("file", args => fileAt(pathFrom(args.at(0)) ?? refuse("Expected file path string"), usualTerms(), args.at(1)));
  method("list", args => list(usualTerms(), args));
  method("presign", args => stored(args, "presign").presign(args, 1));
  method("size", args => (place(args.at(0), "get the size of") instanceof BlobObject ? E.getV(args.at(0), "size") : stored(args, "get the size of").size()));
  method("stat", args => stored(args, "get the size of").stat());
  method("unlink", args => stored(args, "delete").unlink(args.at(1)));
  method("write", args => {
    const where = place(args.at(0), "upload to"), data = expectData(args, "upload"), blob = file(where, args.at(2));
    return storedIn(blob).write(blob, data, args.at(2));
  });
}

function defineFile(blobs: JSObject): void {
  const c = new Native<BlobObject>("S3File", v => (v instanceof BlobObject && v.wasRemote ? v : null), blobs);
  c.method("presign", 1, (blob, args) => storedIn(blob, "presign").presign(args, 0), P.Enumerable | P.Configurable);
  c.method("stat", 1, blob => promiseOf(() => storedIn(blob, "stat").stat()), P.Enumerable | P.Configurable);
  c.getter("bucket", blob => (blob.remote === null ? undefined : storedIn(blob).bucket), P.Enumerable | P.Configurable);
  c.proto.append(E.symToStringTag, "S3File", P.Configurable);
  shapes.file = E.rootShape(c.proto);
}

function defineStat(): void {
  const c = new Native<StatObject>("S3Stat", v => (v instanceof StatObject ? v : null));
  c.getter("etag", s => s.etag);
  c.getter("lastModified", s => s.modified);
  c.getter("size", s => s.size);
  c.getter("type", s => s.type);
  shapes.stat = c.seal();
}

function define(into: JSObject): JSObject {
  defineFile(E.toObject(E.getV(into.getProp("Blob"), "prototype")));
  defineStat();
  const c = new Native<ClientObject>("S3Client", v => (v instanceof ClientObject ? v : null));
  defineMethods(c);
  const made = c.finish(0, (args, shape) => new ClientObject(shape, usualTerms().with(args.at(0))));
  defineStatics(made);
  shapes.client = E.rootShape(c.proto);
  return made;
}

export function defineS3(into: JSObject): void {
  let made: JSObject | null = null;
  const S3Client = (): JSObject => (made ??= define(into));
  expose(into, "s3Client", 0, () => S3Client());
  expose(into, "usualS3Client", 0, () => (S3Client(), new ClientObject(shapes.client, usualTerms())));
  remotes.open = (name, options) => (S3Client(), fileAt(name, usualTerms(), options));
}
