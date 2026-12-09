import { $AbortError } from "./coded.ts";
import { $Lines, $made } from "./node-readline.ts";
import { $setting } from "./streams.ts";

export class Interface extends $Lines {
  question(query: string, options?): Promise<string> {
    if ($isDynamic(options)) $leaveClosed("What is asked of this question is not known");
    const promise = new Promise<string>(), signal = $setting(options, "signal");
    try {
      if (signal === undefined) this.$ask(query, line => promise.$accept(line));
      else if (signal.aborted) promise.$fail(new $AbortError(signal.reason));
      else this.$askUntil(signal, query, line => promise.$accept(line), e => promise.$fail(e));
    } catch (e) {
      promise.$fail(e);
    }
    return promise;
  }
}

export function createInterface(options): Interface {
  return $made(options, (input, output, prompt, delay) => new Interface(input, output, prompt, delay));
}
