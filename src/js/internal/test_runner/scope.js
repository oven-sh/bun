// Node finds the running test through async_hooks ids. Bun carries it in the async context.
const { AsyncLocalStorage, AsyncResource } = require("node:async_hooks");

const storage = new AsyncLocalStorage();
const { enterWith, getStore } = AsyncLocalStorage.prototype;

class ScopedResource extends AsyncResource {
  constructor(type, options) {
    const outer = $getInternalField($asyncContext, 0);
    const store = { scope: undefined };
    enterWith.$call(storage, store);
    try {
      super(type, options);
    } finally {
      $putInternalField($asyncContext, 0, outer);
    }
    store.scope = this;
  }
}

function currentScope() {
  return getStore.$call(storage)?.scope;
}

// The async context does not reach the top level of an imported module.
const importingScopes = [];

async function importInScope(scope, load) {
  importingScopes.push(scope);
  try {
    await load();
  } finally {
    importingScopes.splice(importingScopes.indexOf(scope), 1);
  }
}

function declaringScope() {
  return currentScope() ?? importingScopes.at(-1);
}

export default { ScopedResource, currentScope, declaringScope, importInScope };
