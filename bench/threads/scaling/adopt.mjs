// Each thread makes small lists, and the next one adds to them. So nearly every list is first changed by a thread that did not make it.
import { count, measure, parallel, scale } from "./harness.mjs";

const build = () => Array.from({ length: 500 }, (_, i) => [i, i]);
const mailboxes = Array.from({ length: count }, () => ({ lists: build() }));

measure(() =>
  parallel(index => {
    const inbox = mailboxes[index];
    const outbox = mailboxes[(index + 1) % count];
    let sum = 0;
    for (let job = index; job < 4000 * scale; job += count) {
      outbox.lists = build();
      for (const list of inbox.lists) {
        list.push(1);
        sum += list.pop();
      }
    }
    return sum;
  }),
);
