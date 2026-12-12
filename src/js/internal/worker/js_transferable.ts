// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/worker/js_transferable.js
const setTransferMode = $newCppFunction("StructuredCloneBinding.cpp", "jsFunctionMarkTransferMode", 2);

const kClone = Symbol("messaging_clone_symbol");
const kDeserialize = Symbol("messaging_deserialize_symbol");
const kTransfer = Symbol("messaging_transfer_symbol");
const kTransferList = Symbol("messaging_transfer_list_symbol");
// On the result of [kTransfer](): the message closes it unless it has called [kDeserialize]().
const kOwnedDescriptor = Symbol("kOwnedDescriptor");
const kOwnedSocket = Symbol("kOwnedSocket");

const kTransferable = 1 << 0;
const kCloneable = 1 << 1;

/** The mark of a prototype holds for the objects that inherit from it. */
function markTransferMode(object: object, cloneable = false, transferable = false) {
  setTransferMode(object, (cloneable ? kCloneable : 0) | (transferable ? kTransferable : 0));
}

export default {
  markTransferMode,
  kClone,
  kDeserialize,
  kTransfer,
  kTransferList,
  kOwnedDescriptor,
  kOwnedSocket,
} as unknown as {
  markTransferMode: typeof markTransferMode;
  readonly kClone: unique symbol;
  readonly kDeserialize: unique symbol;
  readonly kTransfer: unique symbol;
  readonly kTransferList: unique symbol;
  readonly kOwnedDescriptor: unique symbol;
  readonly kOwnedSocket: unique symbol;
};
