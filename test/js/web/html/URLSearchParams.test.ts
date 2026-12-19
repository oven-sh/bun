import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
import { edenGC, fullGC, heapStats } from "bun:jsc";
import { describe, expect, it } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug } from "harness";
import { inspect } from "node:util";
import { extraMemoryOf } from "../../bun/util/extra-memory";

describe("URLSearchParams", () => {
  it("inspects its pairs with a copy of the enumerable options", () => {
    const show = (options: object) => new URLSearchParams("a=bc")[inspect.custom](2, options);
    const cut = "URLSearchParams { 'a' => 'b'... 1 more character }";
    const options = { depth: 2, maxStringLength: 1 };
    expect([show(options), show(Object.freeze({ ...options })), show(Object.create(options))]).toEqual([cut, cut, cut]);
    expect(options).toEqual({ depth: 2, maxStringLength: 1 });
    expect(show(Object.defineProperty({}, "maxStringLength", { value: 1 }))).toBe("URLSearchParams { 'a' => 'bc' }");
    try {
      Object.assign(Object.prototype, { maxStringLength: 1 });
      expect(show({ depth: 2 })).toBe(cut);
    } finally {
      Reflect.deleteProperty(Object.prototype, "maxStringLength");
    }
  });

  it("does not crash when calling .toJSON() on a URLSearchParams object with a large number of properties", () => {
    const props = {
      "id": "1296269",
      "node_id": "MDEwOlJlcG9zaXRvcnkxMjk2MjY5",
      "name": "Hello-World",
      "full_name": "octocat/Hello-World",
      "owner": "[object Object]",
      "private": "false",
      "html_url": "https://github.com/octocat/Hello-World",
      "description": "This your first repo!",
      "fork": "false",
      "url": "https://api.github.com/repos/octocat/Hello-World",
      "archive_url": "https://api.github.com/repos/octocat/Hello-World/{archive_format}{/ref}",
      "assignees_url": "https://api.github.com/repos/octocat/Hello-World/assignees{/user}",
      "blobs_url": "https://api.github.com/repos/octocat/Hello-World/git/blobs{/sha}",
      "branches_url": "https://api.github.com/repos/octocat/Hello-World/branches{/branch}",
      "collaborators_url": "https://api.github.com/repos/octocat/Hello-World/collaborators{/collaborator}",
      "comments_url": "https://api.github.com/repos/octocat/Hello-World/comments{/number}",
      "commits_url": "https://api.github.com/repos/octocat/Hello-World/commits{/sha}",
      "compare_url": "https://api.github.com/repos/octocat/Hello-World/compare/{base}...{head}",
      "contents_url": "https://api.github.com/repos/octocat/Hello-World/contents/{+path}",
      "contributors_url": "https://api.github.com/repos/octocat/Hello-World/contributors",
      "deployments_url": "https://api.github.com/repos/octocat/Hello-World/deployments",
      "downloads_url": "https://api.github.com/repos/octocat/Hello-World/downloads",
      "events_url": "https://api.github.com/repos/octocat/Hello-World/events",
      "forks_url": "https://api.github.com/repos/octocat/Hello-World/forks",
      "git_commits_url": "https://api.github.com/repos/octocat/Hello-World/git/commits{/sha}",
      "git_refs_url": "https://api.github.com/repos/octocat/Hello-World/git/refs{/sha}",
      "git_tags_url": "https://api.github.com/repos/octocat/Hello-World/git/tags{/sha}",
      "git_url": "git:github.com/octocat/Hello-World.git",
      "issue_comment_url": "https://api.github.com/repos/octocat/Hello-World/issues/comments{/number}",
      "issue_events_url": "https://api.github.com/repos/octocat/Hello-World/issues/events{/number}",
      "issues_url": "https://api.github.com/repos/octocat/Hello-World/issues{/number}",
      "keys_url": "https://api.github.com/repos/octocat/Hello-World/keys{/key_id}",
      "labels_url": "https://api.github.com/repos/octocat/Hello-World/labels{/name}",
      "languages_url": "https://api.github.com/repos/octocat/Hello-World/languages",
      "merges_url": "https://api.github.com/repos/octocat/Hello-World/merges",
      "milestones_url": "https://api.github.com/repos/octocat/Hello-World/milestones{/number}",
      "notifications_url": "https://api.github.com/repos/octocat/Hello-World/notifications{?since,all,participating}",
      "pulls_url": "https://api.github.com/repos/octocat/Hello-World/pulls{/number}",
      "releases_url": "https://api.github.com/repos/octocat/Hello-World/releases{/id}",
      "ssh_url": "git@github.com:octocat/Hello-World.git",
      "stargazers_url": "https://api.github.com/repos/octocat/Hello-World/stargazers",
      "statuses_url": "https://api.github.com/repos/octocat/Hello-World/statuses/{sha}",
      "subscribers_url": "https://api.github.com/repos/octocat/Hello-World/subscribers",
      "subscription_url": "https://api.github.com/repos/octocat/Hello-World/subscription",
      "tags_url": "https://api.github.com/repos/octocat/Hello-World/tags",
      "teams_url": "https://api.github.com/repos/octocat/Hello-World/teams",
      "trees_url": "https://api.github.com/repos/octocat/Hello-World/git/trees{/sha}",
      "clone_url": "https://github.com/octocat/Hello-World.git",
      "mirror_url": "git:git.example.com/octocat/Hello-World",
      "hooks_url": "https://api.github.com/repos/octocat/Hello-World/hooks",
      "svn_url": "https://svn.github.com/octocat/Hello-World",
      "homepage": "https://github.com",
      "language": "null",
      "forks_count": "9",
      "stargazers_count": "80",
      "watchers_count": "80",
      "size": "108",
      "default_branch": "master",
      "open_issues_count": "0",
      "is_template": "false",
      "topics": "octocat,atom,electron,api",
      "has_issues": "true",
      "has_projects": "true",
      "has_wiki": "true",
      "has_pages": "false",
      "has_downloads": "true",
      "has_discussions": "false",
      "archived": "false",
      "disabled": "false",
      "visibility": "public",
      "pushed_at": "2011-01-26T19:06:43Z",
      "created_at": "2011-01-26T19:01:12Z",
      "updated_at": "2011-01-26T19:14:43Z",
      "permissions": "[object Object]",
      "security_and_analysis": "[object Object]",
    };
    var params = new URLSearchParams();
    for (const key in props) {
      params.set(key, props[key as keyof typeof props]);
    }

    expect(params.toJSON()).toEqual(props);

    expect(Array.from(params.keys())).toHaveLength(params.size);
  });

  describe("non-standard extensions", () => {
    it("should support .length", () => {
      const params = new URLSearchParams();
      params.append("foo", "bar");
      params.append("foo", "boop");
      params.append("bar", "baz");
      // @ts-ignore
      expect(params.length).toBe(3);
      params.delete("foo");
      // @ts-ignore
      expect(params.length).toBe(1);
      params.append("foo", "bar");
      // @ts-ignore
      expect(params.length).toBe(2);
      params.delete("foo");
      params.delete("foo");
      // @ts-ignore
      expect(params.length).toBe(1);
      params.delete("bar");
      // @ts-ignore
      expect(params.length).toBe(0);
    });

    it("should support .toJSON", () => {
      const params = new URLSearchParams();
      params.append("foo", "bar");
      params.append("foo", "boop");
      params.append("bar", "baz");
      // @ts-ignore
      expect(params.toJSON() as Record<string, string | string[]>).toEqual({
        foo: ["bar", "boop"],
        bar: "baz",
      });
      expect(JSON.parse(JSON.stringify(params))).toEqual({
        foo: ["bar", "boop"],
        bar: "baz",
      });
      expect(Bun.inspect(params)).toBe(
        "URLSearchParams {" + "\n" + '  "foo": [ "bar", "boop" ],' + "\n" + '  "bar": "baz",' + "\n" + "}",
      );
      params.delete("foo");
      // @ts-ignore
      expect(params.toJSON()).toEqual({
        bar: "baz",
      });
      params.append("foo", "bar");
      // @ts-ignore
      expect(params.toJSON()).toEqual({
        foo: "bar",
        bar: "baz",
      });
      params.delete("foo");
      params.delete("foo");
      // @ts-ignore
      expect(params.toJSON()).toEqual({
        bar: "baz",
      });
      params.delete("bar");
      // @ts-ignore
      expect(params.toJSON()).toEqual({});

      expect(JSON.stringify(params)).toBe("{}");
    });

    it("should handle numeric string keys in .toJSON", () => {
      const params = new URLSearchParams();
      params.set("39208", "updated");
      // @ts-ignore
      expect(params.toJSON()).toEqual({ "39208": "updated" });
    });

    it("should handle various numeric keys in .toJSON", () => {
      const params = new URLSearchParams();
      params.set("0", "zero");
      params.set("100", "hundred");
      params.set("99999", "large");
      // @ts-ignore
      expect(params.toJSON()).toEqual({
        "0": "zero",
        "100": "hundred",
        "99999": "large",
      });
    });

    it("should handle mixed numeric and non-numeric keys in .toJSON", () => {
      const params = new URLSearchParams();
      params.set("name", "John");
      params.set("123", "numeric");
      params.set("age", "30");
      params.set("456", "another");
      // @ts-ignore
      expect(params.toJSON()).toEqual({
        "name": "John",
        "123": "numeric",
        "age": "30",
        "456": "another",
      });
    });

    it("should handle duplicate numeric keys in .toJSON", () => {
      const params = new URLSearchParams();
      params.append("100", "first");
      params.append("100", "second");
      params.append("name", "test");
      // @ts-ignore
      expect(params.toJSON() as Record<string, string | string[]>).toEqual({
        "100": ["first", "second"],
        "name": "test",
      });
    });

    it("toJSON with extra arguments should not crash", () => {
      const params = new URLSearchParams();
      params.set("39208", "updated");
      // toJSON should ignore extra arguments
      // @ts-ignore - intentionally passing extra args
      const result = params.toJSON({}, URLSearchParams, {}, "updated");
      expect(result).toEqual({ "39208": "updated" });
    });
  });
});

it("size property should be configurable (issue #9251)", () => {
  const descriptor = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, "size");
  expect(descriptor).toBeDefined();
  expect(descriptor!.configurable).toBe(true);
  expect(descriptor!.enumerable).toBe(true);
});

it(".delete second argument", () => {
  const params = new URLSearchParams("a=1&a=2&b=3");
  params.delete("a", 1 as any);
  params.delete("b", undefined);
  expect(params + "").toBe("a=2");
});

describe("USVString conversion of lone surrogates", () => {
  const loneHigh = "a\uD800b";
  const loneLow = "a\uDC00b";
  const replaced = "a\uFFFDb";

  it("get/getAll/has find an entry appended under a lone surrogate name", () => {
    const params = new URLSearchParams();
    params.append(loneHigh, "1");
    params.append(loneHigh, "2");

    expect([...params]).toEqual([
      [replaced, "1"],
      [replaced, "2"],
    ]);
    expect(params.has(loneHigh)).toBe(true);
    expect(params.get(loneHigh)).toBe("1");
    expect(params.getAll(loneHigh)).toEqual(["1", "2"]);

    // the converted spelling names the same entry
    expect(params.has(replaced)).toBe(true);
    expect(params.get(replaced)).toBe("1");
    expect(params.getAll(replaced)).toEqual(["1", "2"]);
  });

  it("lone high and lone low surrogates both convert to U+FFFD", () => {
    const params = new URLSearchParams();
    params.append(loneLow, "low");
    expect(params.get(loneLow)).toBe("low");
    expect(params.get(loneHigh)).toBe("low");
    expect(params.has(loneHigh)).toBe(true);
  });

  it("converts the value argument of .has()", () => {
    const params = new URLSearchParams();
    params.append("k", loneHigh);
    expect(params.get("k")).toBe(replaced);
    expect(params.has("k", loneHigh)).toBe(true);
    expect(params.has("k", replaced)).toBe(true);
  });

  it(".set() and .delete() address the converted entry", () => {
    const params = new URLSearchParams();
    params.append(loneHigh, "1");
    params.set(loneHigh, "2");
    expect([...params]).toEqual([[replaced, "2"]]);
    params.delete(loneHigh);
    expect(params.size).toBe(0);
  });

  it("serializes and round-trips the converted name", () => {
    const params = new URLSearchParams();
    params.append(loneHigh, "1");
    expect(params.toString()).toBe("a%EF%BF%BDb=1");
    expect(new URLSearchParams(params.toString()).get(loneHigh)).toBe("1");

    const url = new URL("https://example.com/");
    url.searchParams.append(loneHigh, "1");
    expect(url.search).toBe("?a%EF%BF%BDb=1");
    expect(url.searchParams.get(loneHigh)).toBe("1");
  });

  it("leaves valid surrogate pairs alone", () => {
    const params = new URLSearchParams();
    params.append("\u{1F600}", "emoji");
    expect(params.has("\u{1F600}")).toBe(true);
    expect(params.get("\u{1F600}")).toBe("emoji");
    expect(params.getAll("\u{1F600}")).toEqual(["emoji"]);
    expect(params.get("\uFFFD")).toBeNull();
    expect(params.toString()).toBe("%F0%9F%98%80=emoji");
  });
});

it(".has second argument", () => {
  const params = new URLSearchParams("a=1&a=2&b=3");
  expect(params.has("a", 1 as any)).toBe(true);
  expect(params.has("a", 2 as any)).toBe(true);
  expect(params.has("a", 3 as any)).toBe(false);
  expect(params.has("b", 3 as any)).toBe(true);
  expect(params.has("b", 4 as any)).toBe(false);
});

it("throws for a name or value that is too long to decode", () => {
  const long = Buffer.alloc(600_000, "é").toString();
  const ascii = Buffer.alloc(600_000, "a").toString();
  const url = new URL("http://x/?a=1");
  const params = url.searchParams;
  // With a 1 MiB limit the decoder is capped at 524288 UTF-8 bytes.
  const originalLimit = setSyntheticAllocationLimitForTesting(1024 * 1024);
  try {
    expect(() => new URLSearchParams(long)).toThrow("Out of memory");
    expect(() => new URLSearchParams("a=1&b=" + long)).toThrow("Out of memory");
    expect(() => new URL("http://x/?" + long).searchParams).toThrow("Out of memory");
    expect(() => {
      url.href = "http://x/?" + long;
    }).toThrow("Out of memory");
    expect(params.size).toBe(0);
    // ASCII without escapes doesn't need decoding.
    expect(new URLSearchParams(ascii).size).toBe(1);
  } finally {
    setSyntheticAllocationLimitForTesting(originalLimit);
  }
});

it("throws when the pair list can't grow", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        // With a 64 KiB limit the list is capped at 4096 pairs.
        const full = Buffer.alloc(8192, "a&").toString();
        const params = new URLSearchParams(full);
        for (const grow of [() => params.append("a", ""), () => params.set("b", ""), () => new URLSearchParams(full + "a")]) {
          try {
            grow();
            console.log("no error");
          } catch (e) {
            console.log(e.name, e.message);
          }
        }
        console.log(params.size);
      `,
    ],
    env: { ...bunEnv, BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT: String(64 * 1024) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "RangeError Out of memory\n".repeat(3) + "4096\n",
    stderr: "",
    exitCode: 0,
  });
});

it("throws when the serialized string is too long", () => {
  // Each character takes 6.
  const long = Buffer.alloc(200_000, "\xe9", "latin1").toString("latin1");
  const params = new URLSearchParams({ a: long });
  const url = new URL("http://x/");
  url.searchParams.append("a", long);
  const hashes = Buffer.alloc(400_000, "#").toString();
  const twice = new URLSearchParams({ a: hashes + hashes, b: hashes + hashes });
  const originalLimit = setSyntheticAllocationLimitForTesting(1024 * 1024);
  try {
    expect(() => params.toString().length).toThrow("Out of memory");
    expect(() => url.href.length).toThrow("Out of memory");
    expect(() => inspect(twice, { maxStringLength: null }).length).toThrow("Out of memory");
    expect(() => {
      new URL("http://x/").search = hashes;
    }).toThrow("Out of memory");
  } finally {
    setSyntheticAllocationLimitForTesting(originalLimit);
  }
  url.searchParams.set("a", "1");
  expect(url.href).toBe("http://x/?a=1");
});

it("a private field is no member of a record", () => {
  class ReturnsItsArgument {
    constructor(object: object) {
      return object;
    }
  }
  class Stamp extends ReturnsItsArgument {
    #field = "private";
  }
  const record = { a: "1" };
  new Stamp(record);
  expect([...new URLSearchParams(record)]).toEqual([["a", "1"]]);
  expect([...new Headers(record)]).toEqual([["a", "1"]]);
});

it("toJSON() runs no setter of Array.prototype", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        const params = new URLSearchParams("a=1&a=2&a=3");
        Object.defineProperty(Array.prototype, 2, { set() { throw new Error("called"); } });
        console.log(JSON.stringify(params));
      `,
    ],
    env: bunEnv,
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  expect(stdout).toBe('{"a":["1","2","3"]}\n');
  expect(exitCode).toBe(0);
});

const letters = (length: number) => Buffer.alloc(length, "a").toString();

it("sort() orders by code units, whatever the length and the width of the names", () => {
  const names: string[] = [];
  for (let length = 0; length <= 20; length++)
    for (let at = 0; at < length; at++)
      for (const unit of ["\0", "b", "\xff", "\u0100"]) names.push(letters(at) + unit + letters(length - at - 1));
  names.push(...Array.from({ length: 21 }, (_, length) => letters(length)));
  const params = new URLSearchParams(names.toReversed().map(name => [name, ""]));
  params.sort();
  expect([...params.keys()]).toEqual(names.toSorted());
});

type Pairs = [string, string][];

describe.each([
  ["URLSearchParams", (pairs: Pairs) => new URLSearchParams(pairs)],
  ["FormData", (pairs: Pairs) => pairs.reduce((form, pair) => (form.append(...pair), form), new FormData())],
  ["CookieMap", (pairs: Pairs) => new Bun.CookieMap(pairs)],
])("%s", (_, create: (pairs: Pairs) => any) => {
  const wide = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");

  it("only matches a name with the same code units", () => {
    for (const length of [1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 32, 33, 128, 129, 200]) {
      const name = letters(length);
      for (const list of [create([[name, ""]]), create([[wide(name), ""]])]) {
        expect([list.has(letters(length)), list.has(wide(name))]).toEqual([true, true]);
        // One byte of each is that of "a".
        for (const unit of ["b", "\u0161", "\u6100"]) {
          const others = Array.from({ length }, (_, at) => name.slice(0, at) + unit + name.slice(at + 1));
          expect(others.filter(other => list.has(other) || list.has(wide(other)))).toEqual([]);
        }
      }
    }
  });

  it("returns what it holds, whatever the length and the width", () => {
    const texts = ["", "a", "\xff", "\u0100", "\u3042", "ab", "\u3042\u3044", letters(300)];
    const pairs: Pairs = texts.flatMap(text => [
      [text, text],
      [text + "=", wide(text)],
    ]);
    pairs.push([wide("b"), wide("c")]);
    const list = create(pairs);
    const each: Pairs = [];
    list.forEach((value: string, name: string) => each.push([name, value]));
    expect({
      get: pairs.map(([name]) => [list.get(name), list.get(name)]),
      entries: [...list],
      keys: [...list.keys()],
      values: [...list.values()],
      each,
      json: list.toJSON(),
    }).toEqual({
      get: pairs.map(([, value]) => [value, value]),
      entries: pairs,
      keys: pairs.map(([name]) => name),
      values: pairs.map(([, value]) => value),
      each: pairs,
      json: Object.fromEntries(pairs),
    });
  });
});

describe.each([
  ["URLSearchParams", URLSearchParams],
  ["Headers", Headers],
])("%s converts a record in the order of Reflect.ownKeys()", (_, List: any) => {
  it("a symbol comes after the strings", () => {
    const a = {
      toString() {
        throw new RangeError("a");
      },
    };
    expect(() => new List({ [Symbol()]: "1", a })).toThrow(new RangeError("a"));
  });

  it("whether a property is enumerable is asked at its turn", () => {
    const record = { a: { toString: () => (Object.defineProperty(record, "b", { enumerable: true }), "1") } };
    Object.defineProperty(record, "b", { value: "2", configurable: true });
    expect([...new List(record)]).toEqual([
      ["a", "1"],
      ["b", "2"],
    ]);
  });
});

it("a name is printed the same way however it was spelled", () => {
  const expected = (n: number) => `URLSearchParams {\n  "é\\n${n}": "1",\n}`;
  expect(Bun.inspect(new URLSearchParams([["é\n1", "1"]]))).toBe(expected(1));
  expect(Bun.inspect(new URLSearchParams("é\n2=1"))).toBe(expected(2));
  expect(Bun.inspect(new URLSearchParams("%C3%A9%0A3=1"))).toBe(expected(3));
});

it.each([
  ["one name", 400_000, () => "a=1&"],
  ["a name each", 100_000, (_: unknown, i: number) => `a${i}=1&`],
])("comparing many pairs in another order is not quadratic: %s", (_, length, pair) => {
  const many = Array.from({ length: isDebug || isASAN ? 2_000 : length }, pair).join("");
  const [first, last, other] = ["b=1&" + many, many + "b=1", many + "b=2"].map(text => new URLSearchParams(text));
  const start = performance.now();
  expect([Bun.deepEquals(first, last), Bun.deepEquals(first, other)]).toEqual([true, false]);
  expect(performance.now() - start).toBeLessThan(5_000);
});

it.each([
  ["a=1&b=1", "a=2&b=1", false],
  ["a=1&b=1", "b=1&c=1", false],
  ["a=1&b=1", "b=1&a=2", false],
  ["a=1&b=1&a=2", "b=1&a=2&a=1", false],
  ["a=1&b=1&c=1", "b=1&a=1&c=2", false],
  ["x=1&a=1&b=1&x=2", "x=1&x=2&b=1&a=1", true],
  ["", "", true],
])("%p and %p are equal: %p", (a, b, expected) => {
  const [first, second] = [new URLSearchParams(a), new URLSearchParams(b)];
  expect([Bun.deepEquals(first, second), Bun.deepEquals(second, first)]).toEqual([expected, expected]);
});

it("decodes at any distance between escapes", () => {
  const [actual, expected]: unknown[][] = [[], []];
  for (let length = 0; length < 70; length++) {
    const plain = Buffer.alloc(length, "ab+").toString();
    for (const [escape, decoded] of [
      ["%2B", "+"],
      ["%C3%A9", "é"],
      ["%", "%"],
      ["%zz", "%zz"],
    ]) {
      const parts = ["x" + plain, "y" + plain, "z" + plain];
      const text = "a=" + parts.join(escape);
      actual.push(new URLSearchParams(text).get("a"), new Bun.CookieMap(text).get("a"));
      expected.push(parts.map(it => it.replaceAll("+", " ")).join(decoded), parts.join(decoded));
    }
  }
  expect(actual).toEqual(expected);
});

it("encodes at any distance between escapes", () => {
  const [actual, expected]: unknown[][] = [[], []];
  for (let length = 0; length < 140; length++) {
    for (const escaped of [" ", "&", "é", "€", "😀"]) {
      const plain = Buffer.alloc(length, "ab").toString();
      const value = [plain, plain, ""].join(escaped);
      const pair = "a=" + encodeURIComponent(value);
      actual.push(new URLSearchParams({ a: value }).toString(), new Bun.Cookie("a", value).toString());
      expected.push(pair.replaceAll("%20", "+"), pair + "; Path=/; SameSite=Lax");
    }
  }
  expect(actual).toEqual(expected);
});

describe("parsed names and values", () => {
  const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const as8Bit = (text: string) => Buffer.from(text, "latin1").toString("latin1");
  const as16Bit = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");

  it.each([
    ["", ""],
    ["+", " "],
    ["%26", "&"],
    ["%", "%"],
    ["%C3%A9", "é"],
    ["\0", "\0"],
    ["\xa6", "\xa6"],
  ])("of any length can end in %j", (written, meant) => {
    for (let length = 1; length <= letters.length; length++) {
      const [part, text] = [written, meant].map(end => letters.slice(0, length) + end);
      const params = new URLSearchParams(as8Bit(`${part}&&${part}=${part}=&=${part}`));
      expect([...params].flat()).toEqual([text, "", text, text + "=", "", text]);
    }
  });

  it("match and sort like those that were passed, of either width", () => {
    const names = ["", "\0", "a", "a\0", "ab", "abcd", "abcdefg", "b", "\xff"];
    for (const sorted of [names, [...names, "abcdefgh"].sort()]) {
      const params = new URLSearchParams(as8Bit(sorted.reduce((rest, name) => `${name}=${name}&${rest}`, "")));
      params.sort();
      expect([...params.keys()]).toEqual(sorted);
      expect(params.has("\u0161")).toBe(false);
      for (const passed of [sorted.map(as8Bit), sorted.map(as16Bit)]) {
        expect(params).toEqual(new URLSearchParams(passed.map(name => [name, name])));
        const copy = new URLSearchParams(params);
        for (const name of passed) copy.append(name, "last");
        expect(passed.map(name => copy.getAll(name))).toEqual(sorted.map(name => [name, "last"]));
        for (const name of passed) copy.delete(name, name);
        expect([...copy]).toEqual(sorted.map(name => [name, "last"]));
      }
    }
  });

  it.each(["", "a=%C3%A9&", `a=${letters}&`, "a=%E6%9D%B1&"])("serialize after any number of pairs: %p", middle => {
    for (let count = 0; count < 100; count++) {
      const query = Buffer.alloc(count * 4, "a=+&") + middle + "z=" + Buffer.alloc(60, "%C3%BF");
      expect(new URLSearchParams(query).toString()).toBe(query);
    }
  });

  it("are not taken for a name with the same ends", () => {
    const names = ["filter[a][0][operator]", "filter[a][1][operator]", "filter[a][10][operator]"];
    expect([...new URLSearchParams(names.join("&")).keys()]).toEqual(names);
  });

  it.each([edenGC, fullGC])("can be read again after a collection: %p", collect => {
    const query = Array.from({ length: 30 }, (_, i) => `k${i}=v${i}&long_name_${i}=long_value_${i}`).join("&");
    const params = new URLSearchParams(query);
    for (let round = 0; round < 4; round++) {
      expect(Array.from(params, pair => pair.join("=")).join("&")).toBe(query);
      collect();
      // These take the cells of the dead strings.
      for (let i = 0; i < 1000; i++) letters.toUpperCase();
    }
  });

  it.each([64, 65])("are found after each way to read %i of them", length => {
    const pairs = Array.from({ length }, (_, i): [string, string] => [`k${i}`, `${i}`]);
    for (const read of [
      (params: URLSearchParams) => [...params],
      (params: URLSearchParams) => Object.entries(params.toJSON()),
      (params: URLSearchParams) => Array.from(params.keys(), name => [name, ...params.getAll(name)]),
      (params: URLSearchParams) => Array.from(params.values(), value => [`k${value}`, value]),
    ]) {
      const parsed = new URLSearchParams(pairs.map(pair => pair.join("=")).join("&"));
      for (const params of [new URLSearchParams(parsed), parsed]) {
        expect([read(params), read(params)]).toEqual([pairs, pairs]);
        expect(pairs.filter(pair => !params.has(...pair))).toEqual([]);
      }
    }
  });

  it("that queries have in common are not a new string each time", () => {
    const countStrings = () => (fullGC(), heapStats().objectTypeCounts.string);
    const before = countStrings();
    const kept = Array.from({ length: 1000 }, () => [...new URLSearchParams("sort=name&utm_source=mail")]);
    expect(countStrings() - before).toBeLessThan(kept.length);
  });
});

describe("new URLSearchParams(searchParams)", () => {
  it("makes a copy that is linked to neither the original nor its URL", () => {
    const url = new URL("http://example.com/?old=1");
    const original = url.searchParams;
    url.search = "a=1&a=2";
    const copy = new URLSearchParams(original);
    copy.append("b", "3");
    original.set("a", "4");
    expect([String(copy), url.search]).toEqual(["a=1&a=2&b=3", "?a=4"]);
  });

  it("uses the iterator of a subclass", () => {
    class Custom extends URLSearchParams {
      [Symbol.iterator]() {
        return new URLSearchParams("custom=1").entries();
      }
    }
    expect(String(new URLSearchParams(new Custom("a=1")))).toBe("custom=1");
  });
});

it.each<[string, (url: URL) => unknown, string]>([
  ["append()", url => url.searchParams.append("c", "3"), "b=1&a=2&c=3"],
  ["set() of a new name", url => url.searchParams.set("c", "3"), "b=1&a=2&c=3"],
  ["set() of an old name", url => url.searchParams.set("b", "3"), "b=3&a=2"],
  ["delete()", url => url.searchParams.delete("b"), "a=2"],
  ["sort()", url => url.searchParams.sort(), "a=2&b=1"],
  ["a new search", url => (url.search = "c=3"), "c=3"],
  ["a new href", url => (url.href = "http://example.com/"), ""],
])("a second toString() sees %s", (_, change, expected) => {
  const url = new URL("http://example.com/?b=1&a=2");
  const params = url.searchParams;
  expect(params.toString()).toBe("b=1&a=2");
  change(url);
  expect([params.toString(), params.toString()]).toEqual([expected, expected]);
});

describe("the garbage collector counts the pairs", () => {
  const count = 2_000;
  const query = Buffer.alloc(count * 2, "a&").toString();
  const original = new URLSearchParams(query);
  const size = 256 * 1024;
  const long = Buffer.alloc(size, "a").fill("a=", 0, 2).toString();
  const separators = Buffer.alloc(size, "&").toString();

  it.each(
    Object.entries({
      parsed: () => new URLSearchParams(query),
      copied: () => new URLSearchParams(original),
      appended() {
        const params = new URLSearchParams();
        for (let i = 0; i < count; i++) params.append("a", "");
        return params;
      },
      "replaced by a URL"() {
        const url = new URL("http://example.com/");
        const params = url.searchParams;
        url.search = query;
        return params;
      },
    }),
  )("that are %s", (_, create) => {
    const { allocated, kept } = extraMemoryOf(create);
    // A pair takes at least 16 bytes.
    expect(allocated).toBeGreaterThan(count * 12);
    expect(kept).toBeGreaterThan(count * 12);
  });

  it.each(
    Object.entries({
      "that is read": (params: URLSearchParams) => (params.get("a"), params),
      "that copies share": (params: URLSearchParams) => Array.from({ length: 8 }, () => new URLSearchParams(params)),
    }),
  )("and once, parsed text %s", (_, use) => {
    const { kept } = extraMemoryOf(() => use(new URLSearchParams(long)));
    expect(kept).toBeWithin(size * 0.75, size * 1.75);
  });

  it.each(["delete", "set"] as const)("but not the text that %s() removed", method => {
    const { kept } = extraMemoryOf(() => {
      const params = new URLSearchParams(long);
      params[method]("a", undefined!);
      return params;
    });
    expect(kept).toBeLessThan(size / 4);
  });

  it("but not the separators", () => {
    expect(extraMemoryOf(() => new URLSearchParams(separators)).kept).toBeLessThan(size / 4);
  });

  it("but no long result of toString()", () => {
    const { kept } = extraMemoryOf(() => {
      const params = new URLSearchParams({ long });
      params.toString();
      return params;
    });
    expect(kept).toBeLessThan(size / 4);
  });

  it("but not again when the list grows back", () => {
    const url = new URL("http://example.com/?" + query);
    const params = url.searchParams;
    const { allocated } = extraMemoryOf(() => {
      url.search = "";
      url.search = query;
      url.search = "";
      for (let i = 0; i < count; i++) params.append("a", "");
    });
    expect(allocated).toBeLessThan(count * 12);
  });
});
