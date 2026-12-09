"use on demand";
"use among threads";
import { EXPECT_OR_EXPECT_TYPE_OF_BITS } from "../../common/tables.ts";
import { mentionBits, mentionBits_3 } from "./jest.ts";
import { INLINE_SNAPSHOT_MATCHERS } from "./jest-matchers.ts";
import { bitOfName } from "../../model/lint/source.ts";

export const EXPECT_BIT: u32 = bitOfName("expect");
export const INLINE_SNAPSHOT_MATCHERS_BITS: [u32, u32] = mentionBits(INLINE_SNAPSHOT_MATCHERS);
export const START_TABLE_23: Lasting<u32[]> = [EXPECT_OR_EXPECT_TYPE_OF_BITS[0], EXPECT_OR_EXPECT_TYPE_OF_BITS[1]];
const TO_BE_OR_TO_EQUAL_ETC_BITS: [u32, u32, u32] = mentionBits_3(["toBe", "toEqual", "toStrictEqual"]);
export const START_TABLE_21: Lasting<u32[]> = [TO_BE_OR_TO_EQUAL_ETC_BITS[0], TO_BE_OR_TO_EQUAL_ETC_BITS[1], TO_BE_OR_TO_EQUAL_ETC_BITS[2]];
