// A shared table of sessions that are replaced at random. Objects that die old.
import { Random, mix, run } from "./common.mjs";

const shards = Array.from({ length: 64 }, () => ({ lock: new Lock(), sessions: new Map() }));
run(5000, job => {
  const random = new Random(job);
  let hash = 0;
  for (let i = 0; i < 1000; i++) {
    const id = random.below(20000);
    const pages = [];
    for (let n = 1 + random.below(6); n > 0; n--) pages.push({ page: random.below(500), time: i });
    const session = { id, user: "user" + id, pages };
    for (const visit of pages) hash = mix(hash, visit.page + session.user.length);
    if (random.below(8)) continue;
    const shard = shards[id % shards.length];
    shard.lock.hold(() => shard.sessions.set(id, session));
  }
  return hash;
});
