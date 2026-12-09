// Made by tools/from-rust/bun.sh.
import { ch, load16 } from "dough";
import { cut, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { swapBytesU16 } from "../rust/integers.ts";
import { U_INVALID_FORMAT_ERROR, U_IS_BIG_ENDIAN } from "./constants-3.ts";
import { UDataInfo, UDataMemory } from "./records-10.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { pack4 } from "./members.ts";
import { doOpenChoice } from "./model-bun-icu-common.ts";

/** Returns the info and the bytes after the header, or `None` if `item` does not contain a complete header. */
export function uDataInfoSplitItem(item: Bytes): [UDataInfo, Bytes] | null {
  const x: [UDataInfo, usize] | null = uDataInfoWithHeaderSize(item);
  if (x === null) return null;
  const info = x[0];
  const headerSize = x[1];
  if (!(headerSize <= item.length)) return null;
  return [info, cut(item, headerSize)];
}

/** Parses `DataHeader { headerSize, magic1, magic2, info }`. Returns the info and `udata_getHeaderSize`. */
export function uDataInfoWithHeaderSize(item: Bytes): [UDataInfo, usize] | null {
  const length = item.length;
  const count = Math.trunc(length / 4);
  if (!(count >= 6 && item[2] === 218 && item[3] === ch("'"))) return null;
  const headerSize: Bytes = kept(cut(item, 0, 2));
  const size: Bytes = kept(cut(item, 4, 6));
  const isBigEndian = item[8];
  const charsetFamily = item[9];
  const sizeofUchar = item[10];
  const dataFormat = kept(cut(item, 12, 16));
  const formatVersion = kept(cut(item, 16, 20));
  const dataVersion = kept(cut(item, 20, 24));
  const size2 = load16(size, 0);
  const headerSize2 = load16(headerSize, 0);
  const headerSize3 = isBigEndian === U_IS_BIG_ENDIAN ? headerSize2 : swapBytesU16(headerSize2);
  const info = new UDataInfo(size2, isBigEndian, charsetFamily, sizeofUchar, pack4(dataFormat), pack4(formatVersion), pack4(dataVersion));
  return [info, headerSize3];
}

export function uDataInfoMatchesPlatform(uDataInfo: UDataInfo): boolean {
  "use inline";
  return uDataInfo.size >= 20 && uDataInfo.isBigEndian === U_IS_BIG_ENDIAN && uDataInfo.charsetFamily === 0;
}

/** Ends the search at the first item, and fails if that is for another platform. */
export function udataOpen(path: Bytes, type_: Bytes, name: Bytes): Pinned<UDataMemory> {
  "use inline";
  const data = doOpenChoice(path, type_, name, null);
  if (!uDataInfoMatchesPlatform(data.info)) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
  return data;
}
