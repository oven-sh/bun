import { setSyntheticAllocationLimitForTesting } from "bun:internal-for-testing";
import { describe, expect, it, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import util from "node:util";
import { cannotReachRealLimit, MiB, outcome, outOfMemory, repeated, withStringLimit } from "../url/string-limit";

describe("URLSearchParams", () => {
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
  // The limit below is also the most characters that the URL parser writes. It writes nothing for an escape, so the
  // URL of this query is not too long.
  const long = Buffer.alloc(600_000, "%41").toString();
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

// toString() percent-encodes, so its result can be longer than a string can be (2 ** 31 - 1 characters) when every name and
// value fits. That used to abort the process. It throws the RangeError that JSC throws for a string that is too long.
describe("pairs that are too long for a string when serialized", () => {
  // A little over 1 Mi characters when serialized.
  const tooLong = repeated(176_000);

  it("toString() throws a RangeError", () => {
    withStringLimit(MiB, () => {
      const params = new URLSearchParams();
      params.set("a", tooLong);
      // U+4E2D is nine characters ("%E4%B8%AD") when serialized: 30 values of 4000 are 1.08 M.
      const twoByteValue = Buffer.alloc(2 * 4_000, "\u4e2d", "utf16le").toString("utf16le");
      const manyPairs = new URLSearchParams(Array.from({ length: 30 }, (_, i) => ["k" + i, twoByteValue]));
      expect({
        toString: outcome(() => params.toString()),
        string: outcome(() => String(params)),
        template: outcome(() => `${params}`),
        concatenation: outcome(() => params + ""),
        twoByteStrings: outcome(() => manyPairs.toString()),
        size: params.size,
        value: params.get("a") === tooLong,
      }).toEqual({
        toString: outOfMemory,
        string: outOfMemory,
        template: outOfMemory,
        concatenation: outOfMemory,
        twoByteStrings: outOfMemory,
        size: 1,
        value: true,
      });
    });
  });

  it("toString() returns a string of exactly the limit", () => {
    withStringLimit(MiB, () => {
      const params = new URLSearchParams();
      params.set("a", repeated(MiB - 2, "x"));
      const atTheLimit = outcome(() => params.toString());
      params.set("a", repeated(MiB - 1, "x"));
      const oneMore = outcome(() => params.toString());
      // Under this limit the decoder takes at most 512 Ki bytes, so the value that goes back through it is shorter.
      params.set("a", repeated(80_000));
      const encoded = params.toString();
      expect({
        atTheLimit,
        oneMore,
        encodedLength: encoded.length,
        encodedStart: encoded.slice(0, 14),
        roundTrip: new URLSearchParams(encoded).get("a") === repeated(80_000),
      }).toEqual({
        atTheLimit: MiB,
        oneMore: outOfMemory,
        encodedLength: 2 + 480_000,
        encodedStart: "a=%C3%A9%C3%A9",
        roundTrip: true,
      });
    });
  });

  it("a Response or Request body made from the pairs throws a RangeError", () => {
    withStringLimit(MiB, () => {
      const params = new URLSearchParams();
      params.set("a", tooLong);
      expect({
        response: outcome(() => void new Response(params)),
        request: outcome(() => void new Request("http://example.com/", { method: "POST", body: params })),
      }).toEqual({ response: outOfMemory, request: outOfMemory });
    });
  });

  it("fetch() with the pairs as its body rejects with a RangeError and sends nothing", async () => {
    let requests = 0;
    await using server = Bun.serve({
      port: 0,
      async fetch(request) {
        requests++;
        return new Response(await request.text());
      },
    });
    const params = new URLSearchParams();
    params.set("a", tooLong);
    let thrown: unknown;
    let rejected: unknown;
    const previous = setSyntheticAllocationLimitForTesting(MiB);
    try {
      let response: Promise<Response> | undefined;
      try {
        response = fetch(server.url, { method: "POST", body: params });
      } catch (e) {
        thrown = e;
      }
      rejected = await response?.then(
        () => "resolved",
        e => ({ name: e.name, message: e.message }),
      );
    } finally {
      setSyntheticAllocationLimitForTesting(previous);
    }
    const requestsForTooLong = requests;
    // The server is there: pairs that fit arrive.
    params.set("a", "b c");
    const echoed = await (await fetch(server.url, { method: "POST", body: params })).text();
    expect({ thrown, rejected, requestsForTooLong, echoed, requests }).toEqual({
      thrown: undefined,
      rejected: outOfMemory,
      requestsForTooLong: 0,
      echoed: "a=b+c",
      requests: 1,
    });
  });

  // util.inspect() prints "name => value" for each pair. A string is cut to 10,000 characters unless maxStringLength says
  // otherwise, so only then can a line, or all the lines together, be too long.
  it("util.inspect() throws a RangeError", () => {
    withStringLimit(MiB, () => {
      const inspect = (params: URLSearchParams) => util.inspect(params, { maxStringLength: Infinity });
      const withValues = (...values: string[]) => new URLSearchParams(values.map((value, i) => ["k" + i, value]));
      const half = repeated(600_000, "x");
      const third = repeated(400_000, "x");
      class LongName extends URLSearchParams {}
      Object.defineProperty(LongName, "name", { value: repeated(MiB, "N") });
      expect({
        line: outcome(() => inspect(new URLSearchParams([[half, half]]))),
        lines: outcome(() => inspect(withValues(third, third, third))),
        name: outcome(() => inspect(new LongName())),
        fits: outcome(() => inspect(withValues(third, third))),
        cut: outcome(() => util.inspect(new URLSearchParams([[half, half]]))),
      }).toEqual({
        line: outOfMemory,
        lines: outOfMemory,
        name: outOfMemory,
        fits: "URLSearchParams {\n  'k0' => '',\n  'k1' => '' }".length + 2 * third.length,
        cut: expect.any(Number),
      });
    });
  });

  it("serializes each byte of the UTF-8 form as the URL Standard says", async () => {
    // https://url.spec.whatwg.org/#concept-urlencoded-byte-serializer
    const reference = (string: string) =>
      Array.from(Buffer.from(string, "utf8"), byte => {
        if (byte === 0x20) return "+";
        const character = String.fromCharCode(byte);
        return /[A-Za-z0-9*._-]/.test(character) ? character : "%" + byte.toString(16).toUpperCase().padStart(2, "0");
      }).join("");
    const ascii = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i)).join("");
    const latin1 = Array.from({ length: 256 }, (_, i) => String.fromCharCode(i)).join("");
    // Two and three UTF-8 bytes, a surrogate pair, and ASCII that is held in a two-byte string.
    const twoByte = "\u07ff\u0800\u4e2d\uffff\u{10000}\u{1f600}\u{10ffff} a*b-c.d_e~f";
    const strings = ["", "a", " ", "+", "a b&c=d", ascii, latin1, twoByte, ascii + twoByte];
    const params = new URLSearchParams();
    for (const name of strings) for (const value of strings) params.append(name, value);
    expect(params.toString()).toBe(
      strings.flatMap(name => strings.map(value => reference(name) + "=" + reference(value))).join("&"),
    );
    // A lone surrogate is U+FFFD before it is a name or a value.
    expect(new URLSearchParams([["\ud800", "\udc00x"]]).toString()).toBe("%EF%BF%BD=%EF%BF%BDx");
    expect(new URLSearchParams().toString()).toBe("");
    expect(new URLSearchParams([["", ""]]).toString()).toBe("=");
  });

  // The longest result that fits is 2 ** 31 - 1 characters. WTF's serializer aborted from 1,992,174,388 characters,
  // where its buffer could not grow, so a length check in front of it could not be exact.
  test.skipIf(cannotReachRealLimit)("at the real limit", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const outcome = fn => { try { return fn()?.length; } catch (e) { return e.name + ": " + e.message; } };
          const e9 = Buffer.alloc(2 ** 29, 0xe9).toString("latin1");
          const params = new URLSearchParams();
          params.set("a", e9);
          const encoded = outcome(() => params.toString());
          const response = outcome(() => void new Response(params));
          // "aaaaaa=" and six characters for each U+00E9 are 2 ** 31 - 1 characters.
          const value = e9.slice(0, 357_913_940);
          const longest = new URLSearchParams();
          longest.set("aaaaaa", value);
          const serialized = longest.toString();
          const atTheLimit = [serialized.length, serialized.slice(0, 13), serialized.slice(-6)];
          const oneMore = new URLSearchParams();
          oneMore.set("aaaaaaa", value);
          console.log(JSON.stringify({ encoded, response, atTheLimit, oneMore: outcome(() => oneMore.toString()) }));
          `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout:
        JSON.stringify({
          encoded: "RangeError: Out of memory",
          response: "RangeError: Out of memory",
          atTheLimit: [2 ** 31 - 1, "aaaaaa=%C3%A9", "%C3%A9"],
          oneMore: "RangeError: Out of memory",
        }) + "\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  // The 1 MiB limit reaches only the check of the length in util.inspect(). This reaches the strings that it builds.
  test.skipIf(cannotReachRealLimit)("util.inspect() at the real limit", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const util = require("node:util");
          const outcome = fn => { try { return fn()?.length; } catch (e) { return e.name + ": " + e.message; } };
          class LongName extends URLSearchParams {}
          Object.defineProperty(LongName, "name", { value: Buffer.alloc(2 ** 31 - 3, "N").toString("latin1") });
          const withoutPairs = outcome(() => util.inspect(new LongName()));
          const withPair = outcome(() => util.inspect(new LongName("a=b")));
          console.log(JSON.stringify({ withoutPairs, withPair }));
          `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
      stdout:
        JSON.stringify({ withoutPairs: "RangeError: Out of memory", withPair: "RangeError: Out of memory" }) + "\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});
