"use on demand";
import { listed } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { HTML, type MimeType } from "../../../http-types/mime-type.ts";
import { MessageId } from "./protocol.ts";

export const HTML_KEPT: MimeType = HTML();
export const ON_MESSAGE_TABLE: Bytes = listed([MessageId.TestingWatchSynchronization, 0]);
