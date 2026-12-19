// https://html.spec.whatwg.org/multipage/server-sent-events.html
const kConnecting = 0;
const kOpen = 1;
const kClosed = 2;
const kMaxTimerDelay = 2 ** 31 - 1;

type Handler = ((this: EventSource, event: Event) => unknown) | null;

class EventSource extends EventTarget {
  #url: string;
  #withCredentials: boolean;
  #readyState = kConnecting;
  #lastEventId = "";
  #reconnectionTime = 3000;
  #controller: AbortController | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #handlers: Record<string, Handler> = { __proto__: null, open: null, message: null, error: null } as any;

  constructor(url: string | URL, init: { withCredentials?: boolean; node?: { reconnectionTime?: number } } = {}) {
    super();
    if (arguments.length < 1) throw new TypeError("EventSource constructor: 1 argument required, but 0 found.");
    try {
      this.#url = new URL(`${url}`).href;
    } catch (error) {
      throw new DOMException(`${error}`, "SyntaxError");
    }
    this.#withCredentials = !!init?.withCredentials;
    this.#reconnectionTime = init?.node?.reconnectionTime ?? this.#reconnectionTime;
    this.#connect();
  }

  get url() {
    return this.#url;
  }

  get withCredentials() {
    return this.#withCredentials;
  }

  get readyState() {
    return this.#readyState;
  }

  get onopen() {
    return this.#handlers.open;
  }

  set onopen(handler) {
    this.#setHandler("open", handler);
  }

  get onmessage() {
    return this.#handlers.message;
  }

  set onmessage(handler) {
    this.#setHandler("message", handler);
  }

  get onerror() {
    return this.#handlers.error;
  }

  set onerror(handler) {
    this.#setHandler("error", handler);
  }

  close() {
    this.#readyState = kClosed;
    this.#controller?.abort();
    clearTimeout(this.#timer);
  }

  #setHandler(type: string, handler: unknown) {
    const previous = this.#handlers[type];
    if (previous !== null) this.removeEventListener(type, previous);
    const next = (this.#handlers[type] = typeof handler === "function" ? (handler as Handler) : null);
    if (next !== null) this.addEventListener(type, next);
  }

  async #connect() {
    const { signal } = (this.#controller = new AbortController());
    const headers = new Headers({ "accept": "text/event-stream", "cache-control": "no-cache" });
    if (this.#lastEventId !== "") headers.set("last-event-id", Buffer.from(this.#lastEventId).latin1Slice());

    try {
      // The stream can be silent for any time.
      const response = await fetch(this.#url, { headers, signal, timeout: false } as RequestInit);
      const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
      if (response.status !== 200 || type !== "text/event-stream") {
        if (this.#readyState === kClosed) return;
        this.close();
        this.dispatchEvent(new Event("error"));
        return;
      }
      if (this.#readyState === kClosed) return;
      this.#readyState = kOpen;
      this.dispatchEvent(new Event("open"));
      await this.#read(response.body!, new URL(response.url).origin);
    } catch {}

    if (this.#readyState === kClosed) return;
    this.#readyState = kConnecting;
    this.dispatchEvent(new Event("error"));
    if (this.#readyState !== kConnecting) return;
    this.#timer = setTimeout(() => this.#connect(), Math.min(this.#reconnectionTime, kMaxTimerDelay));
  }

  async #read(body: ReadableStream<Uint8Array>, origin: string) {
    const decoder = new TextDecoder();
    let rest = "";
    let followsCR = false;
    let type = "";
    let data = "";
    let id = this.#lastEventId;

    for await (const chunk of body) {
      let text = decoder.decode(chunk, { stream: true });
      if (text === "") continue;
      if (followsCR && text[0] === "\n") text = text.slice(1);
      followsCR = text.endsWith("\r");
      const lines = text.split(/\r\n|\r|\n/);
      lines[0] = rest + lines[0];
      rest = lines.pop()!;

      for (const line of lines) {
        if (line === "") {
          this.#lastEventId = id;
          if (data !== "") {
            if (this.#readyState === kClosed) return;
            const init = { data: data.slice(0, -1), origin, lastEventId: id };
            this.dispatchEvent(new MessageEvent(type || "message", init));
          }
          type = data = "";
          continue;
        }
        const colon = line.indexOf(":");
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? "" : line.slice(line[colon + 1] === " " ? colon + 2 : colon + 1);
        if (field === "data") data += value + "\n";
        else if (field === "event") type = value;
        else if (field === "id" && !value.includes("\0")) id = value;
        else if (field === "retry" && /^\d+$/.test(value)) this.#reconnectionTime = +value;
      }
    }
  }
}

const constants = {
  CONNECTING: { __proto__: null, value: kConnecting, enumerable: true },
  OPEN: { __proto__: null, value: kOpen, enumerable: true },
  CLOSED: { __proto__: null, value: kClosed, enumerable: true },
};
Object.defineProperties(EventSource, constants);
Object.defineProperties(EventSource.prototype, constants);
for (const name of ["close", "onerror", "onmessage", "onopen", "readyState", "url", "withCredentials"]) {
  Object.defineProperty(EventSource.prototype, name, { __proto__: null, enumerable: true });
}

export default { EventSource };
