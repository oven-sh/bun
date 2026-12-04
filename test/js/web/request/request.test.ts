import { describe, expect, test } from "bun:test";
import net from "node:net";

test("undefined args don't throw", () => {
  const request = new Request("https://example.com/", {
    body: undefined,
    "credentials": undefined,
    "redirect": undefined,
    "method": undefined,
    "mode": undefined,
  });

  expect(request.method).toBe("GET");
});

test("request can receive undefined signal", async () => {
  const request = new Request("http://example.com/", {
    method: "POST",
    headers: {
      "Content-Type": "text/bun;charset=utf-8",
    },
    body: "bun",
    signal: undefined,
  });
  expect(request.method).toBe("POST");
  // @ts-ignore
  const clone = new Request(request);
  expect(clone.method).toBe("POST");
  expect(clone.headers.get("content-type")).toBe("text/bun;charset=utf-8");
  expect(await request.text()).toBe("bun");
  expect(await clone.text()).toBe("bun");
});

test("request can receive null signal", async () => {
  const request = new Request("http://example.com/", {
    method: "POST",
    headers: {
      "Content-Type": "text/bun;charset=utf-8",
    },
    body: "bun",
    signal: null,
  });
  expect(request.method).toBe("POST");
  // @ts-ignore
  const clone = new Request(request);
  expect(clone.method).toBe("POST");
  expect(clone.headers.get("content-type")).toBe("text/bun;charset=utf-8");
  expect(await request.text()).toBe("bun");
  expect(await clone.text()).toBe("bun");
});

test("clone() does not lock original body when body was accessed before clone", async () => {
  const readableStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("Hello, world!"));
      controller.close();
    },
  });

  const request = new Request("http://example.com", { method: "POST", body: readableStream });

  // Access body before clone (this triggers the bug in the unfixed version)
  const bodyBeforeClone = request.body;
  expect(bodyBeforeClone?.locked).toBe(false);

  const cloned = request.clone();

  // Both should be unlocked after clone
  expect(request.body?.locked).toBe(false);
  expect(cloned.body?.locked).toBe(false);

  // Both should be readable
  const [originalText, clonedText] = await Promise.all([request.text(), cloned.text()]);

  expect(originalText).toBe("Hello, world!");
  expect(clonedText).toBe("Hello, world!");
});

describe("RequestInit signal presence", () => {
  // Fetch spec step 27: "If init['signal'] exists, then set signal to it."
  // A present `signal: null` must replace (detach from) the input Request's signal.
  test("new Request(request, { signal: null }) detaches from input's signal", () => {
    const ctl = new AbortController();
    const orig = new Request("http://example.com/", { signal: ctl.signal });
    const bare = new Request(orig, { signal: null });
    expect(bare.signal).not.toBe(ctl.signal);
    ctl.abort(new Error("orig aborted"));
    expect(bare.signal.aborted).toBe(false);
  });

  test("new Request(request, { signal: undefined }) inherits input's signal", () => {
    const ctl = new AbortController();
    const orig = new Request("http://example.com/", { signal: ctl.signal });
    const derived = new Request(orig, { signal: undefined });
    ctl.abort(new Error("orig aborted"));
    expect(derived.signal.aborted).toBe(true);
  });

  test("new Request(request, {}) inherits input's signal", () => {
    const ctl = new AbortController();
    const orig = new Request("http://example.com/", { signal: ctl.signal });
    const derived = new Request(orig, {});
    ctl.abort(new Error("orig aborted"));
    expect(derived.signal.aborted).toBe(true);
  });

  test.each(["", {}, 0, false, true])("signal: %p throws TypeError", signal => {
    expect(() => new Request("http://example.com/", { signal } as any)).toThrow(TypeError);
  });

  test.each([null, undefined])("signal: %p does not throw", signal => {
    expect(() => new Request("http://example.com/", { signal } as any)).not.toThrow();
  });

  async function withServer(fn: (url: string) => Promise<void>) {
    const srv = net.createServer(s => {
      s.on("error", () => {});
      s.on("data", () => s.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"));
    });
    try {
      await new Promise<void>(r => srv.listen(0, "127.0.0.1", () => r()));
      await fn(`http://127.0.0.1:${(srv.address() as net.AddressInfo).port}/`);
    } finally {
      srv.close();
    }
  }

  test("fetch(new Request(request, { signal: null })) is not aborted by input's controller", async () => {
    await withServer(async url => {
      const ctl = new AbortController();
      const orig = new Request(url, { signal: ctl.signal });
      const bare = new Request(orig, { signal: null });
      ctl.abort(new Error("orig aborted"));
      const res = await fetch(bare);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });
  });

  test("fetch(request, { signal: null }) detaches from request's pre-aborted signal", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      const res = await fetch(pre, { signal: null });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });
  });

  test("fetch(request, { signal: undefined }) inherits request's signal", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      const result = await fetch(pre, { signal: undefined }).then(
        r => ({ ok: true, status: r.status }),
        e => ({ ok: false, message: String(e) }),
      );
      expect(result).toEqual({ ok: false, message: "Error: pre" });
    });
  });

  test("fetch(request, { signal: other }) overrides request's signal", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      const other = new AbortController();
      const res = await fetch(pre, { signal: other.signal });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("ok");
    });
  });

  test("fetch(request, { signal: <invalid> }) rejects with TypeError", async () => {
    await withServer(async url => {
      const pre = new Request(url, { signal: AbortSignal.abort(new Error("pre")) });
      await expect(fetch(pre, { signal: {} as any })).rejects.toThrow(TypeError);
      await expect(fetch(url, { signal: "" as any })).rejects.toThrow(TypeError);
    });
  });
});

describe("credentials", () => {
  const url = "https://example.com/";
  class SubRequest extends Request {}

  test.each(["omit", "same-origin", "include"] as const)("%p is stored and copied", credentials => {
    const request = new Request(url, { credentials });
    const other = credentials === "omit" ? "include" : "omit";
    expect({
      init: request.credentials,
      copy: new Request(request).credentials,
      copyWithEmptyInit: new Request(request, {}).credentials,
      copyWithUndefined: new Request(request, { credentials: undefined }).credentials,
      copyWithOtherMember: new Request(request, { method: "POST" }).credentials,
      copyWithOwnValue: new Request(new Request(url, { credentials: other }), { credentials }).credentials,
      requestAsInit: new Request("https://example.org/", request as RequestInit).credentials,
      clone: request.clone().credentials,
      cloneOfClone: request.clone().clone().credentials,
      subclass: new SubRequest(url, { credentials }).credentials,
      copyOfSubclass: new Request(new SubRequest(url, { credentials })).credentials,
      cloneOfSubclass: new SubRequest(url, { credentials }).clone().credentials,
      objectWithUrl: new Request({ url, credentials } as any).credentials,
      otherMembers: [request.mode, request.cache, request.redirect],
    }).toEqual({
      init: credentials,
      copy: credentials,
      copyWithEmptyInit: credentials,
      copyWithUndefined: credentials,
      copyWithOtherMember: credentials,
      copyWithOwnValue: credentials,
      requestAsInit: credentials,
      clone: credentials,
      cloneOfClone: credentials,
      subclass: credentials,
      copyOfSubclass: credentials,
      cloneOfSubclass: credentials,
      objectWithUrl: credentials,
      otherMembers: ["cors", "default", "follow"],
    });
  });

  test.each([
    ["bogus", `"bogus"`],
    ["", `""`],
    ["Include", `"Include"`],
    ["OMIT", `"OMIT"`],
    [" omit", `" omit"`],
    ['a "quoted"\nvalue', String.raw`"a \"quoted\"\nvalue"`],
    [1, `"1"`],
    [null, `"null"`],
    [{}, `"[object Object]"`],
    [true, `"true"`],
  ])("%p throws a TypeError that names the value", (credentials, given) => {
    const request = new Request(url, { credentials: "omit" });
    const thrownBy = (construct: () => Request) => {
      try {
        construct();
      } catch (error) {
        return [(error as Error).constructor, (error as Error).message];
      }
    };
    const expected = [TypeError, `credentials must be one of 'omit', 'same-origin' or 'include', got ${given}`];
    expect(thrownBy(() => new Request(url, { credentials } as any))).toEqual(expected);
    expect(thrownBy(() => new Request(request, { credentials } as any))).toEqual(expected);
    expect(thrownBy(() => new Request({ url, credentials } as any))).toEqual(expected);
  });

  test("a symbol throws a TypeError", () => {
    expect(() => new Request(url, { credentials: Symbol("omit") } as any)).toThrow(TypeError);
  });

  test("a value that is not a string is converted to one", () => {
    const credentials = { toString: () => "omit" };
    expect(new Request(url, { credentials } as any).credentials).toBe("omit");
    expect(new Request(url, { credentials: ["same-origin"] } as any).credentials).toBe("same-origin");
  });

  test("an error of the conversion is thrown", () => {
    const credentials = {
      toString() {
        throw new RangeError("from toString");
      },
    };
    expect(() => new Request(url, { credentials } as any)).toThrow(new RangeError("from toString"));
  });

  test("init is asked for it one time", () => {
    const asked: string[] = [];
    const init = new Proxy({ credentials: "omit" } as RequestInit, {
      get(target, key, receiver) {
        if (typeof key === "string") asked.push(key);
        return Reflect.get(target, key, receiver);
      },
    });
    expect(new Request(url, init).credentials).toBe("omit");
    expect(asked.filter(key => key === "credentials")).toEqual(["credentials"]);

    asked.length = 0;
    expect(new Request(new Request(url, { credentials: "include" }), init).credentials).toBe("omit");
    expect(asked.filter(key => key === "credentials")).toEqual(["credentials"]);
  });

  test("the default is same-origin", () => {
    const request = new Request(url);
    expect({
      noInit: request.credentials,
      emptyInit: new Request(url, {}).credentials,
      undefinedMember: new Request(url, { credentials: undefined }).credentials,
      otherMember: new Request(url, { method: "POST" }).credentials,
      copy: new Request(request).credentials,
      clone: request.clone().credentials,
      subclass: new SubRequest(url).credentials,
      objectWithUrl: new Request({ url } as any).credentials,
      response: new Request(url, new Response("body") as any).credentials,
    }).toEqual({
      noInit: "same-origin",
      emptyInit: "same-origin",
      undefinedMember: "same-origin",
      otherMember: "same-origin",
      copy: "same-origin",
      clone: "same-origin",
      subclass: "same-origin",
      objectWithUrl: "same-origin",
      response: "same-origin",
    });
  });

  test("the request of a Bun.serve handler has the default, and a copy takes the value of init", async () => {
    await using server = Bun.serve({
      port: 0,
      routes: {
        "/route": request => Response.json(credentialsOf(request)),
      },
      fetch: request => Response.json(credentialsOf(request)),
    });
    function credentialsOf(request: Request) {
      return {
        request: request.credentials,
        copy: new Request(request).credentials,
        clone: request.clone().credentials,
        omit: new Request(request, { credentials: "omit" }).credentials,
        sameOrigin: new Request(request, { credentials: "same-origin" }).credentials,
        include: new Request(request, { credentials: "include" }).credentials,
      };
    }
    const expected = {
      request: "same-origin",
      copy: "same-origin",
      clone: "same-origin",
      omit: "omit",
      sameOrigin: "same-origin",
      include: "include",
    };
    expect(await (await fetch(new URL("/", server.url))).json()).toEqual(expected);
    expect(await (await fetch(new URL("/route", server.url))).json()).toEqual(expected);
  });
});
