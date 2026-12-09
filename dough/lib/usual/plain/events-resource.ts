"use dough";
import { AsyncResource } from "node:async_hooks";
import { EventEmitter } from "./events.ts";

export class EventEmitterAsyncResource extends EventEmitter {
  #resource;

  constructor(options) {
    super(typeof options === "string" ? undefined : options);
    this.#resource = new AsyncResource(typeof options === "string" ? options : (options?.name ?? this.constructor.name));
  }

  get asyncId() {
    return 0;
  }

  get triggerAsyncId() {
    return 0;
  }

  get asyncResource() {
    return this.#resource;
  }

  emit(...args) {
    return this.#resource.runInAsyncScope(() => super.emit(...args));
  }

  emitDestroy() {}
}
