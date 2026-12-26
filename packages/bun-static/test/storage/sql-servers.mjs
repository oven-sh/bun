// As much of Postgres and MySQL as a client needs. They print what they get, and always have the same rows.
import { once } from "node:events";
import { createServer } from "node:net";

const join = (...parts) =>
  Buffer.concat(parts.flat().map(part => Buffer.from(typeof part === "number" ? [part] : part)));
const little = (n, size) => Buffer.from(Array.from({ length: size }, (_, at) => n >> (8 * at)));
const big = (n, size) => little(n, size).reverse();

/** "spoil" changes a result before it is sent. The server then closes. */
export const settings = { spoil: undefined, isQuiet: false };
const heard = (...words) => settings.isQuiet || console.log("  heard", ...words);
/** "sizeOf" gives that of the next message, once it has five bytes. */
async function serve(open) {
  const server = createServer(socket => {
    const result = bytes => (settings.spoil ? socket.end(settings.spoil(bytes)) : socket.write(bytes));
    const { sizeOf, take } = open(
      socket.setNoDelay().on("error", () => {}),
      result,
    );
    let input = join();
    socket.on("data", bytes => {
      input = join(input, bytes);
      for (let size; input.length > 4 && (size = sizeOf(input)) <= input.length; input = input.subarray(size))
        take(input.subarray(0, size));
    });
  });
  await once(server.unref().listen(0, "127.0.0.1"), "listening");
  return server.address().port;
}

const message = (kind, ...body) => join(kind, big(4 + join(...body).length, 4), ...body);
const cell = x => (x === null ? big(-1, 4) : join(big(Buffer.byteLength(x), 4), x));
/** The name, the type, the text, and the bytes if they are others. */
const POSTGRES = [
  ["é", 25, "té"],
  ["same", 23, "-7", big(-7, 4)],
  ["__proto__", 114, '{"a":[1]}'],
  ["same", 20, "9007199254740993", join(big(0x200000, 4), big(1, 4))],
  ["bool", 16, "t", join(1)],
  ["bytes", 17, "\\x6162", "ab"],
  ["date", 1184, "2000-01-01 00:00:01+00", join(big(0, 4), big(1e6, 4))],
  ["list", 1009, '{{a,NULL},{"b c",d}}'],
  ["integers", 1007, "{5}", join([1, 0, 23, 1, 1, 4, 5].map(n => big(n, 4)))],
  ["nothing", 25, null],
];
const postgres = await serve((socket, result) => {
  const ready = message("Z", "I");
  const fields = POSTGRES.map(([name, type]) =>
    join(name, 0, big(1, 4), big(2, 2), big(type, 4), big(-1, 2), big(-1, 4), 0, 0),
  );
  const columns = message("T", big(fields.length, 2), fields);
  function rows(isBinary) {
    const row = message(
      "D",
      big(fields.length, 2),
      POSTGRES.map(([, , text, bytes = text], n) => cell(isBinary(n) ? bytes : text)),
    );
    return join(row, row, message("C", "SELECT 2\0"));
  }
  let [hasStarted, answers] = [false, []];
  function take(bytes) {
    if (!hasStarted) return ((hasStarted = true), socket.write(join(message("R", big(0, 4)), ready)));
    const [kind, body] = [String.fromCharCode(bytes[0]), bytes.subarray(5)];
    if ("PBQd".includes(kind)) heard(kind, body.length > 999 ? body.length : JSON.stringify(body.toString("latin1")));
    if (kind === "P")
      answers.push(message("1"), message("t", body.subarray(body.indexOf(0, body.indexOf(0) + 1) + 1)), columns);
    else if (kind === "B")
      answers.push(
        message("2"),
        rows(n => body.at(2 * (n - fields.length) + 1) === 1),
      );
    else if (kind === "S")
      answers.at(-1) === columns
        ? socket.write(join(answers.splice(0), ready))
        : result(join(answers.splice(0), ready));
    else if (kind === "c") result(join(message("C", "COPY 1\0"), ready));
    else if (kind !== "Q") return;
    else if (body.includes("wrong")) result(join(message("E", "SERROR\0C42601\0Mé\0P1\0\0"), ready));
    else if (body.includes("long")) {
      const row = message(
        "D",
        big(2, 2),
        ["long", "長い"].map(text => cell(text.repeat(300_000))),
      );
      result(join(message("T", big(2, 2), fields[0], fields.at(-1)), row, message("C", "SELECT 1\0"), ready));
    } else if (body.includes("stdin")) result(message("G", 0, 0, 0));
    else if (body.includes("stdout"))
      result(
        join(
          message("H", 0, 0, 0),
          message("d", "a"),
          message("d", "b"),
          message("c"),
          message("C", "COPY 2\0"),
          ready,
        ),
      );
    else
      result(
        join(
          columns,
          rows(() => false),
          ready,
        ),
      );
  }
  return { sizeOf: input => (hasStarted ? 1 + input.readInt32BE(1) : input.readInt32BE()), take };
});

const counted = text => join(Buffer.byteLength(text), text);
/** The same, with the character set in the third place. */
const MYSQL = [
  ["é", 253, 45, "té"],
  ["3", 3, 63, "-7", little(-7, 4)],
  ["long", 8, 63, "9007199254740993", join(little(1, 4), little(0x200000, 4))],
  ["json", 245, 63, "[1]"],
  ["bytes", 252, 63, "ab"],
  ["date", 12, 63, "2000-01-02 03:04:05", join(7, little(2000, 2), 1, 2, 3, 4, 5)],
];
const mysql = await serve((socket, result) => {
  const packets = (first, ...bodies) =>
    join(bodies.flat().map((body, n) => join(little(body.length, 3), first + n, body)));
  const column = ([name, type, set]) =>
    join(
      ["def", "", "t", "t", name, name].map(counted),
      12,
      little(set, 2),
      little(9, 4),
      type,
      set === 63 ? 128 : 0,
      0,
      0,
      0,
      0,
    );
  const [ok, end, columns] = [join(0, 3, 4, 2, 0, 0, 0), join(254, 0, 0, 2, 0), MYSQL.map(column)];
  const rows = row => result(packets(1, join(columns.length), columns, end, row, row, end));
  socket.write(
    packets(
      0,
      join(
        10,
        "8.0.0\0",
        little(1, 4),
        "12345678\0",
        8,
        0x82,
        45,
        2,
        0,
        11,
        0,
        21,
        Buffer.alloc(10),
        "123456789012\0mysql_native_password\0",
      ),
    ),
  );
  function take(bytes) {
    const [kind, body] = [bytes[4], bytes.subarray(5)];
    if (bytes[3] || body.includes("SET ")) return socket.write(packets(bytes[3] + 1, ok));
    if (kind === 1) return socket.end();
    heard(kind, body.length > 999 ? body.length : JSON.stringify(body.toString("latin1")));
    if (body.includes("wrong")) result(packets(1, join(255, little(1064, 2), "#42000é")));
    else if (kind === 3) rows(join(MYSQL.map(([, , , text]) => counted(text))));
    else if (kind === 23)
      rows(
        join(
          0,
          0,
          MYSQL.map(([, , , text, bytes = counted(text)]) => bytes),
        ),
      );
    else if (kind === 22)
      socket.write(
        packets(1, join(0, little(1, 4), little(columns.length, 2), 1, 0, 0, 0, 0), columns[0], end, columns, end),
      );
  }
  return { sizeOf: input => 4 + input.readUIntLE(0, 3), take };
});

export const URLS = [`postgres://u@127.0.0.1:${postgres}/d?sslmode=disable`, `mysql://u@127.0.0.1:${mysql}/d`];
