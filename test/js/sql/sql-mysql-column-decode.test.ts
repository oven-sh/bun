// How a result column becomes a JS value, for column definitions that no
// container image sends. A mock sends them: all wire-protocol bytes come from
// test/js/sql/wire-frames.ts.
import { SQL } from "bun";
import { describe, expect, test } from "bun:test";
import {
  listeningServer,
  mysqlAckSessionSetup,
  mysqlBinaryDate,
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

const MYSQL_TYPE_DECIMAL = 0x00;
const MYSQL_TYPE_LONG = 0x03;
const MYSQL_TYPE_NULL = 0x06;
const MYSQL_TYPE_NEWDATE = 0x0e;
const MYSQL_TYPE_TIMESTAMP2 = 0x11;
const MYSQL_TYPE_DATETIME2 = 0x12;
const MYSQL_TYPE_TIME2 = 0x13;
const MYSQL_TYPE_NEWDECIMAL = 0xf6;
const MYSQL_TYPE_BLOB = 0xfc;
const MYSQL_TYPE_VAR_STRING = 0xfd;
const MYSQL_TYPE_STRING = 0xfe;
const BINARY_FLAG = 0x80;
const BINARY = 63;
const UTF8MB4_BIN = 46;

type Column = Parameters<typeof mysqlColumnDefinition>[1];
/** What the mock answers a statement text with: over COM_QUERY, and over COM_STMT_EXECUTE. */
type Response = { text: Buffer; binary: Buffer };

async function mockServer(responses: Record<string, Response>) {
  return await listeningServer(socket => {
    let buffered = Buffer.alloc(0);
    let authed = false;
    const prepared: string[] = [];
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
          case 0x03: // COM_QUERY: Int<1>(0x03) String<EOF>(query)
            return void socket.write(responses[payload.subarray(1).toString()].text);
          case 0x16: // COM_STMT_PREPARE. The client takes the columns from each result set.
            prepared.push(payload.subarray(1).toString());
            return void socket.write(mysqlStmtPrepareOk(1, prepared.length, 0, 0));
          case 0x17: // COM_STMT_EXECUTE: Int<1>(0x17) Int<4>(statement_id) ...
            return void socket.write(responses[prepared[payload.readUInt32LE(1) - 1]].binary);
        }
      });
    });
  });
}

/** A column after the one under test. It is 7 only when the reader took exactly the bytes of the value before it. */
const last: Column = { name: "last", type: MYSQL_TYPE_LONG, charset: BINARY, flags: BINARY_FLAG };
/** One row of `column` and `last`, with the value of `column` as each protocol sends it. */
const oneValue = (column: Column, text: string, binary: Buffer): Response => ({
  text: mysqlTextResultSet(1, [column, last], [[text, "7"]]),
  binary: mysqlBinaryResultSet(1, [column, last], [[binary, mysqlBinaryLong(7)]]),
});

const protocols = [
  ["text", true],
  ["binary", false],
] as const;

// A string or blob column holds bytes when its character set is 63 (`binary`).
// MySQL and MariaDB also set BINARY_FLAG on such a column, and on a text column
// with a `_bin` collation. StarRocks sets no column flags at all.
describe("MySQL: character set 63 decides between a Buffer and a string", () => {
  // Not UTF-8: a string cannot hold these bytes.
  const bytes = Buffer.from("ff0061", "hex");
  type Value = Buffer | string | number;
  const columns: [definition: Column, value: Value][] = [
    [{ name: "starrocks_varbinary", type: MYSQL_TYPE_BLOB, charset: BINARY, flags: 0 }, bytes],
    [{ name: "starrocks_other", type: MYSQL_TYPE_STRING, charset: BINARY, flags: 0 }, bytes],
    [{ name: "mysql_blob", type: MYSQL_TYPE_BLOB, charset: BINARY, flags: BINARY_FLAG }, bytes],
    [{ name: "mysql_varchar_bin", type: MYSQL_TYPE_VAR_STRING, charset: UTF8MB4_BIN, flags: BINARY_FLAG }, "text"],
    [{ name: "mysql_varchar", type: MYSQL_TYPE_VAR_STRING, charset: 33, flags: 0 }, "text"],
    // After `SET NAMES binary` the server converts no text column: it sends the bytes the
    // column has in its own character set, under character set 63. This is "é" in latin1.
    [{ name: "names_binary_varchar", type: MYSQL_TYPE_VAR_STRING, charset: BINARY, flags: 0 }, Buffer.from([0xe9])],
    // A decimal is ASCII digits with character set 63, with or without the flag.
    [{ name: "newdecimal", type: MYSQL_TYPE_NEWDECIMAL, charset: BINARY, flags: BINARY_FLAG }, "1.50"],
    [{ name: "newdecimal_no_flag", type: MYSQL_TYPE_NEWDECIMAL, charset: BINARY, flags: 0 }, "1.50"],
    [{ name: "decimal", type: MYSQL_TYPE_DECIMAL, charset: BINARY, flags: BINARY_FLAG, columnLength: 6 }, "1.50"],
    [{ name: "decimal_no_flag", type: MYSQL_TYPE_DECIMAL, charset: BINARY, flags: 0, columnLength: 6 }, "1.50"],
    [last, 7],
  ];
  const definitions = columns.map(([definition]) => definition);
  const values = columns.map(([, value]) => value);
  const asText = (value: Value) => (Buffer.isBuffer(value) ? value : Buffer.from(String(value)));
  // In a binary row a LONG is Int<4>. Every other type here is string<lenenc>.
  const asBinary = (value: Value) => (typeof value === "number" ? mysqlBinaryLong(value) : asText(value));
  const response: Response = {
    text: mysqlTextResultSet(1, definitions, [values.map(asText)]),
    binary: mysqlBinaryResultSet(1, definitions, [
      values.map(value => (typeof value === "number" ? mysqlBinaryLong(value) : mysqlLenencStr(value))),
    ]),
  };

  test.each(protocols)("%s protocol", async (_, simple) => {
    const { port, server } = await mockServer({ "select * from t": response });
    try {
      await using sql = new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 });
      const run = (query: any) => (simple ? query.simple() : query);

      const [row] = await run(sql`select * from t`);
      expect(row).toEqual(Object.fromEntries(columns.map(([{ name }, value]) => [name, value])));

      // `.raw()` gives every value as its bytes on the wire.
      const [raw] = await run(sql`select * from t`.raw());
      expect(raw.map((value: Uint8Array) => Buffer.from(value).toString("hex"))).toEqual(
        values.map(value => (simple ? asText : asBinary)(value).toString("hex")),
      );
    } finally {
      server.close();
    }
  });
});

// MySQL uses these types for storage and never sends them. A binary row has no
// lengths but the ones its column types imply, so a value that is read with the
// wrong length moves every column after it.
describe("MySQL: types that a MySQL server does not send", () => {
  const column = (type: number): Column => ({ name: "v", type, charset: BINARY, flags: BINARY_FLAG, columnLength: 19 });
  const date = oneValue(column(MYSQL_TYPE_NEWDATE), "2024-06-15", mysqlBinaryDate(2024, 6, 15));

  test.each(protocols)("NEWDATE is a DATE in the %s protocol", async (_, simple) => {
    const { port, server } = await mockServer({ "select * from t": date });
    try {
      await using sql = new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 });
      const query = sql`select * from t`;
      expect([...(await (simple ? query.simple() : query))]).toEqual([
        { v: new Date("2024-06-15T00:00:00.000Z"), last: 7 },
      ]);
    } finally {
      server.close();
    }
  });

  test("a NULL column has no bytes in a binary row", async () => {
    // Its bit in the NULL bitmap is clear, and no value follows for it.
    const { port, server } = await mockServer({
      "select * from t": oneValue({ ...column(MYSQL_TYPE_NULL), columnLength: 4 }, "", Buffer.alloc(0)),
    });
    try {
      await using sql = new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 });
      expect([...(await sql`select * from t`)]).toEqual([{ v: null, last: 7 }]);
    } finally {
      server.close();
    }
  });

  test.each([
    ["TIMESTAMP2", MYSQL_TYPE_TIMESTAMP2],
    ["DATETIME2", MYSQL_TYPE_DATETIME2],
    ["TIME2", MYSQL_TYPE_TIME2],
  ])("%s in a binary row rejects the query that reads it", async (_, type) => {
    const { port, server } = await mockServer({
      "select * from t": oneValue(column(type), "2024-06-15", mysqlBinaryDate(2024, 6, 15)),
      "select * from d": date,
    });
    try {
      await using sql = new SQL({ url: `mysql://root@127.0.0.1:${port}/db`, max: 1 });
      const rejection = await sql`select * from t`.then(
        rows => [...rows],
        err => ({ name: err.name, code: err.code }),
      );
      // The connection stays in step with the server.
      const next = [...(await sql`select * from d`)];
      expect({ rejection, next }).toEqual({
        rejection: { name: "MySQLError", code: "ERR_MYSQL_UNSUPPORTED_COLUMN_TYPE" },
        next: [{ v: new Date("2024-06-15T00:00:00.000Z"), last: 7 }],
      });
    } finally {
      server.close();
    }
  });
});
