"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { usizeOfFloat } from "../../rust/formatting.ts";
import { divCeil } from "../../rust/integers.ts";
import { Ptr } from "../../rust/pointers.ts";
import { pinned } from "../../rust/vec.ts";
import { load32 } from "dough";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import { dropHTTPRequestBody, dropInternalState } from "../common/members.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import type { SystemErrno } from "../errno/linux-errno.ts";
import { Encoding, encodingIsCompressed } from "../http-types/encoding.ts";
import type { CertificateInfo } from "./certificate-info.ts";
import {
  type Decompressor,
  DecompressorKind,
  type UnfinishedStream,
  decompressorDecompressChunk,
  decompressorIsMidStream,
} from "./decompressor.ts";
import { ErrorKind, type HttpErrorError, ThrownHttpErrorError, errorName, viaZlibError } from "./error.ts";
import { type HTTPRequestBody, HTTPRequestBodyKind, httpRequestBodySlice } from "./httprequest-body.ts";
import type { HTTPResponseMetadata } from "./index.ts";
import { ChunkedDecoder } from "../http1/chunked.ts";
import { ResponseParser } from "../http1/response.ts";
import { flush } from "../model/core/output.ts";
import { reserveFor } from "../zlib/inflate/index.ts";

export class ToChunkedDecoderOfInternalState extends Ptr<ChunkedDecoder> {
  constructor(private readonly it: Pinned<InternalState>) {
    super();
  }

  get(): ChunkedDecoder {
    return this.it.chunkedDecoder;
  }

  set(x: ChunkedDecoder): void {
    this.it.chunkedDecoder = x;
  }
}

/** Bounds the allocation that an untrusted gzip trailer can ask for. */
export const EXACT_SIZE_INFLATE_MAX: usize = 32 * 0x400 * 0x400;

/** A gzip body that arrived whole and is shorter is inflated in one pass, however it is read. */
export const WHOLE_INFLATE_BUDGET: usize = 0x200 * 0x400;

/** ISIZE, the last 4 bytes of a gzip stream: the decoded size of its last member, modulo 4 GB. */
function gzipTrailerSize(buffer: Bytes): usize | null {
  if (buffer.length <= 16 || buffer.length >= 0x40000000) return null;
  if (buffer.length >= 4) {
    const size = buffer.subarray(buffer.length - 4);
    return load32(size, 0);
  }
  return null;
}

export class InternalState implements Value {
  constructor(
    readonly responseParser: Inline<Pinned<ResponseParser>>,
    /**
     * This is the metadata containing the response headers, url and status code after the .headers phase are received
     * will be turned None once returned to the user (the ownership is transferred to the user)
     * this can happen after await fetch(...) and the body can continue streaming when this is already None
     * the user will receive only chunks of the body stored in decoded_body
     */
    public metadata: HTTPResponseMetadata | null,
    readonly flags: Inline<Pinned<InternalStateFlags>>,
    public transferEncoding: Encoding,
    public encoding: Encoding,
    public chunkedDecoder: ChunkedDecoder,
    public decompressor: Decompressor,
    /**
     * Decoded (post-decompression / post-chunked-decode) body bytes accumulate
     * here. Delivered to the progress callback as a borrowed slice and cleared
     * (cap-bounded) after the callback returns.
     */
    readonly decodedBody: Inline<Pinned<MutableString>>,
    readonly compressedBody: Inline<Pinned<MutableString>>,
    /** Prefix of `compressedBody` the decoder has already taken. */
    public compressedBodyConsumed: usize,
    public totalDecompressed: usize,
    public compressionRatio: f32 | null,
    public contentLength: usize | null,
    /** How long the connection can be reused after this response, from its `Keep-Alive: timeout=N` header. */
    public keepaliveReuseMs: u32 | null,
    public totalBodyReceived: usize,
    public requestBody: Bytes,
    public originalRequestBody: HTTPRequestBody,
    public requestSentLen: usize,
    /**
     * The serialized request head, held from its first partial write until all of it is out.
     * `requestSentLen` indexes these bytes.
     */
    readonly partialRequestHead: Inline<Pinned<Buf>>,
    public fail: HttpErrorError | null,
    /** `errno` of the failed `connect(2)` when `fail` is `ConnectionRefused`. */
    public connectErrno: SystemErrno | null,
    /**
     * Owned copy of the hostname the failed lookup was for
     * (`connectedUrl.hostname`: the proxy's when one is configured, else
     * the post-redirect target). Captured on the HTTP thread at the failure
     * so the JS side never dereferences the client's borrowed URL buffers.
     */
    public dnsHostname: Bytes | null,
    public requestStage: HTTPStage,
    public responseStage: HTTPStage,
    public certificateInfo: CertificateInfo | null,
  ) {}

  become(this: Pinned<InternalState>, other: InternalState): void {
    this.responseParser.become(other.responseParser);
    this.metadata = other.metadata;
    this.flags.become(other.flags);
    this.transferEncoding = other.transferEncoding;
    this.encoding = other.encoding;
    this.chunkedDecoder = other.chunkedDecoder;
    this.decompressor = other.decompressor;
    this.decodedBody.become(other.decodedBody);
    this.compressedBody.become(other.compressedBody);
    this.compressedBodyConsumed = other.compressedBodyConsumed;
    this.totalDecompressed = other.totalDecompressed;
    this.compressionRatio = other.compressionRatio;
    this.contentLength = other.contentLength;
    this.keepaliveReuseMs = other.keepaliveReuseMs;
    this.totalBodyReceived = other.totalBodyReceived;
    this.requestBody = other.requestBody;
    this.originalRequestBody = other.originalRequestBody;
    this.requestSentLen = other.requestSentLen;
    this.partialRequestHead.become(other.partialRequestHead);
    this.fail = other.fail;
    this.connectErrno = other.connectErrno;
    this.dnsHostname = other.dnsHostname;
    this.requestStage = other.requestStage;
    this.responseStage = other.responseStage;
    this.certificateInfo = other.certificateInfo;
  }

  moved(): InternalState {
    return new InternalState(
      this.responseParser.moved(),
      this.metadata,
      this.flags.copy(),
      this.transferEncoding,
      this.encoding,
      this.chunkedDecoder,
      this.decompressor,
      this.decodedBody.moved(),
      this.compressedBody.moved(),
      this.compressedBodyConsumed,
      this.totalDecompressed,
      this.compressionRatio,
      this.contentLength,
      this.keepaliveReuseMs,
      this.totalBodyReceived,
      this.requestBody,
      this.originalRequestBody,
      this.requestSentLen,
      this.partialRequestHead.moved(),
      this.fail,
      this.connectErrno,
      this.dnsHostname,
      this.requestStage,
      this.responseStage,
      this.certificateInfo,
    );
  }

  [Symbol.dispose](this: Pinned<InternalState>): void {
    "use inline";
    dropInternalState(this);
  }

  static default(): Pinned<InternalState> {
    return new InternalState(
      ResponseParser.default().moved(),
      /* metadata */ null,
      InternalStateFlags.new().moved(),
      /* transferEncoding */ Encoding.Identity,
      Encoding.Identity,
      ChunkedDecoder.default(),
      { kind: DecompressorKind.None },
      /* decodedBody */ MutableString.initEmpty().moved(),
      /* compressedBody */ MutableString.initEmpty().moved(),
      /* compressedBodyConsumed */ 0,
      /* totalDecompressed */ 0,
      /* compressionRatio */ null,
      /* contentLength */ null,
      /* keepaliveReuseMs */ null,
      /* totalBodyReceived */ 0,
      /* requestBody */ OF_TEXT_TABLE,
      /* originalRequestBody */ { kind: HTTPRequestBodyKind.Bytes, value: NOTHING },
      /* requestSentLen */ 0,
      /* partialRequestHead */ new Buf(),
      /* fail */ null,
      /* connectErrno */ null,
      /* dnsHostname */ null,
      /* requestStage */ HTTPStage.Pending,
      /* responseStage */ HTTPStage.Pending,
      /* certificateInfo */ null,
    );
  }

  static init(body: HTTPRequestBody): Pinned<InternalState> {
    let bodyLives = true;
    try {
      const requestBody = httpRequestBodySlice(body);
      bodyLives = false;
      return new InternalState(
        ResponseParser.default().moved(),
        /* metadata */ null,
        InternalStateFlags.new().moved(),
        /* transferEncoding */ Encoding.Identity,
        Encoding.Identity,
        ChunkedDecoder.default(),
        { kind: DecompressorKind.None },
        /* decodedBody */ MutableString.initEmpty().moved(),
        /* compressedBody */ MutableString.initEmpty().moved(),
        /* compressedBodyConsumed */ 0,
        /* totalDecompressed */ 0,
        /* compressionRatio */ null,
        /* contentLength */ null,
        /* keepaliveReuseMs */ null,
        /* totalBodyReceived */ 0,
        requestBody,
        body,
        /* requestSentLen */ 0,
        /* partialRequestHead */ new Buf(),
        /* fail */ null,
        /* connectErrno */ null,
        /* dnsHostname */ null,
        /* requestStage */ HTTPStage.Pending,
        /* responseStage */ HTTPStage.Pending,
        /* certificateInfo */ null,
      );
    } finally {
      if (bodyLives) dropHTTPRequestBody(body);
    }
  }

  /** Start sending a new request head: the one inside a proxy tunnel follows its CONNECT. */
  rewindRequestHead(this: Pinned<InternalState>): void {
    "use inline";
    this.requestSentLen = 0;
    this.partialRequestHead.become(new Buf());
  }

  isChunkedEncoding(this: Pinned<InternalState>): boolean {
    return this.transferEncoding === Encoding.Chunked;
  }

  /** Lets go of the body as it stands: input that isn't decoded yet, the decoder, and output that isn't reported yet. */
  dropBody(this: Pinned<InternalState>): void {
    this.compressedBody.become(MutableString.initEmpty());
    this.compressedBodyConsumed = 0;
    this.decompressor = { kind: DecompressorKind.None } as Decompressor;
    this.decodedBody.become(MutableString.initEmpty());
    this.flags.decompressOutputPending = false;
  }

  /**
   * The buffer response body bytes accumulate into. For compressed
   * responses this is the intermediate `compressedBody`; otherwise it is
   * the owned `decodedBody`.
   */
  getBodyBuffer(this: Pinned<InternalState>): Pinned<MutableString> {
    "use inline";
    if (encodingIsCompressed(this.encoding)) return this.compressedBody;
    return this.decodedBody;
  }

  isDone(this: Pinned<InternalState>): boolean {
    "use inline";
    if (this.isChunkedEncoding()) return this.flags.receivedLastChunk;
    const contentLength = this.contentLength;
    if (contentLength !== null) return this.totalBodyReceived >= contentLength;
    // Content-Type: text/event-stream we should be done only when Close/End/Timeout connection
    return this.flags.receivedLastChunk;
  }

  hasWholeBodyToInflate(this: Pinned<InternalState>): boolean {
    const encoding = this.encoding;
    return (
      (encoding === Encoding.Gzip || encoding === Encoding.Deflate) && this.decompressor.kind === DecompressorKind.None && this.isDone()
    );
  }

  /** What the trailer says, if `body` is all of a gzip body and that much may be allocated on its word. */
  wholeGzipLen(this: Pinned<InternalState>, body: Bytes): usize | null {
    "use inline";
    const isWhole = this.encoding === Encoding.Gzip && this.hasWholeBodyToInflate();
    const trailerSize = gzipTrailerSize(body);
    return trailerSize !== null && isWhole && trailerSize < EXACT_SIZE_INFLATE_MAX ? trailerSize : null;
  }

  /** Of a complete gzip body that is not too long for one pass. */
  exactInflatedLen(this: Pinned<InternalState>): usize | null {
    "use inline";
    return this.wholeGzipLen(this.compressedBody.list.bytes());
  }

  /** What is yet to be decompressed, rather more, if the rest of the body is like the start. */
  likelyLenOfRest(this: Pinned<InternalState>): usize | null {
    const len = this.contentLength;
    if (!(len !== null && !this.isChunkedEncoding())) return null;
    const compressionRatio = this.compressionRatio;
    if (compressionRatio === null) return null;
    const likely = Math.fround(+Math.fround(len) * +Math.fround(+Math.fround(+compressionRatio * +Math.fround(1.25)) - +Math.fround(0.15)));
    return Math.max(usizeOfFloat(+likely) - this.totalDecompressed, 0);
  }

  /**
   * True when a socket close completes the body rather
   * than failing it: chunked decoder already in the trailers state, or a
   * close-delimited response (no Content-Length, no Transfer-Encoding).
   */
  isBodyCompleteOnClose(this: Pinned<InternalState>): boolean {
    if (this.isChunkedEncoding()) return this.chunkedDecoder.hasWholeBody();
    return this.contentLength === null && this.responseStage === HTTPStage.Body;
  }

  /** The transport has no more bytes for this body. */
  endBody(this: Pinned<InternalState>, end: TransportEnd): void {
    "use inline";
    const old = this.flags.receivedLastChunk;
    this.flags.receivedLastChunk = true;
    if (!old) {
      // A chunked body only gets here from inside its trailer section.
      this.flags.wasCutShort = this.isChunkedEncoding() || (this.contentLength === null && end === TransportEnd.Failed);
    }
  }

  decompressBytes(
    this: Pinned<InternalState>,
    buffer: Bytes,
    isFinalChunk: boolean,
    maxOutput: usize,
    unfinished: UnfinishedStream,
  ): usize {
    // A response that declared a Content-Encoding but sent zero body bytes
    // (e.g. an empty chunked gzip response) has nothing to decompress.
    // Running the decompressor anyway makes it report a truncated stream
    // (ZlibError); Node treats this as an empty body.
    if (buffer.length === 0 && this.totalBodyReceived === 0) return 0;
    let consumed: usize = buffer.length;
    const isWhole = isFinalChunk && this.hasWholeBodyToInflate();
    if (isWhole) {
      const wholeGzipLen = this.wholeGzipLen(buffer);
      const claimed = wholeGzipLen !== null && wholeGzipLen < maxOutput ? wholeGzipLen : null;
      const max = Math.min(claimed ?? FIRST_RESERVED_MAX, maxOutput);
      viaZlibError(() => reserveFor(buffer, claimed !== null, this.decodedBody.list, max));
    } else if (this.decodedBody.list.room.length === 0) {
      const min = Math.min(Math.max(buffer.length + divCeil(buffer.length, 2), 32), FIRST_RESERVED_MAX);
      this.decodedBody.growBy(Math.min(min, maxOutput));
    }
    const isDone = this.isDone();
    let n: usize | ThrownHttpErrorError;
    try {
      const ref = new Ref<Decompressor>(this.decompressor);
      try {
        n = decompressorDecompressChunk(ref, this.encoding, buffer, this.decodedBody, maxOutput, isDone, unfinished);
      } finally {
        this.decompressor = ref.value;
      }
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      n = e;
    }
    if (!(n instanceof ThrownHttpErrorError)) {
      consumed = n;
    } else {
      const err = n.error;
      if (err.kind !== ErrorKind.ShortRead) {
        const all = errorName(err);
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}Decompression error: ${all}${c.r}\n`);
        flush();
        throw new ThrownHttpErrorError(err);
      }
    }
    if (this.flags.wasCutShort && this.decodedBody.list.length < maxOutput && decompressorIsMidStream(this.decompressor)) {
      throw new ThrownHttpErrorError({ kind: ErrorKind.ConnectionClosed });
    }
    // The consumer may keep the allocation.
    const exact = pinned(new Buf());
    const list = this.decodedBody.list;
    if (isWhole && !decompressorIsMidStream(this.decompressor) && list.room.length - list.length > 0 + Math.trunc(list.length / 8)) {
      exact.reserveExactly(list.length);
      exact.add(list.bytes());
      list.become(exact);
    }
    return consumed;
  }

  /** Decodes `compressedBody` until `decodedBody` holds `maxOutput` bytes. Returns whether it holds any. */
  processBodyBuffer(this: Pinned<InternalState>, isFinalChunk: boolean, maxOutput: usize, unfinished: UnfinishedStream): boolean {
    if (encodingIsCompressed(this.encoding)) {
      // `decompressBytes` takes `&mut self`, so the bytes move out first.
      const buffer = pinned(this.compressedBody.list.taken());
      const start = this.compressedBodyConsumed;
      const lenBefore = this.decodedBody.list.length;
      const consumed = start + this.decompressBytes(buffer.room.subarray(start, buffer.length), isFinalChunk, maxOutput, unfinished);
      this.totalDecompressed += this.decodedBody.list.length - lenBefore;
      const held = buffer.length - consumed;
      // A decoder can hold output with no input left (brotli copy command, zstd flush).
      this.flags.decompressOutputPending =
        this.decodedBody.list.length >= maxOutput && (held !== 0 || decompressorIsMidStream(this.decompressor));
      // Brotli reads up to a window ahead.
      if (this.encoding !== Encoding.Brotli || !this.flags.decompressOutputPending) {
        const read = Math.max(Math.max(this.totalBodyReceived - held, 0), 1);
        this.compressionRatio = Math.fround(+Math.fround(this.totalDecompressed) / +Math.fround(read));
      }
      // Shifting only once the taken prefix is the larger part moves each byte once.
      if (consumed >= held) {
        buffer.cut(0, consumed);
        this.compressedBodyConsumed = 0;
      } else {
        this.compressedBodyConsumed = consumed;
      }
      // Retain capacity by returning the allocation to compressed_body.
      this.compressedBody.list.become(buffer);
    }
    return this.decodedBody.list.length !== 0;
  }
}

export class InternalStateFlags implements Value {
  constructor(
    public allowKeepalive: boolean,
    public receivedLastChunk: boolean,
    /** The body counts as received, but the transport ended abnormally. */
    public wasCutShort: boolean,
    public resendRequestBodyOnRedirect: boolean,
    /**
     * Set when the TLS handshake completed but the user-supplied JS
     * `checkServerIdentity` callback has not yet approved the peer
     * certificate. While set, `onWritable` must not write any HTTP
     * application data to the socket and `onData` must treat incoming
     * application data as unexpected. Cleared by
     * `HTTPClient.resumeAfterCertCheck` once the JS thread reports the
     * check passed (and implicitly by `InternalState.init()` on every
     * redirect hop, so each hop re-parks independently).
     */
    public isWaitingForCertCheck: boolean,
    public receivePaused: boolean,
    /**
     * Set once `HTTPClient.compressBodyForSend` has run for this attempt.
     * Guards header-retry re-entries from compressing again. Cleared by
     * `init()` so each redirect/retry hop re-compresses from the
     * original uncompressed `originalRequestBody`.
     */
    public bodyCompressed: boolean,
    /** Held input or buffered decoder output remains for `HTTPClient.sendHeldBody`. */
    public decompressOutputPending: boolean,
    /** A resume has come, so the program has chosen how it takes the body. */
    public isConsumerKnown: boolean,
    /** `decodedBody` has chunks that were decoded before a malformed one. Report them before the failure. */
    public hasBodyAheadOfFailure: boolean,
    /** See `Event.Redirect`. */
    public isWaitingForHeaders: boolean,
    public tracedHead: boolean,
    public tracedBody: boolean,
  ) {}

  moved(): InternalStateFlags {
    return new InternalStateFlags(
      this.allowKeepalive,
      this.receivedLastChunk,
      this.wasCutShort,
      this.resendRequestBodyOnRedirect,
      this.isWaitingForCertCheck,
      this.receivePaused,
      this.bodyCompressed,
      this.decompressOutputPending,
      this.isConsumerKnown,
      this.hasBodyAheadOfFailure,
      this.isWaitingForHeaders,
      this.tracedHead,
      this.tracedBody,
    );
  }

  become(this: Pinned<InternalStateFlags>, other: InternalStateFlags): void {
    this.allowKeepalive = other.allowKeepalive;
    this.receivedLastChunk = other.receivedLastChunk;
    this.wasCutShort = other.wasCutShort;
    this.resendRequestBodyOnRedirect = other.resendRequestBodyOnRedirect;
    this.isWaitingForCertCheck = other.isWaitingForCertCheck;
    this.receivePaused = other.receivePaused;
    this.bodyCompressed = other.bodyCompressed;
    this.decompressOutputPending = other.decompressOutputPending;
    this.isConsumerKnown = other.isConsumerKnown;
    this.hasBodyAheadOfFailure = other.hasBodyAheadOfFailure;
    this.isWaitingForHeaders = other.isWaitingForHeaders;
    this.tracedHead = other.tracedHead;
    this.tracedBody = other.tracedBody;
  }

  copy(): InternalStateFlags {
    return new InternalStateFlags(
      this.allowKeepalive,
      this.receivedLastChunk,
      this.wasCutShort,
      this.resendRequestBodyOnRedirect,
      this.isWaitingForCertCheck,
      this.receivePaused,
      this.bodyCompressed,
      this.decompressOutputPending,
      this.isConsumerKnown,
      this.hasBodyAheadOfFailure,
      this.isWaitingForHeaders,
      this.tracedHead,
      this.tracedBody,
    );
  }

  /** Field defaults: `allow_keepalive = true`, rest false. */
  static new(): Pinned<InternalStateFlags> {
    "use inline";
    return new InternalStateFlags(
      /* allowKeepalive */ true,
      /* receivedLastChunk */ false,
      /* wasCutShort */ false,
      /* resendRequestBodyOnRedirect */ false,
      /* isWaitingForCertCheck */ false,
      /* receivePaused */ false,
      /* bodyCompressed */ false,
      /* decompressOutputPending */ false,
      /* isConsumerKnown */ false,
      /* hasBodyAheadOfFailure */ false,
      /* isWaitingForHeaders */ false,
      /* tracedHead */ false,
      /* tracedBody */ false,
    );
  }
}

const FIRST_RESERVED_MAX: usize = 2 * 0x400 * 0x400;

export const enum TransportEnd {
  Clean,
  Failed,
}

export const enum HTTPStage {
  Pending,
  /** The `onOpen` callback has been called for the first time. */
  Opened,
  Headers,
  Body,
  BodyChunk,
  Done,
  ProxyHandshake,
  ProxyHeaders,
  ProxyBody,
}
