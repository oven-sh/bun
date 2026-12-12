import type { BunFile, BunPlugin, FileBlob } from "bun";
import * as tsd from "./utilities";
{
  const _plugin: BunPlugin = {
    name: "asdf",
    setup() {},
  };
  _plugin;
}

{
  // tslint:disable-next-line:no-void-expression
  const arg = Bun.plugin({
    name: "arg",
    setup() {},
  });

  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type
  tsd.expectType<void>(arg);
}

{
  // tslint:disable-next-line:no-void-expression
  const arg = Bun.plugin({
    name: "arg",
    async setup() {},
  });

  tsd.expectType<Promise<void>>(arg);
}

{
  const f = Bun.file("asdf");
  tsd.expectType<BunFile>(f);
  tsd.expectType<FileBlob>(f);
}
{
  for (const file of Bun.embeddedFiles) {
    tsd.expectType(file.name).is<string>();
    tsd.expectType(file).extends<Blob>();
  }
  // @ts-expect-error - a Blob that is not an embedded file has no name
  const notEmbedded: (typeof Bun.embeddedFiles)[number] = new Blob([]);
}
{
  Bun.spawn(["anything"], {
    env: process.env,
  });
  Bun.spawn(["anything"], {
    env: { ...process.env },
  });
  Bun.spawn(["anything"], {
    env: { ...process.env, dummy: "" },
  });
}
{
  Bun.TOML.parse("asdf = asdf");
}

DOMException;

tsd
  .expectType(
    Bun.secrets.get({
      service: "hey",
      name: "hey",
    }),
  )
  .is<Promise<string | null>>();

tsd
  .expectType(
    Bun.secrets.set({
      service: "hey",
      name: "hey",
      value: "hey",
      allowUnrestrictedAccess: true,
    }),
  )
  .is<Promise<void>>();

Bun.secrets.set({ service: "hey", name: "hey", value: "hey", persist: "local" });
Bun.secrets.set({ service: "hey", name: "hey", value: "hey", persist: "enterprise" });
Bun.secrets.set({ service: "hey", name: "hey", value: "hey", persist: undefined });
// @ts-expect-error - Bun does not expose CRED_PERSIST_SESSION
Bun.secrets.set({ service: "hey", name: "hey", value: "hey", persist: "session" });

tsd
  .expectType(
    Bun.secrets.delete({
      service: "hey",
      name: "hey",
    }),
  )
  .is<Promise<boolean>>();

tsd
  .expectType(
    Bun.mmap("./data.bin", {
      shared: true,
      sync: false,
      offset: 4096,
      size: 1024,
    }),
  )
  .is<Uint8Array<ArrayBuffer>>();

tsd.expectType(Bun.mmap("./data.bin", { offset: 4096 })).is<Uint8Array<ArrayBuffer>>();
tsd.expectType(Bun.mmap("./data.bin", { size: 1024 })).is<Uint8Array<ArrayBuffer>>();

declare const webview: Bun.WebView;
tsd.expectType(webview.goBack()).is<Promise<void>>();
tsd.expectType(webview.goForward()).is<Promise<void>>();

{
  // Every spelling of src/css_jsc/color_js.bind.ts that is an alias, next to the format it names.
  tsd.expectType(Bun.color("red", "ansi-16")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi_16")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi-16m")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi_16m")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi-24bit")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi-truecolor")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi-256")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi_256")).is<string | null>();
  tsd.expectType(Bun.color("red", "ansi256")).is<string | null>();
  tsd.expectType(Bun.color("red", "[rgba]")).is<[number, number, number, number] | null>();
  tsd.expectType(Bun.color("red", "[r,g,b,a]")).is<[number, number, number, number] | null>();
  tsd.expectType(Bun.color("red", "{rgb}")).is<{ r: number; g: number; b: number } | null>();
  tsd.expectType(Bun.color("red", "{r,g,b}")).is<{ r: number; g: number; b: number } | null>();
  // @ts-expect-error - the runtime throws: outputFormat must be one of ...
  Bun.color("red", "ansi-128");
  // @ts-expect-error - [rgb] has no alias, only [rgba] has one
  Bun.color("red", "[r,g,b]");
  // @ts-expect-error - {rgba} has no alias, only {rgb} has one
  Bun.color("red", "{r,g,b,a}");
}

{
  const cookie = new Bun.Cookie("name", "value");
  new Bun.Cookie("name", "value", { path: "/", httpOnly: true });
  new Bun.Cookie("name=value; Path=/");
  new Bun.Cookie({ name: "name", value: "value" });
  new Bun.Cookie(cookie);
  new Bun.Cookie(cookie.toJSON());

  // A value annotated `Bun.CookieInit` is a valid only argument, although `name` is optional in that type.
  const init: Bun.CookieInit = { name: "name", value: "value" };
  new Bun.Cookie(init);

  const cookies = new Bun.CookieMap();
  cookies.set("name", "value", { path: "/" });
  cookies.set(init);
  cookies.set(cookie);
  cookies.set(cookie.toJSON());

  // @ts-expect-error - throws "Not enough arguments" at runtime
  new Bun.Cookie();
  // @ts-expect-error - throws "Not enough arguments" at runtime
  new Bun.Cookie(undefined);
}
