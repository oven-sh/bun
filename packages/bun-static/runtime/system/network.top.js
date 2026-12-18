/** Reading one of these gets the engine's. Where there is a compiled class too, its objects pass for the engine's. */
function $membersOfEngine(exports, module, members) {
  for (const [key, Ours] of Object.entries(members)) {
    const set = value => Object.defineProperty(exports, key, { value, writable: true });
    const get = () => {
      const [Real, test] = [$inEngine(`${module}.${key}`), Function.prototype[Symbol.hasInstance]];
      function value(o) {
        return test.call(this, o) || (this === Real && o instanceof Ours);
      }
      if (Ours) Object.defineProperty(Real, Symbol.hasInstance, { value, configurable: true });
      return (set(Real), Real);
    };
    Object.defineProperty(exports, key, { get, set });
  }
}
/** What a constructor returns for arguments that only the engine's takes. The members of subclasses are copied. */
function $madeByEngine(key, args, target, Ours) {
  const made = new ($inEngine(key))(...args);
  for (let o = target?.prototype; o && o !== Ours.prototype; o = Object.getPrototypeOf(o))
    for (const name of Reflect.ownKeys(o))
      if (!Object.hasOwn(made, name)) Object.defineProperty(made, name, Object.getOwnPropertyDescriptor(o, name));
  return made;
}
/** node:diagnostics_channel is the engine's, so nothing has subscribed before that runs. */
function $channelOfEngine(name) {
  let channel;
  return {
    get channel() {
      if ($prelude.engineLeads()) return (channel ??= $inEngine("node:diagnostics_channel").channel(name));
    },
    get hasSubscribers() {
      return !!this.channel?.hasSubscribers;
    },
    publish(message) {
      this.channel?.publish(message);
    },
  };
}
