// What plain/tls.ts stands on. It has looked at the options.
import { declassify } from "dough";
import { bundled, extra, ofSystem } from "../../bun/crypto/roots.ts";
import { Credentials, Refusal, Session, Tls, TlsContext, TlsOptions } from "../../bun/crypto/tls.ts";
import { FLAWS, inWords, LIBRARIES, lookUp, ONLY_FOR_FETCH } from "../../engine/host/net/tls-words.ts";
import { Buffer } from "./bytes.ts";
import { $bytesFrom, $withBytes } from "./digests.ts";

type List = Gc<unknown[]>;

class Settled {
  constructor(
    readonly $options: TlsOptions,
    readonly $made: Credentials,
  ) {}
}

class Layer {
  constructor(readonly $tls: Tls) {}
}

function listed(all: Buffer[]): List {
  const made: List = [];
  for (const it of all) made.push(it);
  return made;
}

/** The message, and what the library is called */
export function worded(library: string, reason: string): List {
  return [inWords(library, reason), lookUp(LIBRARIES, library).slice(3)];
}

/** The message, and whether only `fetch` has a name for it */
export function flawWorded(code: string): List {
  return [lookUp(ONLY_FOR_FETCH, code) || lookUp(FLAWS, code) || "unknown certificate verification error", lookUp(ONLY_FOR_FETCH, code) !== ""];
}

/** If it cannot be done: the library, its reason and a message */
export function settle(cert: string, key: string, ca: string | null, crl: string, ciphers: string | null, curves: string, signatures: string, versions: number, flags: number, timeout: number): unknown {
  const options = new TlsOptions();
  options.cert = cert;
  options.key = key;
  options.ca = ca ?? "";
  options.namesCa = ca !== null;
  options.trustsNobody = ca === "";
  options.crl = crl;
  options.ciphers = ciphers;
  if (curves !== "auto") options.ecdhCurve = curves;
  options.sigalgs = signatures;
  options.minVersion = versions >> 16;
  options.maxVersion = versions & 0xffff;
  options.allowPartialTrustChain = (flags & 1) !== 0;
  options.honorCipherOrder = (flags & 2) !== 0;
  options.requestCert = (flags & 4) !== 0;
  options.sessionTimeout = timeout >>> 0;
  try {
    return new Settled(options, new Credentials(options));
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    const why: List = [e.library, e.reason, e.message];
    return why;
  }
}

export function trustToo(it: Settled, pem: string): boolean {
  return it.$made.trustToo(pem);
}

export function ticketKeys(it: Settled, keys: unknown): Buffer {
  const fixed = keys === undefined ? it.$made.tickets.reveal() : $bytesFrom(keys);
  it.$made.tickets.fix(fixed);
  return Buffer.$of(fixed.slice());
}

function contextOf(it: Settled, protocols: string): TlsContext {
  const options = it.$options.copy();
  options.alpn = protocols === "" ? [] : protocols.split("\0");
  return new TlsContext(options, it.$made);
}

/** It goes on whatever the certificate of the server is like. */
export function client(it: Settled, name: string, protocols: string, session: unknown, logsKeys: boolean): Layer {
  const context = contextOf(it, protocols);
  context.options.rejectUnauthorized = false;
  context.options.ignoresHost = context.options.namesAddress = true;
  return new Layer(Tls.client(context, name, session === undefined ? null : Session.from($bytesFrom(session)), logsKeys));
}

export function server(it: Settled, protocols: string, requests: boolean, rejects: boolean, needsProtocol: boolean, logsKeys: boolean): Layer {
  const context = contextOf(it, protocols);
  context.options.rejectsAfterwards = true;
  context.options.needsProtocol = needsProtocol;
  context.options.requestCert = requests;
  context.options.rejectUnauthorized = rejects;
  context.verify(requests, rejects);
  return new Layer(Tls.server(context, logsKeys, true));
}

/** How many it has taken */
export function give({ $tls: tls }: Layer, bytes: unknown): number {
  return $withBytes(bytes, "", (all): number => tls.receive(all));
}

export function plain({ $tls: tls }: Layer): Buffer {
  const made = Buffer.$of(tls.plain().slice());
  tls.consumed(made.length);
  return made;
}

export function outgoing({ $tls: tls }: Layer): Buffer {
  const made = Buffer.$of(tls.outgoing().slice());
  tls.sent(made.length);
  return made;
}

export function send({ $tls: tls }: Layer, bytes: unknown): void {
  $withBytes(bytes, "", all => tls.send(all));
}

export function end({ $tls: tls }: Layer): void {
  tls.end(true);
}

export function destroy({ $tls: tls }: Layer): void {
  tls.destroy();
}

/** The protocols that the client offers, if it waits for an answer */
export function question({ $tls: tls }: Layer): Buffer | undefined {
  return tls.question === null ? undefined : Buffer.$of(tls.question.protocols.slice());
}

export function answer({ $tls: tls }: Layer, as: Settled | undefined, protocol: string | undefined): void {
  if (as !== undefined) tls.context.switchTo(as.$made, true);
  if (protocol !== undefined) tls.context.options.alpn = [protocol];
  tls.proceed();
}

export function stateOf({ $tls: tls }: Layer): number {
  return tls.state * 2 + (tls.wasOpen ? 1 : 0);
}

export function about({ $tls: tls }: Layer): List {
  const flaw = tls.peerCertificates.length === 0 ? "UNABLE_TO_GET_ISSUER_CERT" : tls.authorizationError, { suite } = tls;
  const all: List = [tls.error?.code ?? "", flaw, tls.alpnProtocol, tls.serverName, tls.isResumed, tls.version || tls.context.options.maxVersion, tls.group];
  all.push(suite?.name ?? null, suite?.standardName ?? null, suite?.since ?? 0, suite?.isEphemeral === true);
  return all;
}

export function peers({ $tls: tls }: Layer): List {
  return listed(tls.peerCertificates.map(it => Buffer.$of(it.slice())));
}

export function trusted({ $tls: tls }: Layer, subject: unknown): List {
  return listed(tls.context.judge.trusted().named($bytesFrom(subject)).map(it => Buffer.$of(it.der.slice())));
}

export function own({ $tls: tls }: Layer): unknown {
  return tls.context.shown.leaf === null ? undefined : Buffer.$of(tls.context.shown.leaf.slice());
}

/** Its own, and that of the peer */
export function finished({ $tls: tls }: Layer): List {
  return tls.version === 0x304 ? [] : [Buffer.$of(tls.finished.slice()), Buffer.$of(tls.peerFinished.slice())];
}

export function exported({ $tls: tls }: Layer, length: number, label: string, context: unknown): Buffer | undefined {
  const made = tls.exportKeys(label, context === undefined ? null : $bytesFrom(context), length | 0);
  return made === null ? undefined : Buffer.$of(declassify(made).slice());
}

/** And its ticket */
export function latest({ $tls: tls }: Layer): List {
  const session = tls.latestSession();
  return session === null ? [] : [Buffer.$of(declassify(session.toBytes()).slice()), Buffer.$of(session.ticket.slice())];
}

/** Lines about keys, and sessions */
export function news({ $tls: tls }: Layer): List {
  const all: List = [];
  for (const line of tls.keyLog?.splice(0) ?? []) all.push(line);
  for (const session of tls.newSessions.splice(0)) all.push(Buffer.$of(declassify(session.toBytes()).slice()));
  return all;
}

export function limit({ $tls: tls }: Layer, size: number): void {
  tls.mostPlain = size as Int<512, 16384>;
}

export function refuseToRenegotiate({ $tls: tls }: Layer): void {
  tls.refuseToRenegotiate();
}

export function roots(kind: string): List {
  return listed((kind === "bundled" ? bundled.get() : kind === "extra" ? extra.get() : ofSystem.get()).map(it => Buffer.$of(it.slice())));
}
