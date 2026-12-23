// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/cjs/loader.js getExportsForCircularRequire()
const {
  getOwnPropertyDescriptor: ObjectGetOwnPropertyDescriptor,
  hasOwn: ObjectHasOwn,
  isExtensible: ObjectIsExtensible,
  setPrototypeOf: ObjectSetPrototypeOf,
} = Object;

function emitCircularRequireWarning(prop: PropertyKey) {
  process.emitWarning(`Accessing non-existent property '${String(prop)}' of module exports inside circular dependency`);
}

const CircularRequirePrototypeWarningProxy = new Proxy({}, {
  __proto__: null,
  get(target, prop) {
    if (prop in target || prop === "__esModule") return target[prop];
    emitCircularRequireWarning(prop);
  },
  getOwnPropertyDescriptor(target, prop) {
    if (ObjectHasOwn(target, prop) || prop === "__esModule") return ObjectGetOwnPropertyDescriptor(target, prop);
    emitCircularRequireWarning(prop);
  },
} as ProxyHandler<object>);

function installCircularRequireWarning(exports) {
  if (!exports.__esModule && ObjectIsExtensible(exports))
    ObjectSetPrototypeOf(exports, CircularRequirePrototypeWarningProxy);
}

function hasCircularRequireWarning(exports) {
  return !$isProxyObject(exports) && $getPrototypeOf(exports) === CircularRequirePrototypeWarningProxy;
}

export default { installCircularRequireWarning, hasCircularRequireWarning };
