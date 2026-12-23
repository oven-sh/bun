import { expect, test } from "bun:test";
import { Console } from "node:console";

function streamThatThrowsOnce(fail: () => unknown) {
  const written: string[] = [];
  let asked = 0;
  return {
    written,
    write(text: string) {
      written.push(text);
      return true;
    },
    listenerCount() {
      if (asked++ === 0) fail();
      return 1;
    },
    once() {},
    removeListener() {},
  };
}

test("a Console writes the line again where memory ran out before write() was called", () => {
  const stream = streamThatThrowsOnce(() => "x".repeat(2 ** 31));
  new Console(stream as unknown as NodeJS.WritableStream).log("hi");
  expect(stream.written).toEqual(["hi\n"]);
});

test("another error ahead of write() is swallowed, and the line with it", () => {
  const stream = streamThatThrowsOnce(() => new Array(-1));
  new Console(stream as unknown as NodeJS.WritableStream).log("hi");
  expect(stream.written).toEqual([]);
});
