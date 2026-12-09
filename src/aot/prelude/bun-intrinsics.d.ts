declare module "bun" {
  import * as BunModule from "bun";

  type int32 = number & { readonly "bun.int32"?: true };
  type Exact<T extends object> = T & { readonly "bun.Exact"?: true };
  type Value<T extends object> = Readonly<T> & { readonly "bun.Value"?: true };

  global {
    export import Bun = BunModule;
  }
}

declare module "bun:bundle" {
  interface Registry {}

  function feature(flag: Registry extends { features: infer Features extends string } ? Features : string): boolean;
}
