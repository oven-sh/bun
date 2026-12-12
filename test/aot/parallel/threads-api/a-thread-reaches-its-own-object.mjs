// Thread.current is another way to an instance of a subclass of Thread.
// Env: BUN_OPTIONS=--useJSThreads
class Tagged extends Thread {
  tag = 1;
  describe(prefix) {
    return prefix + this.tag;
  }
}
const lock = new Lock();
function rename() {
  Thread.current.tag = "renamed";
  return Thread.current.describe("inside ");
}
const thread = lock.hold(() => new Tagged(() => lock.hold(rename)));
console.log(thread.join(), thread.describe(1));
