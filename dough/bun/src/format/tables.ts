"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { letters } from "dough";

export const CLOSING_TAG_OMITTED_TABLE: Lasting<Bytes[]> = [letters("dt"), letters("dd")];
export const CLOSING_TAG_OMITTED_OPTION_ETC: Lasting<Bytes[]> = [letters("option"), letters("optgroup")];
export const CLOSING_TAG_OMITTED_TBODY_ETC: Lasting<Bytes[]> = [letters("tbody"), letters("tfoot")];
