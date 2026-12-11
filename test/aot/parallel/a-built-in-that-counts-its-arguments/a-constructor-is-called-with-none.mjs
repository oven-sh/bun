// Neither takes `undefined` for the name that was left out.
for (const make of [() => new BroadcastChannel().close(), () => new PerformanceMark().name]) {
  try {
    console.log("made", make());
  } catch (error) {
    console.log(error.name, error.message);
  }
}
