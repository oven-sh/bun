"use dough";
// One request to S3, and what comes of it
import { Tls, TlsState } from "../../../bun/crypto/tls.ts";
import { isOfLookUp } from "../../../bun/dns/at-once.ts";
import { Call, Caller } from "../../../bun/http/client.ts";
import { Fields, LOCATION } from "../../../bun/http/fields.ts";
import { METHODS } from "../../../bun/http/request-head.ts";
import { ResponseHead } from "../../../bun/http/response-head.ts";
import { Parts } from "../../../bun/http/url.ts";
import { bytewise } from "../../../bun/net/bytewise.ts";
import { claim, KeepAlive } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { Bytes, Queue, Reused } from "../../../bun/net/queue.ts";
import { Credentials, Errand, Flaw, Signed } from "../../../bun/s3/signing.ts";
import { Element, parseXml } from "../../../bun/s3/xml.ts";
import * as E from "../../index.ts";
import { JSObject, P, realm } from "../../index.ts";
import { errorWithCode } from "../system.ts";
import { textOf } from "./blob.ts";
import { learnLimit, placeFor, Plan } from "./fetch-call.ts";
import { commonPool, Route } from "./fetch-options.ts";
import { showRequest, showResponse, Verbosity, verbosityFrom } from "./fetch-verbose.ts";
import { Incoming, Producer } from "./incoming.ts";
import { newError } from "./shared.ts";
import { Trouble } from "./tls-trouble.ts";

const UNEXPECTED = "an unexpected error has occurred";
const NOTHING = new Bytes(new Uint8Array(0));
const CODES = ["", "MISSING_CREDENTIALS", "INVALID_METHOD", "INVALID_PATH", "INVALID_ENDPOINT", "INVALID_SESSION_TOKEN", "INVALID_SIGNATURE"];
const MESSAGES = [
  "",
  "Missing S3 credentials. 'accessKeyId', 'secretAccessKey', 'bucket', and 'endpoint' are required",
  "Method must be GET, PUT, DELETE or HEAD when using s3:// protocol",
  "Invalid S3 bucket, key combination",
  "Invalid S3 endpoint",
  "Invalid session token",
  "Failed to retrieve S3 content. Are the credentials correct?",
];

export function expectSigned(signed: Signed): Signed {
  if (signed.flaw === Flaw.None) return signed;
  throw errorWithCode(realm.errorProto, "ERR_S3_" + CODES[signed.flaw], MESSAGES[signed.flaw]);
}

export class Failure {
  constructor(
    readonly code: string,
    readonly message: string,
  ) {}

  toError(path: string | null): JSObject {
    const e = newError(this.message);
    e.append("name", "S3Error", 0);
    e.append("code", this.code, P.Writable);
    if (path !== null) e.append("path", path, P.Enumerable | P.Writable);
    return e;
  }
}

export function fieldsToSend(signed: Signed, range: string, type: string): string[] {
  return signed.fields.concat(range !== "" ? ["range", range] : ["Content-Type", type]);
}

export class Answer {
  readonly body = new Queue();
  status: int = 0;
  fields = new Fields();
  /** If it has not come all the way */
  failure: Failure | null = null;

  private get text(): string {
    return E.attempt<string>(() => textOf(this.body.waiting()), () => "");
  }

  rootNamed(name: string): Element | null {
    const root = parseXml(this.text.trimStart());
    return root?.name === name ? root : null;
  }

  get tellsOfError(): boolean {
    return this.rootNamed("Error") !== null;
  }

  get namesError(): boolean {
    return (this.rootNamed("Error")?.textOf("Code") ?? "") !== "";
  }

  /** `isAboutKey`: there may be nothing under it. */
  complaint(isAboutKey: boolean): Failure {
    if (this.failure !== null) return this.failure;
    const error = this.rootNamed("Error"), code = error?.textOf("Code") ?? "";
    if (isAboutKey && this.status === 404 && code === "") return new Failure("NoSuchKey", "The specified key does not exist.");
    return new Failure(code || "UnknownError", error?.textOf("Message") || this.text || UNEXPECTED);
  }
}

class Asking extends Caller {
  readonly keep = new KeepAlive();
  call: Call | null = null;
  /** Where the body goes, if it is the one that has been asked for */
  into: Incoming | null = null;
  private isWanted = false;
  private readonly answer = new Answer();
  private claim: Possession | null = null;

  constructor(
    private readonly plan: Plan,
    private then: ((answer: Answer) => void) | null,
  ) {
    super();
  }

  start(): void {
    this.claim = claim(() => this.failed("Aborted", 0, ""));
    if (this.claim?.isForsaken === true) return;
    this.keep.set(true);
    this.attempt();
  }

  private attempt(): void {
    E.attempt<void>(
      () => this.ask(),
      () => this.failed("FailedToOpenSocket", 0, ""),
    );
  }

  private ask(): void {
    const { plan } = this, place = placeFor(plan.url, plan.route), question = plan.question();
    question.takesUnfinished = false;
    if (plan.verbosity !== Verbosity.None) showRequest(plan, question, place);
    learnLimit();
    (this.call = new Call(this, place, question, plan.pool)).start();
  }

  hangUp(): void {
    this.call?.abort();
    this.call = null;
    this.keep.set(false);
    this.claim?.delist();
  }

  private conclude(): void {
    const then = this.then;
    this.then = null;
    this.hangUp();
    if (then !== null && this.plan.body instanceof Reused) this.plan.body.end();
    if (this.answer.body.hasGap) this.answer.failure = new Failure("OutOfMemory", "Out of memory");
    E.attempt<void>(
      () => then?.(this.answer),
      thrown => E.host.report(thrown),
    );
  }

  trusts(tls: Tls, isProxy: boolean): boolean {
    const trouble = tls.state === TlsState.Failed ? Trouble.of(tls) : null;
    if (trouble !== null) this.failed(trouble.isProtocolError ? "TLSHandshakeFailed" : trouble.exactCode, 0, "");
    return trouble === null;
  }

  failed(code: string, error: int, message: string): void {
    this.answer.failure = new Failure(isOfLookUp(error) ? "DNSResolveFailed" : code, UNEXPECTED);
    this.conclude();
  }

  refusedByProxy(head: ResponseHead, bytes: Uint8Array): void {
    this.failed("ProxyConnectFailed", 0, "");
  }

  private follow(status: int, location: string): void {
    this.call?.abort();
    const trouble = this.plan.follow(status, location);
    if (trouble !== "") this.failed(trouble, 0, "");
    else this.attempt();
  }

  private respond(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void {
    const { status } = head, fields = Fields.parse(bytes, head.fieldsStart, false), location = fields.get(LOCATION) ?? "";
    if (this.plan.verbosity !== Verbosity.None) showResponse(bytes);
    if (location !== "" && [301, 302, 303, 307, 308].includes(status)) return this.follow(status, location);
    this.answer.status = status;
    this.answer.fields = fields;
    this.isWanted = status === 200 || status === 204 || status === 206;
    if (!hasBody) this.conclude();
  }

  gotHead(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void {
    E.attempt<void>(
      () => this.respond(head, bytes, hasBody),
      () => this.failed("OutOfMemory", 0, ""),
    );
  }

  gotBody(bytes: Uint8Array, isLast: boolean): void {
    if (this.into !== null && this.isWanted) this.into.add(bytes);
    else this.answer.body.add(bytes);
    if (isLast || this.answer.body.hasGap) this.conclude();
  }
}

export class Extras {
  body: Bytes = NOTHING;
  range = "";
  route = new Route();
}

/** Null if `then` has been called */
function prepare(credentials: Credentials, errand: Errand, extras: Extras, then: Own<(answer: Answer) => void>): Asking | null {
  const signed = credentials.sign(errand);
  if (signed.flaw !== Flaw.None) {
    const refusal = new Answer();
    refusal.failure = new Failure("ERR_S3_" + CODES[signed.flaw], MESSAGES[signed.flaw]);
    then(refusal);
    return null;
  }
  const plan = new Plan(new Parts(signed.url), extras.route, commonPool);
  plan.method = METHODS.indexOf(errand.method);
  plan.replaceFields(fieldsToSend(signed, extras.range, bytewise(errand.type)));
  plan.body = extras.body;
  plan.verbosity = verbosityFrom(undefined);
  return new Asking(plan, then);
}

export function ask(credentials: Credentials, errand: Errand, extras: Extras, then: Own<(answer: Answer) => void>): void {
  prepare(credentials, errand, extras, then)?.start();
}

class Download extends Producer {
  asking: Asking | null = null;
  readonly incoming: Incoming = new Incoming(this, 0);

  constructor() {
    super();
    this.incoming.mayFailAtOnce = true;
  }

  pauseBody(): void {
    this.asking?.call?.pause();
    this.asking?.keep.set(this.incoming.isTaken);
  }

  resumeBody(): void {
    this.asking?.call?.resume();
    this.asking?.keep.set(this.asking?.call !== null);
  }

  cancelBody(): void {
    this.asking?.hangUp();
  }
}

export function download(credentials: Credentials, errand: Errand, extras: Extras): Incoming {
  const made = new Download(), { incoming } = made;
  const asking = prepare(credentials, errand, extras, answer => {
    if (answer.failure === null && [200, 204, 206].includes(answer.status)) incoming.end();
    else incoming.fail(answer.complaint(false).toError(errand.path));
  });
  made.asking = asking;
  if (asking !== null) asking.into = incoming;
  asking?.start();
  return incoming;
}
