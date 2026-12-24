// Output that waits outside the heap, over StaticBacklogs.h. There can be more of it than the heap holds.

/** As in facts.js. */
const HEAP_SIZE = 3;
const CROWDED = 2 ** 28;
/** Whether these bytes should wait in a backlog. They and what they are made from do not count, so one large write is not copied. */
const isCrowded = bytes => $sys.processFact(HEAP_SIZE) > CROWDED + 3 * bytes.length;

const releaser = id => () => $sys.backlogFree(id);

class Backlog {
  #id = 0;
  #token;
  length = 0;
  add(bytes, from) {
    if (!this.#id) this.#token = $prelude.whenUnused(releaser((this.#id = $sys.backlogOpen())), true);
    // Equal bytes then fall into equal pieces, whatever part of a buffer or a text they are, and whatever head is before them.
    $sys.backlogAdd(this.#id, bytes, from, require("./copies").sizeBehind(bytes));
    $prelude.countCopy(bytes.length - from);
    return ((this.length += bytes.length - from), this);
  }
  // As writeSome and tlsWrite. What they take is removed.
  write(fd, isSocket) {
    return this.#removed($sys.backlogWrite(this.#id, fd, isSocket));
  }
  encrypt(tls) {
    return this.#removed($sys.backlogEncrypt(this.#id, tls));
  }
  take(count) {
    const bytes = $sys.backlogTake(this.#id, count);
    return (this.#removed(count), bytes);
  }
  #removed(count) {
    if (count > 0 && !(this.length -= count)) this.clear();
    return count;
  }
  clear() {
    if (this.#id) ($sys.backlogFree(this.#id), (this.#token.release = undefined));
    this.#id = this.length = 0;
  }
}
/** Takes bytes or a backlog. */
const discard = x => void (x instanceof Backlog && x.clear());

module.exports = { Backlog, discard, isCrowded };
