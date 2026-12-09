"use on demand";
import { makeRoomForBody } from "../../rust/bodies.ts";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, startsWith } from "../../rust/bytes.ts";
import { isInstalling } from "../../rust/threads.ts";
import { pinned } from "../../rust/vec.ts";
import { DECODED_BODY_RETAIN_CAP } from "../ahead.ts";
import { READ_TAR_TABLE } from "../common/tables.ts";
import { Encoding, encodingIsCompressed } from "../http-types/encoding.ts";
import type { AsyncHTTP } from "../http/async-http.ts";
import type { HTTPClient, HTTPClientResult } from "../http/index.ts";

export class HTTPClientResultCallback implements Value {
  constructor(
    readonly first: (a: AsyncHTTP | null, b: Pinned<HTTPClientResult>) => void,
    readonly second: boolean,
  ) {}

  withSecond(value: boolean): HTTPClientResultCallback {
    "use inline";
    return new HTTPClientResultCallback(this.first, value);
  }

  run(finished: AsyncHTTP | null, result: Pinned<HTTPClientResult>): void {
    "use inline";
    this.first(finished, result);
  }

  static new<U>(
    this_: U | null,
    callback: (a: U | null, b: AsyncHTTP | null, c: Pinned<HTTPClientResult>) => void,
  ): HTTPClientResultCallback {
    return new HTTPClientResultCallback((finished, result) => {
      callback(this_, finished, result);
      return;
    }, false);
  }
}

function passesOn(it: Pinned<HTTPClient>, body: Bytes): boolean {
  "use inline";
  return it.resultCallback.second && it.state.encoding === Encoding.Gzip && startsWith(body, READ_TAR_TABLE);
}

function isForInstallers(it: Pinned<HTTPClient>): boolean {
  "use inline";
  return isInstalling() && it.state.metadata !== null && it.state.metadata.response.statusCode === 200;
}

export function handleResponseBodyFromSinglePacket(it: Pinned<HTTPClient>, incoming: Bytes): void {
  if (passesOn(it, incoming)) it.state.encoding = Encoding.Identity as Encoding;
  if (!encodingIsCompressed(it.state.encoding) && isForInstallers(it)) makeRoomForBody(it.state.decodedBody.list, incoming.length);
  it.handleResponseBodyFromSinglePacket(incoming);
}

export function processReceivedBody(it: Pinned<HTTPClient>, isLast: boolean): boolean {
  if (isLast && it.state.hasWholeBodyToInflate() && !it.state.flags.wasCutShort && passesOn(it, it.state.compressedBody.list.bytes())) {
    const x = pinned(it.state.compressedBody.list.taken());
    it.state.decodedBody.list.become(x);
    it.state.encoding = Encoding.Identity;
  }
  return it.processReceivedBody(isLast);
}

const PASSING: Pinned<Buf> = new Buf();

export function handleResponseBodyFromMultiplePackets(it: Pinned<HTTPClient>, incoming: Bytes): boolean {
  const contentLength = it.state.contentLength;
  const left = contentLength !== null ? Math.max(contentLength - it.state.totalBodyReceived, 0) : null;
  const streams = it.streamsResponseBody();
  const isPlain2 = !encodingIsCompressed(it.state.encoding);
  const stays = isPlain2 || (it.state.encoding === Encoding.Gzip && it.resultCallback.second);
  const isLetGo = streams ? isPlain2 && isInstalling() && left !== null && left <= incoming.length : stays && isForInstallers(it);
  const body = it.state.getBodyBuffer().list;
  if (body.room.length === 0 && isLetGo) {
    makeRoomForBody(body, Math.min(left ?? 0, 0x400000));
  } else if (body.room.length === 0 && !streams) {
    body.reserveExactly(Math.min(left ?? 0, 0x400000));
  } else if (body.room.length === 0 && isPlain2 && (left === null || left > incoming.length)) {
    body.become(pinned(PASSING.taken()));
    body.reserveExactly(DECODED_BODY_RETAIN_CAP);
  }
  return it.handleResponseBodyFromMultiplePackets(incoming);
}

export function sendPartialResult(it: Pinned<HTTPClient>): void {
  "use inline";
  it.sendPartialResult();
  const body = it.state.decodedBody.list;
  if (body.length === 0 && body.room.length === DECODED_BODY_RETAIN_CAP) PASSING.become(pinned(body.taken()));
}
