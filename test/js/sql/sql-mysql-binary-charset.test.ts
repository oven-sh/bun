import { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import {
  listeningServer,
  mysqlAckSessionSetup,
  mysqlBinaryLong,
  mysqlBinaryResultSet,
  mysqlColumnDefinition,
  mysqlHandshakeV10,
  mysqlLenencStr,
  mysqlOkPacket,
  mysqlReadPackets,
  mysqlStmtPrepareOk,
  mysqlTextResultSet,
} from "./wire-frames";

// A string or blob column holds bytes when its character set is 63 (`binary`).
// MySQL and MariaDB also set BINARY_FLAG on such a column, and on a text column
// with a `_bin` collation. StarRocks sets no column flags at all. No container
// image has it, so a mock sends its column definitions.
describe("MySQL: character set 63 decides between a Buffer and a string", () => {
  const MYSQL_TYPE_DECIMAL = 0x00;
  const MYSQL_TYPE_LONG = 0x03;
  const MYSQL_TYPE_NEWDECIMAL = 0xf6;
  const MYSQL_TYPE_BLOB = 0xfc;
  const MYSQL_TYPE_VAR_STRING = 0xfd;
  const MYSQL_TYPE_STRING = 0xfe;
  const BINARY_FLAG = 0x80;
  const BINARY = 63;
  const UTF8MB4_BIN = 46;

  // Not UTF-8: a string cannot hold these bytes.
  const bytes = Buffer.from("ff0061", "hex");
  type Value = Buffer | string | number;
  const columns: [definition: Parameters<typeof mysqlColumnDefinition>[1], value: Value][] = [
    [{ name: "starrocks_varbinary", type: MYSQL_TYPE_BLOB, charset: BINARY, flags: 0 }, bytes],
    [{ name: "starrocks_other", type: MYSQL_TYPE_STRING, charset: BINARY, flags: 0 }, bytes],
    [{ name: "mysql_blob", type: MYSQL_TYPE_BLOB, charset: BINARY, flags: BINARY_FLAG }, bytes],
    [{ name: "mysql_varchar_bin", type: MYSQL_TYPE_VAR_STRING, charset: UTF8MB4_BIN, flags: BINARY_FLAG }, "text"],
    [{ name: "mysql_varchar", type: MYSQL_TYPE_VAR_STRING, charset: 33, flags: 0 }, "text"],
    // A decimal is ASCII digits with character set 63, with or without the flag.
    [{ name: "newdecimal", type: MYSQL_TYPE_NEWDECIMAL, charset: BINARY, flags: BINARY_FLAG }, "1.50"],
    [{ name: "newdecimal_no_flag", type: MYSQL_TYPE_NEWDECIMAL, charset: BINARY, flags: 0 }, "1.50"],
    [{ name: "decimal", type: MYSQL_TYPE_DECIMAL, charset: BINARY, flags: BINARY_FLAG, columnLength: 6 }, "1.50"],
    [{ name: "decimal_no_flag", type: MYSQL_TYPE_DECIMAL, charset: BINARY, flags: 0, columnLength: 6 }, "1.50"],
    // Decodes to 7 only when the reader consumed exactly the values before it.
    [{ name: "last", type: MYSQL_TYPE_LONG, charset: BINARY, flags: BINARY_FLAG }, 7],
  ];
  const definitions = columns.map(([definition]) => definition);
  const values = columns.map(([, value]) => value);
  const asText = (value: Value) => (Buffer.isBuffer(value) ? value : Buffer.from(String(value)));
  // In a binary row a LONG is Int<4>. Every other type here is string<lenenc>.
  const asBinary = (value: Value) => (typeof value === "number" ? mysqlBinaryLong(value) : asText(value));
  const textResultSet = mysqlTextResultSet(1, definitions, [values.map(asText)]);
  const binaryResultSet = mysqlBinaryResultSet(1, definitions, [
    values.map(value => (typeof value === "number" ? mysqlBinaryLong(value) : mysqlLenencStr(value))),
  ]);

  test.each([
    ["text", true, asText],
    ["binary", false, asBinary],
  ] as const)("%s protocol", async (_, simple, onTheWire) => {
    const { port, server } = await listeningServer(socket => {
      let buffered = Buffer.alloc(0);
      let authed = false;
      socket.write(mysqlHandshakeV10());
      socket.on("error", () => {});
      socket.on("data", (chunk: Buffer) => {
        buffered = mysqlReadPackets(Buffer.concat([buffered, chunk]), (seq, payload) => {
          if (!authed) {
            authed = true;
            socket.write(mysqlOkPacket(seq + 1));
            return;
          }
          if (mysqlAckSessionSetup(socket, payload)) return;
          switch (payload[0]) {
            case 0x03: // COM_QUERY
              return void socket.write(textResultSet);
            case 0x16: // COM_STMT_PREPARE. The client takes the columns from each result set.
              return void socket.write(mysqlStmtPrepareOk(1, 1, 0, 0));
            case 0x17: // COM_STMT_EXECUTE
              return void socket.write(binaryResultSet);
          }
        });
      });
    });
    try {
      await using sql = new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 });
      const run = (query: any) => (simple ? query.simple() : query);

      const [row] = await run(sql`select * from t`);
      expect(row).toEqual(Object.fromEntries(columns.map(([{ name }, value]) => [name, value])));

      // `.raw()` gives every value as its bytes on the wire.
      const [raw] = await run(sql`select * from t`.raw());
      expect(raw.map((value: Uint8Array) => Buffer.from(value).toString("hex"))).toEqual(
        values.map(value => onTheWire(value).toString("hex")),
      );
    } finally {
      server.close();
    }
  });
});
