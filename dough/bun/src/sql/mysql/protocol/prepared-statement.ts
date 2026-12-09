"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { bitOf, store32, subarray } from "dough";
import { type MySqlValueValue, valueFieldType, valueIsUnsigned, valueWrite } from "../../../sql-jsc/mysql/my-sqlvalue.ts";
import { FieldType } from "../my-sqltypes.ts";
import { PACKET_HEADER_SIZE } from "./packet-header.ts";
import { PacketWriter } from "./packet-writer.ts";

export class Execute implements Value {
  constructor(
    /** ID of the prepared statement to execute, returned from COM_STMT_PREPARE */
    readonly statementId: u32,
    readonly params: Lasting<MySqlValueValue[]>,
  ) {}

  write(out: Pinned<Buf>): void {
    const packet = PacketWriter.withStart(out, 0);
    packet.int1(23 + 0);
    packet.int4(this.statementId);
    // flags: no cursor
    packet.int1(0);
    // iteration count
    packet.int4(1);
    if (this.params.length !== 0) {
      const count = Math.trunc((this.params.length + 8 - 1) / 8);
      for (let i = 0; i < count; i++) {
        const from = i * 8;
        const to = Math.min(i * 8 + 8, this.params.length);
        const params = subarray(this.params, from, to);
        let sum: u8 = 0;
        for (let i2 = params.length - 1; i2 >= 0; i2--) {
          sum = ((sum << 1) & 255) | bitOf(valueFieldType(params[i2]) === FieldType.MYSQL_TYPE_NULL);
        }
        packet.int1(sum);
      }
      // new_params_bind_flag: the types belong to the execution, not to the statement
      packet.int1(1);
      for (const param of this.params) {
        const fieldType = valueFieldType(param);
        const unsigned = valueIsUnsigned(param);
        packet.int1(fieldType);
        packet.int1(unsigned ? 128 : 0);
      }
      for (const param of this.params) valueWrite(param, packet);
    }
    packet.end();
  }
}

/** For what `Execute.write` made before the server named the statement. `null`: it is too short. */
export function setStatementId(execute: Bytes, statementId: u32): true | null {
  "use inline";
  const from = PACKET_HEADER_SIZE + 1;
  if (from > execute.length) return null;
  if (execute.length - from < 4) return null;
  store32(execute, from, statementId);
  return true;
}
