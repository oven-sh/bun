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
  type Position = Bun.Value<{ line: Bun.int32; column: Bun.int32 }>;
  interface Token extends Bun.Exact<{ at: Position; range?: Bun.Value<[number, number]> }> {
    text: string;
  }
  const token: Token = { text: "a", at: { line: 1, column: 0 } };
  token.range = [0, 1];
  tsd.expectType(token.range[0]).is<number>();
  // @ts-expect-error
  token.at.line = 2;
  // @ts-expect-error
  token.range[0] = 2;
}
