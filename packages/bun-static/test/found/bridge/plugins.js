// The messages that a plugin of the bundler returns are arrays of static code.
for (const hook of ["onStart", "onResolve", "onLoad", "onEnd"])
  for (const kind of ["errors", "warnings"]) {
    const answer = () => ({ contents: "", loader: "js", [kind]: [{ text: hook, notes: [{ text: "note" }] }, kind] });
    const setup = build =>
      void (/Start|End/.test(hook) ? build[hook](answer) : build[hook]({ filter: /entry/ }, answer));
    const { success, logs } = await Bun.build({
      entrypoints: ["/entry.js"],
      files: { "/entry.js": "" },
      plugins: [{ name: "complains", setup }],
      throw: false,
    });
    console.log(hook, kind, success, logs.map(log => log.message).join());
  }
