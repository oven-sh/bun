"use on demand";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { ThrownBindgenError } from "../../../common/records.ts";
import { array_U8ssFn, jsHeapCreateEmptyObject, toJsUtf8 } from "../../../jsc/bindgen.ts";
import { toJsRecord } from "../../jsc/bindgen/to-js.ts";
import type { JSValue } from "../../jsc/js-value.ts";
import type { QueryStringMap } from "../../../url/index.ts";

export function createQueryObject(map: QueryStringMap | null): JSValue {
  if (map === null) return jsHeapCreateEmptyObject();
  const buffer = pinned(vecOf(filled(Math.min(Math.max(map.list.length, 1), 0x100), NOTHING)));
  const names = pinned(map.iter());
  const next = (): [Bytes, JSValue | ThrownBindgenError] | null => {
    const entry = names.next(buffer.all());
    if (entry === null) return null;
    let value: JSValue | ThrownBindgenError;
    if (entry.values.length === 1) {
      const entryValue = entry.values[0];
      value = caught((): JSValue => toJsUtf8(entryValue), ThrownBindgenError);
    } else {
      const values = entry.values;
      value = caught((): JSValue => array_U8ssFn(values, toJsUtf8), ThrownBindgenError);
    }
    return [entry.name, value];
  };
  const most = map.getNameCount();
  const all = pinned(new Vec<[Bytes, JSValue | ThrownBindgenError]>());
  let count = 0;
  while (count < most) {
    const item = next();
    if (item === null) break;
    count++;
    all.push(item);
  }
  return toJsRecord<JSValue | ThrownBindgenError, Lasting<[Bytes, JSValue | ThrownBindgenError][]>>(all.all(), value => {
    if (value instanceof ThrownBindgenError) throw value;
    return value;
  });
}
