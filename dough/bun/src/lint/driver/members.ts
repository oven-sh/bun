"use on demand";
"use among threads";
import { dropDisk } from "../../common/members.ts";
import type { Listing } from "./fs.ts";
import type { Store } from "../graph/index.ts";

export function dropFsListing(listing: Pinned<Listing>): void {
  listing.directory.drop();
}

export function dropLintGraphStore(store: Pinned<Store>): void {
  store.session.drop();
  const x = store.diskAt[0];
  if (x !== null) dropDisk(x);
}
