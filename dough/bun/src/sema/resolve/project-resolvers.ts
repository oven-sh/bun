"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { serialIn } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import type { OfUsize } from "../../common/manuals.ts";
import "../../model/rustc-hash.ts";
import { hashMapHashMapUsizeU32FxBuildHasherDefault_Default } from "../../model/std/collections/hash/map.ts";
import { Caches, type Options, Resolver, SmallMemo } from "../resolve.ts";
import "../util/memory.ts";
import { GuardedBy } from "../../threading/guarded.ts";

export function newProjectResolvers(): SmallMemo<usize, Pinned<Resolver>, typeof OfUsize> {
  "use inline";
  return new SmallMemo<usize, Pinned<Resolver>, typeof OfUsize>(GuardedBy.default(hashMapHashMapUsizeU32FxBuildHasherDefault_Default));
}

export function projectResolversResolverFor(
  self: SmallMemo<usize, Pinned<Resolver>, typeof OfUsize>,
  program: Pinned<Resolver>,
  options: Pinned<Options>,
): Pinned<Resolver> {
  if (options === program.options) return program;
  const key = serialIn(options.serial);
  const places = self.indexByKey.lock();
  try {
    const finish = places.unsynchronizedValue.lookUp(key);
    if (finish !== undefined) {
      const at = finish;
      return self.values.get(at);
    }
    const sharesCaches = program.options.referencedOutputs.length === 0 && options.referencedOutputs.length === 0;
    const firstRedirect = 1 + program.options.referencedOptions.length;
    const at = self.values.push(
      pinned(
        new Resolver(
          program.session,
          program.host,
          options,
          sharesCaches ? program.caches : Caches.new(false),
          /* ambiguousRoots */ GuardedBy.new<Pinned<Vec<[boolean, Bytes, Bytes]>>, Vec<[boolean, Bytes, Bytes]>>(
            new Vec<[boolean, Bytes, Bytes]>(),
          ).moved(),
          /* links */ GuardedBy.new<Pinned<Vec<[Bytes, Bytes]>>, Vec<[Bytes, Bytes]>>(new Vec<[Bytes, Bytes]>()).moved(),
          /* redirected */ new Vec<Pinned<Resolver> | null>(),
          (firstRedirect + (places.unsynchronizedValue.rows.keys.length >>> 0)) >>> 0,
          /* code */ null,
        ),
      ),
    );
    places.unsynchronizedValue.insert(key, at);
    return self.values.get(at);
  } finally {
    places.drop();
  }
}

export function projectResolversAddLinksTo(self: SmallMemo<usize, Pinned<Resolver>, typeof OfUsize>, program: Pinned<Resolver>): void {
  using links = program.links.lock();
  const end = self.values.getLen();
  for (let at = 0; at < end; at++) {
    using made = self.values.get(at).links.lock();
    const all = made.unsynchronizedValue.all();
    links.unsynchronizedValue.add(all);
  }
}
