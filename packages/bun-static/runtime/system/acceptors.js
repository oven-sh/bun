// A socket that listens.

const [EAGAIN, ECONNABORTED] = [-11, -103];
const [IPPROTO_TCP, TCP_DEFER_ACCEPT] = [6, 9];
const [MAX_BATCH, MAX_HANDSHAKES] = [512, 16];

/** A subclass has onAccept(fd). */
class Acceptor {
  #watch;
  /** The steps of handshakes since it has last accepted. */
  #handshakes = 0;
  #defers = false;
  constructor(fd, unix) {
    const { Watch, READABLE } = require("./loop");
    [this.fd, this.unix] = [fd, unix];
    this.#watch = new Watch(fd, () => {
      this.#handshakes = 0;
      // What stays in the queue waits for a whole turn, so on a busy loop it would overflow.
      for (let n = 0; n < MAX_BATCH && this.#watch; n++) {
        const accepted = $sys.socketAccept(fd);
        if (accepted === EAGAIN || accepted === ECONNABORTED) return;
        if ($prelude.mayOpenAgain(accepted)) continue;
        // Without a descriptor to spare, it would stay readable.
        if (accepted < 0) return (this.#watch.want(0), setTimeout(() => this.#watch?.want(READABLE), 100));
        const context = $sys.context();
        ($prelude.beforeInput(), this.onAccept(accepted), $prelude.runJobs());
        if (this.#defers) Watch.readAccepted(accepted);
        $sys.setContext(context);
      }
    });
    this.#watch.want(READABLE);
    $sys.noteListener(fd, true, true);
    $optional("./module-graphs")?.own(this, acceptor => acceptor.stop());
  }
  /** As in uWS, a connection then only counts once it has sent something, or after a second. */
  static defer(acceptor) {
    ($sys.socketOption(acceptor.fd, IPPROTO_TCP, TCP_DEFER_ACCEPT, 1), (acceptor.#defers = true));
  }
  /** As in Bun, new clients come before handshakes. One round of those can take so long that the kernel resets whoever has found no room in the queue. */
  noteHandshake() {
    if (++this.#handshakes === MAX_HANDSHAKES) this.#watch?.goNext();
  }
  getsockname(out) {
    const name = $sys.socketName(this.fd, false);
    if (name) [out.family, out.address, out.port] = [name[1], name[0], name[2]];
  }
  #hold(isHeld) {
    if (!this.#watch) return;
    this.#watch.hold(isHeld);
    $sys.noteListener(this.#watch.fd, true, isHeld);
  }
  ref() {
    this.#hold(true);
  }
  unref() {
    this.#hold(false);
  }
  stop() {
    if (!this.#watch) return;
    $optional("./module-graphs")?.disown(this);
    if (this.unix?.charCodeAt(0)) $sys.socketUnlink(this.unix);
    (this.#watch.want(0), $sys.closeDescriptor(this.fd));
    $sys.noteListener(this.#watch.fd, false, false);
    [this.#watch, this.fd] = [undefined, -1];
  }
}

/** For socketListen, as socket_flags of Handlers.rs. */
const flagsOf = options => (options.exclusive ? 1 : options.reusePort ? 20 : 0) | (options.ipv6Only ? 8 : 0);

module.exports = { Acceptor, flagsOf };
