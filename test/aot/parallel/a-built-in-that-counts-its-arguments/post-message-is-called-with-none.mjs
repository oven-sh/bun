// The receiver is proven a port, so the call goes past the host function unless the row says otherwise.
const { port1 } = new MessageChannel();
try {
  MessagePort.prototype.postMessage.call(port1);
  console.log("posted");
} catch (error) {
  console.log(error.name, error.message);
}
port1.close();
