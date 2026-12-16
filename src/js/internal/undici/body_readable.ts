const { _ReadableFromWeb: ReadableFromWeb } = require("internal/webstreams_adapters");

const noop = () => {};

function closeEmptyBody(controller: ReadableStreamDefaultController) {
  controller.close();
}

class BodyReadable extends ReadableFromWeb {
  #response: Response;
  #bodyUsed: boolean;

  constructor(response: Response, options: object = {}) {
    // A response with no body (204, HEAD) still gets a body, as in undici: https://github.com/nodejs/undici/blob/v6.21.3/lib/api/api-request.js#L118-L126
    super({ ...options, responseBody: true }, response.body ?? new ReadableStream({ start: closeEmptyBody }));

    this.#response = response;
    this.#bodyUsed = response.bodyUsed;
  }

  get bodyUsed() {
    // return this.#response.bodyUsed;
    return this.#bodyUsed;
  }

  #consume() {
    if (this.#bodyUsed) throw new TypeError("unusable");
    this.#bodyUsed = true;
  }

  async arrayBuffer() {
    this.#consume();
    return await this.#response.arrayBuffer();
  }

  async blob() {
    this.#consume();
    return await this.#response.blob();
  }

  async formData() {
    this.#consume();
    return await this.#response.formData();
  }

  async json() {
    this.#consume();
    return await this.#response.json();
  }

  async text() {
    this.#consume();
    return await this.#response.text();
  }

  async bytes() {
    this.#consume();
    return await this.#response.bytes();
  }

  // https://github.com/nodejs/undici/blob/v6.21.3/lib/api/readable.js#L158-L199
  async dump(opts?: { limit?: number; signal?: AbortSignal | null }) {
    const { AbortError, InvalidArgumentError } = require("internal/undici/upstream").core_errors();
    const signal = opts?.signal;
    if (signal != null && (typeof signal !== "object" || !("aborted" in signal))) {
      throw new InvalidArgumentError("signal must be an AbortSignal");
    }
    const limit = Number.isFinite(opts?.limit) ? opts!.limit! : 128 * 1024;
    signal?.throwIfAborted();
    this.#bodyUsed = true;
    if (this._readableState.closeEmitted) return null;

    const { promise, resolve, reject } = Promise.withResolvers<null>();
    if (Number(this.#response.headers.get("content-length")) > limit) this.destroy(new AbortError());

    const onAbort = () => this.destroy((signal!.reason ?? new AbortError()) as Error);
    signal?.addEventListener("abort", onAbort);

    let bytesRead = 0;
    this.on("close", () => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) reject(signal.reason ?? new AbortError());
      else resolve(null);
    })
      .on("error", noop)
      .on("data", (chunk: Buffer) => {
        bytesRead += chunk.length;
        if (bytesRead >= limit) this.destroy();
      })
      .resume();
    return await promise;
  }
}

export default { BodyReadable };
