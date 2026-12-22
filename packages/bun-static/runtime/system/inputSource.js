// What Bun.stdin.stream() reads. In Bun that is a FileReader, which starts with the first lock, also by process.stdin.
// Once the loop has polled it, or it is locked again, a read gets the input that is there, even if it does not keep the process alive.
// That is followed here without reading ahead, which would take input away from process.stdin.

const { Source, TERMINAL } = require("./pipes");
const standardInput = require("./standardInput");

/** The least that a read counts for. A terminal takes one for each line. */
const [LEAST_READ, LEAST_LINE] = [2 ** 14, 2 ** 10];

class InputSource {
  #isTerminal = $sys.streamKind(0) === TERMINAL;
  #isUnderWay = false;
  #isPaused = false;
  /** Bun has read ahead since the last lock. */
  #isBehind = false;
  #isDue = false;
  /** The bytes for which such reads may put off the end of the process. Nothing renews them, or a writer could put it off for ever. */
  #budget = 2 ** 18;
  constructor(fd) {
    (this.source = new Source(fd)).observer = this;
    $prelude.hooks.takeInput = () => this.#isPaused || ((this.#isUnderWay = true), this.goOn());
  }
  noteLock() {
    [this.#isUnderWay, this.#isPaused, standardInput.wasLocked] = [standardInput.wasLocked, false, true];
    this.#isBehind = this.#isUnderWay && this.source.isReadable();
    this.source.watch();
  }
  notePause() {
    this.#isPaused = true;
  }
  noteLag() {
    if (!this.#isPaused) this.#isUnderWay = this.#isBehind = true;
  }
  hold(isHeld) {
    this.source.hold(isHeld);
    // What has been typed since the read began is for the shell.
    if (!this.#isTerminal || this.#isBehind) this.goOn();
  }
  goOn() {
    if (this.#budget <= 0 || this.#isDue || !this.source.waitsInBackground) return;
    if (!(this.#isUnderWay || this.source.lastSize) || !this.source.isReadable()) return;
    this.#budget -= Math.max(this.source.lastSize, this.#isTerminal ? LEAST_LINE : LEAST_READ);
    this.#isDue = true;
    $prelude.soon(() => ((this.#isDue = false), this.source.readNow()));
  }
}

module.exports = { InputSource };
