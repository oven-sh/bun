// One site calls hold() of a Lock, of a subclass that overrides it and of an instance that has its own.
// Env: BUN_OPTIONS=--useJSThreads
// Flags: --compile-exec-argv=--useJSThreads
class Doubling extends Lock {
  hold(body) {
    return super.hold(body) * 2;
  }
}
const patched = Object.assign(new Lock(), { hold: () => 7 });
for (const lock of [new Lock(), new Doubling(), patched, new Lock()]) console.log(lock.hold(() => 1));
