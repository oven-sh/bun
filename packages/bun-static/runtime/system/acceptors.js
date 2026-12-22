// A socket that listens.

const [EAGAIN, ECONNABORTED] = [-11, -103];
const MAX_BATCH = 512;

/** A subclass has onAccept(fd). */
class Acceptor {
  #watch;
  #isHeld = true;
  constructor(fd, unix) {
    const { Watch, READABLE } = require("./loop");
    [this.fd, this.unix] = [fd, unix];
    this.#watch = new Watch(fd, () => {
      const sheddings = $prelude.shedLoad();
      // What stays in the queue waits for a whole turn, so on a busy loop it would overflow.
      for (let n = 0; n < MAX_BATCH && this.#watch && $prelude.shedLoad() === sheddings; n++) {
        const accepted = $sys.socketAccept(fd);
        if (accepted === EAGAIN || accepted === ECONNABORTED) return;
        // Without a descriptor to spare, it would stay readable.
        if (accepted < 0) return (this.#watch.want(0), setTimeout(() => this.#watch?.want(READABLE), 100));
        const context = $sys.context();
        (this.onAccept(accepted), $prelude.runJobs(), $sys.setContext(context));
      }
    });
    this.#watch.want(READABLE);
    $sys.countAcceptors(fd, 1, 1);
  }
  getsockname(out) {
    const name = $sys.socketName(this.fd, false);
    if (name) [out.family, out.address, out.port] = [name[1], name[0], name[2]];
  }
  #hold(isHeld) {
    if (!this.#watch || isHeld === this.#isHeld) return;
    this.#watch.hold(isHeld);
    $sys.countAcceptors(this.#watch.fd, 0, isHeld ? 1 : -1);
    this.#isHeld = isHeld;
  }
  ref() {
    this.#hold(true);
  }
  unref() {
    this.#hold(false);
  }
  stop() {
    if (!this.#watch) return;
    if (this.unix?.charCodeAt(0)) $sys.socketUnlink(this.unix);
    (this.#watch.want(0), $sys.closeDescriptor(this.fd));
    $sys.countAcceptors(this.#watch.fd, -1, this.#isHeld ? -1 : 0);
    [this.#watch, this.fd] = [undefined, -1];
  }
}

/** For socketListen, as socket_flags of Handlers.rs. */
const flagsOf = options => (options.exclusive ? 1 : options.reusePort ? 20 : 0) | (options.ipv6Only ? 8 : 0);

module.exports = { Acceptor, flagsOf };
