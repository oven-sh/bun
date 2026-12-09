"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { failureOf } from "../../rust/core.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { letters } from "dough";
import {
  destroy_BodyReaderMixinErrorReportRequest,
  destroy_BodyReaderMixinUnrefSourceMapRequest,
  intoRaw_BodyReaderMixinErrorReportRequest,
  intoRaw_BodyReaderMixinUnrefSourceMapRequest,
} from "../bun-core/global.ts";
import type { Body, Reply } from "../model/uws-sys/response.ts";
import type { ErrorReportRequest } from "../runtime/bake/dev-server/error-report-request.ts";
import type { UnrefSourceMapRequest } from "../runtime/bake/dev-server/http.ts";
import { ErrorKind, ThrownUwsSysErrorError } from "./error.ts";

/** Reads an entire request body into memory and runs a callback. */
export class BodyReaderMixin<H extends { onBody(body: Bytes, resp: Pinned<Reply>): void }> implements Value {
  constructor(
    readonly handler: H,
    readonly body: Inline<Pinned<Buf>>,
  ) {}

  static readBody(handler: ErrorReportRequest, resp: Pinned<Body>): void {
    const this_ = intoRaw_BodyReaderMixinErrorReportRequest(new BodyReaderMixin<ErrorReportRequest>(handler, new Buf()));
    resp.onData(bodyReaderMixinOnData, this_);
  }

  static readBodyUnrefSourceMapRequest(handler: UnrefSourceMapRequest, resp: Pinned<Body>): void {
    const this_ = intoRaw_BodyReaderMixinUnrefSourceMapRequest(new BodyReaderMixin<UnrefSourceMapRequest>(handler, new Buf()));
    resp.onData(bodyReaderMixinOnData_UnrefSourceMapRequest, this_);
  }

  read(this: Pinned<BodyReaderMixin<H>>, resp: Pinned<Reply>, chunk: Bytes, last: boolean): void {
    // Clears the user data, which `onAborted` shares.
    if (saturatingAddUsize(this.body.length, chunk.length) > MAX_BODY_SIZE) {
      throw new ThrownUwsSysErrorError({ kind: ErrorKind.RequestBodyTooLarge });
    }
    if (last && this.body.length === 0) {
      this.handler.onBody(chunk, resp);
      return;
    }
    // Answered with a 500 instead of aborting the process.
    this.body.reserve(chunk.length);
    this.body.add(chunk);
    if (last) this.handler.onBody(this.body.bytes(), resp);
  }
}

const MAX_BODY_SIZE: usize = 0x400 * 0x400 * 128;

function bodyReaderMixinOnData(
  this_: Pinned<BodyReaderMixin<ErrorReportRequest>> | null,
  resp: Pinned<Reply>,
  chunk: Bytes,
  last: boolean,
): void {
  const result = failureOf(() => this_!.read(resp, chunk, last), ThrownUwsSysErrorError);
  if (result instanceof ThrownUwsSysErrorError) {
    const err = result.error;
    resp.clearAborted();
    resp.writeStatus(err.kind === ErrorKind.Alloc ? letters("500 Internal Server Error") : letters("400 Bad Request"));
    resp.endWithoutBody(true);
  }
  if (last || result instanceof ThrownUwsSysErrorError) destroy_BodyReaderMixinErrorReportRequest(this_);
}

function bodyReaderMixinOnData_UnrefSourceMapRequest(
  this_: Pinned<BodyReaderMixin<UnrefSourceMapRequest>> | null,
  resp: Pinned<Reply>,
  chunk: Bytes,
  last: boolean,
): void {
  const result = failureOf(() => this_!.read(resp, chunk, last), ThrownUwsSysErrorError);
  if (result instanceof ThrownUwsSysErrorError) {
    const err = result.error;
    resp.clearAborted();
    resp.writeStatus(err.kind === ErrorKind.Alloc ? letters("500 Internal Server Error") : letters("400 Bad Request"));
    resp.endWithoutBody(true);
  }
  if (last || result instanceof ThrownUwsSysErrorError) destroy_BodyReaderMixinUnrefSourceMapRequest(this_);
}
