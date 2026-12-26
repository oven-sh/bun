import { readFileSync } from "node:fs";
import { join } from "node:path";
import ERROR_CODES from "../../../../src/jsc/bindings/ErrorCode";

const source = readFileSync(join(import.meta.dir, "../../../../src/jsc/bindings/ErrorCode.cpp"), "utf8");
const cases = source.slice(source.indexOf("(Bun::jsFunctionMakeErrorWithCode,"));
const TEXT = /"(?:[^"\\]|\\["\\n])*"(?=_s)/g;

/** The text around the arguments of each message. It is null for those that take more than that. */
const pieces = new Map<string, string[] | null>();
for (const [, name, count, texts] of source.matchAll(/^ *\{ ErrorCode::(\w+), (\d), \{ (.*) \} \},$/gm))
  pieces.set(name, JSON.parse(`[${texts.match(TEXT)!.slice(0, +count + 1)}]`));
for (const [, name] of cases.matchAll(/case (?:Bun::)?ErrorCode::(\w+):/g)) pieces.set(name, null);
const constant = String.raw`case (?:Bun::)?ErrorCode::(\w+):[{\s]+return JSC::JSValue::encode\(createError\(globalObject, ErrorCode::\1, (${TEXT.source})_s\)\);`;
for (const [, name, text] of cases.matchAll(new RegExp(constant, "g"))) pieces.set(name, [JSON.parse(text)]);
if (pieces.get("ERR_STREAM_DESTROYED")?.length !== 2 || pieces.get("ERR_STREAM_WRITE_AFTER_END")?.length !== 1)
  throw new Error("the messages of ErrorCode.cpp are no longer where they were");

export const data = {
  /** A line for each number that $ERR_CODE stands for. */
  errorCodes:
    ERROR_CODES.flatMap(([code, C, name, ...others]) => [
      { id: code, code, C, name },
      ...others.flatMap(C => (C ? { id: `${code}_${C.name}`, code, C, name: undefined } : [])),
    ])
      .map(({ id, code, C, name }, n) => {
        const entry = [code, C.name, name ?? C.name, pieces.has(id) ? pieces.get(id) : ["", ""]];
        return `\n${n} ${JSON.stringify(entry)}`;
      })
      .join("") + "\n",
};
