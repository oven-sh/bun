import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createHashTables, hashOf } from "../../src/codegen/create-hash-table.ts";

test("the hash is rapidhash in 24 bits, at every length that it treats differently", () => {
  const keys = Array.from({ length: 200 }, (_, length) =>
    String.fromCharCode(...Array.from({ length }, (_, i) => 33 + ((i * 37 + length * 11) % 94))),
  );
  expect(keys.map(hashOf)).toEqual(keys.map(key => Number(Bun.hash.rapidhash(key) & 0xffffffn)));
});

test("a hash of 0 has a stand-in", () => {
  expect([Bun.hash.rapidhash("k13394162") & 0xffffffn, hashOf("k13394162")]).toEqual([0n, 0x800000]);
});

test.each([
  ["thing", "setThing"],
  ["jsThing", "setJSThing"],
  ["jsonThing", "setJsonThing"],
  ["WebCore::jsThing", "WebCore::setJSThing"],
])("the setter for %s is %s", (getter, setter) => {
  expect(createHashTables(`@begin t\na ${getter} CustomAccessor\n@end`, "linux")).toContain(`, ${getter}, ${setter} }`);
});

test("every kind of row", () => {
  expect(
    createHashTables(
      `/* Source for a.lut.h
@begin thingTable
    native      functionNative            DontDelete|Function 2
    intrinsic   &Generated::jsIntrinsic   Function 1 AbsIntrinsic
    builtin     JSBuiltin                 Function|Builtin 0
    cell        GlobalObject::m_cell      CellProperty
    Class       GlobalObject::m_class     ClassStructure
    lazy        createLazy                PropertyCallback
    CONSTANT    7                         ReadOnly|ConstantInteger
    writable    thingWritable             CustomAccessor
    readOnly    jsReadOnly                ReadOnly|CustomAccessor
@end
@begin otherTable
    a           createA                   PropertyCallback
@end
*/`,
      "linux",
    ),
  ).toMatchInlineSnapshot(`
    "#pragma once
    // File generated via \`create-hash-table.ts\`
    static constinit const struct CompactHashIndex thingTableIndex[32] = {
        { 0, -1 },
        { 1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { 2, -1 },
        { -1, -1 },
        { 4, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { 6, -1 },
        { -1, -1 },
        { 8, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { 5, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { -1, -1 },
        { 7, -1 },
        { 3, -1 },
    };

    static constinit const struct HashTableValue thingTableValues[9] = {
       { "native"_s, static_cast<unsigned>(PropertyAttribute::DontDelete|PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, &functionNative, 2 } },
       { "intrinsic"_s, static_cast<unsigned>(PropertyAttribute::Function), AbsIntrinsic, { HashTableValue::NativeFunctionType, &Generated::jsIntrinsic, 1 } },
       { "builtin"_s, ((static_cast<unsigned>(PropertyAttribute::Function|PropertyAttribute::Builtin)) & ~PropertyAttribute::Function) | PropertyAttribute::Builtin, NoIntrinsic, { HashTableValue::BuiltinGeneratorType, thingBuiltinCodeGenerator, 0 } },
       { "cell"_s, static_cast<unsigned>(PropertyAttribute::CellProperty), NoIntrinsic, { HashTableValue::LazyCellPropertyType, OBJECT_OFFSETOF(GlobalObject, m_cell) } },
       { "Class"_s, static_cast<unsigned>(PropertyAttribute::ClassStructure), NoIntrinsic, { HashTableValue::LazyClassStructureType, OBJECT_OFFSETOF(GlobalObject, m_class) } },
       { "lazy"_s, static_cast<unsigned>(PropertyAttribute::PropertyCallback), NoIntrinsic, { HashTableValue::LazyPropertyType, createLazy } },
       { "CONSTANT"_s, static_cast<unsigned>(PropertyAttribute::ReadOnly|PropertyAttribute::ConstantInteger), NoIntrinsic, { HashTableValue::ConstantType, 7 } },
       { "writable"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, thingWritable, setThingWritable } },
       { "readOnly"_s, static_cast<unsigned>(PropertyAttribute::ReadOnly|PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, jsReadOnly, 0 } },
    };

    static constinit const struct HashTable thingTable =
        { 9, 31, true, nullptr, thingTableValues, thingTableIndex };

    static constinit const struct CompactHashIndex otherTableIndex[2] = {
        { -1, -1 },
        { 0, -1 },
    };

    static constinit const struct HashTableValue otherTableValues[1] = {
       { "a"_s, static_cast<unsigned>(PropertyAttribute::PropertyCallback), NoIntrinsic, { HashTableValue::LazyPropertyType, createA } },
    };

    static constinit const struct HashTable otherTable =
        { 1, 1, false, nullptr, otherTableValues, otherTableIndex };
    "
  `);
});

test("a mention of @begin in the code around a table is no table", () => {
  const table = "/*\n@begin t\na b Function 1\n@end\n*/\n";
  const mention = "int a; // see @begin t\n";
  expect(createHashTables(mention + table + mention, "linux")).toBe(createHashTables(table, "linux"));
});

test("a lookup finds every key", () => {
  const keys = Array.from({ length: 300 }, (_, i) => `key${i}`);
  const text = createHashTables(`@begin t\n${keys.map(key => `${key} a PropertyCallback\n`).join("")}@end`, "linux");
  const index = Array.from(text.matchAll(/^ {4}\{ (-?\d+), (-?\d+) \},$/gm), ([, row, next]) => [+row, +next]);
  const mask = Number(/\{ 300, (\d+),/.exec(text)![1]);
  // HashTable::entry() in runtime/Lookup.h
  const find = (key: string) => {
    let [row, next] = index[hashOf(key) & mask];
    while (keys[row] !== key && next !== -1) [row, next] = index[next];
    return keys[row];
  };
  expect(index.length).toBeGreaterThan(mask + 1);
  expect(keys.map(find)).toEqual(keys);
});

test.each([
  ["win32", ["windows", "other"]],
  ["darwin", ["posix", "other"]],
  ["freebsd", ["posix", "other"]],
  ["linux", ["posix", "linux"]],
  ["android", ["posix", "linux"]],
])("the rows for %s", (platform, keys) => {
  const rows = [
    ...["#if OS(WINDOWS)", "windows a PropertyCallback", "#endif"],
    ...["#if !OS(WINDOWS)", "posix a PropertyCallback", "#endif"],
    ...["#if OS(LINUX)", "linux a PropertyCallback", "#else", "other a PropertyCallback", "#endif"],
  ];
  for (const newline of ["\n", "\r\n"]) {
    const text = createHashTables(["@begin t", ...rows, "@end", ""].join(newline), platform);
    expect(Array.from(text.matchAll(/"(\w+)"_s/g), match => match[1])).toEqual(keys);
  }
});

test.each([
  ["@begin t\na b\n@end", "t: cannot read `a b`"],
  ["@begin t\na b Function\n@end", "t: the function a has no length"],
  ["@begin t\na b CellProperty\n@end", "b is not Class::member"],
  ["@begin t\n#if ENABLE(A)\n#endif\n@end", "t: cannot read `#if ENABLE(A)`"],
  ["@begin t\n#if OS(LINUX)\n#if OS(LINUX)\n@end", "t: cannot read `#if OS(LINUX)`"],
  ["@begin t\n#if OS(LINUX)\n@end", "t: #if without #endif"],
  ["@begin t\n#endif\n@end", "t: cannot read `#endif`"],
  ["@begin t\n#if OS(LINUX)\n#else\n#else\n#endif\n@end", "t: cannot read `#else`"],
  ["@begin t\n// See Below Here\n@end", "t: cannot read `// See Below Here`"],
  ["@begin t\né b Function 1\n@end", "t: cannot read `é b Function 1`"],
  ["@begin t\na b Function| 1\n@end", "t: cannot read `a b Function| 1`"],
  ["@begin t\na b Function 1\na c Function 1\n@end", "t: a is there twice"],
  ["@begin t\na b PropertyCallback 1\n@end", "t: cannot read `a b PropertyCallback 1`"],
  ["@begin t\na b Function 010\n@end", "t: cannot read `a b Function 010`"],
  ["@begin t\na get<T> CustomAccessor\n@end", "t: get<T> gives no name for a setter"],
  ["@begin t\na b Accessor\n@end", "t: the engine takes a for a kind of value that is not generated"],
  ["@begin t\na b DOMJITFunction 1\n@end", "t: the engine takes a for a kind of value that is not generated"],
  ["@begin t\na b Function|Builtin 1\n@end", "t: the engine takes a for a kind of value that is not generated"],
  ["@begin t\n@begin u\n@end", "a table is `@begin name`"],
  ["int a;", "a table is `@begin name`"],
  ["@begin t\na b Function 1\n", "a table is `@begin name`"],
  ["@begin\na b Function 1\n@end", "a table is `@begin name`"],
])("%j is refused", (source, message) => {
  expect(() => createHashTables(source, "linux")).toThrow(message);
});

test("an unknown platform is refused", () => {
  expect(() => createHashTables("@begin t\n@end", "macos")).toThrow("macos is not one of");
});

test.concurrent.each([
  ["writes the header", "a b Function 1", 0],
  ["names the file that it cannot read", "a b", 1],
])("the script %s", async (_, row, expected) => {
  const source = `@begin t\n${row}\n@end`;
  using dir = tempDir("create-hash-table", { "a.cpp": source });
  const script = join(import.meta.dir, "../../src/codegen/create-hash-table.ts");
  await using proc = Bun.spawn({
    cmd: [bunExe(), script, "--input=a.cpp", "--output=a.lut.h", "--platform=linux"],
    cwd: String(dir),
    env: bunEnv,
    stdout: "ignore",
    stderr: "pipe",
  });
  const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
  const output = join(String(dir), "a.lut.h");
  expect({ stderr, written: existsSync(output) && readFileSync(output, "utf8") }).toEqual(
    expected === 0
      ? { stderr: "", written: createHashTables(source, "linux") }
      : { stderr: `error: t: cannot read \`a b\`\n  at: ${join(String(dir), "a.cpp")}\n`, written: false },
  );
  expect(exitCode).toBe(expected);
});
