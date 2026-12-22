import { heapStats } from "bun:jsc";
import { describe, expect, test } from "bun:test";

const size = 100_000;
const count = 50;
const bytes = new Uint8Array(size).fill(65);
let made = 0;
const text = () => `${made++} `.repeat(size / 2).slice(0, size);

function knownToCollector() {
  for (let i = 0; i < 3; i++) Bun.gc(true);
  return heapStats().extraMemorySize;
}

const kinds: Record<string, () => unknown> = {
  "a FormData with a text": () => {
    const form = new FormData();
    form.set("a", text());
    return form;
  },
  "a FormData with a Blob": () => {
    const form = new FormData();
    form.append("a", new Blob([bytes]));
    return form;
  },
  "a FormData that was parsed": () => new Response(new URLSearchParams({ a: text() })).formData(),
  "a FormData with many fields": () => {
    const form = new FormData();
    for (let i = 0; i < 1000; i++) form.append("field", `value ${made++} `.repeat(10));
    return form;
  },
};

describe("the garbage collector knows the size of", () => {
  test.each(Object.keys(kinds))("%s", async kind => {
    const held = [await kinds[kind]()];
    const before = knownToCollector();
    for (let i = 0; i < count; i++) held.push(await kinds[kind]());
    // Bytes that somebody else held when they were added count as half.
    expect(knownToCollector() - before).toBeGreaterThan((count * size) / 3);
    held.length = 0;
    expect(knownToCollector() - before).toBeLessThan((count * size) / 10);
  });
});

test("FormData objects that become smaller are known to be smaller", () => {
  const objects = Array.from({ length: count }, () => new FormData());
  const setAll = (value: () => string) => objects.forEach(object => object.set("a", value()));
  const before = knownToCollector();
  setAll(text);
  expect(knownToCollector() - before).toBeGreaterThan((count * size) / 3);
  setAll(() => "short");
  expect(knownToCollector() - before).toBeLessThan((count * size) / 5);
  setAll(text);
  objects.forEach(object => object.delete("a"));
  expect(knownToCollector() - before).toBeLessThan((count * size) / 5);
});

test("a FormData whose fields become smaller one by one is known to be smaller", () => {
  const form = new FormData();
  const names = Array.from({ length: count }, (_, i) => `field-${i}`);
  const before = knownToCollector();
  for (const name of names) form.append(name, text());
  expect(knownToCollector() - before).toBeGreaterThan((count * size) / 3);
  for (const name of names) form.set(name, "short");
  expect(knownToCollector() - before).toBeLessThan((count * size) / 5);
  for (const name of names) form.set(name, text());
  expect(knownToCollector() - before).toBeGreaterThan((count * size) / 3);
  for (const name of names) form.delete(name);
  expect(knownToCollector() - before).toBeLessThan((count * size) / 5);
});

test("the bytes of a FormData's file are not counted again for the File that get() makes", () => {
  const blob = new Blob([bytes]);
  const form = new FormData();
  form.append("a", blob, "a.bin");
  const before = knownToCollector();
  const file = form.get("a") as File;
  expect(knownToCollector() - before).toBeLessThan(size * 0.75);
  expect(file.size).toBe(size);
  form.append("b", "another entry");
  form.delete("b");
  expect(knownToCollector() - before).toBeLessThan(size * 0.75);
  expect(form.get("a")).toBe(file);
});
