// What every libuv handle of Node has: https://github.com/nodejs/node/blob/v26.12.1/src/handle_wrap.cc
let pendingCloses = 0;

function countPendingCloses() {
  return pendingCloses;
}

/** The callback of uv_close(), which is no Immediate of the program's. */
function afterClose(callback: () => void) {
  pendingCloses++;
  setImmediate(() => {
    pendingCloses--;
    callback();
  });
}

function addHandleWrapMethods(handle: any, setRef: (hasRef: boolean) => void, close: () => void) {
  let hasRef = true;
  let isClosing = false;
  handle.ref = () => {
    if (!isClosing) setRef((hasRef = true));
  };
  handle.unref = () => {
    if (!isClosing) setRef((hasRef = false));
  };
  handle.hasRef = () => hasRef;
  handle.close = (callback?: () => void) => {
    if (isClosing) return;
    isClosing = true;
    close();
    afterClose(() => {
      hasRef = false;
      if (typeof callback === "function") callback.$call(handle);
    });
  };
  return handle;
}

function wrapListener(listener: any) {
  const { ref, unref } = listener;
  addHandleWrapMethods(
    listener,
    hasRef => (hasRef ? ref : unref).$call(listener),
    () => listener.stop(false),
  );
}

export default { addHandleWrapMethods, afterClose, countPendingCloses, wrapListener };
