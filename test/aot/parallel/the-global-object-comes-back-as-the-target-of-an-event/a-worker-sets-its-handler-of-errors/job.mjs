onerror = event => {
  postMessage(typeof event.currentTarget.process.finalization);
};
reportError(new Error("failed"));
