function handled<T>(from: Promise<T>, use, mend): Promise<unknown> {
  const p = new Promise<unknown>();
  from.$wake(() => {
    if (from.$hasFailed()) typeof mend === "function" ? p.$settleBy(() => $calledLoosely(mend, [from.$reason()])) : p.$fail(from.$reason());
    else typeof use === "function" ? p.$settleBy(() => $calledLoosely(use, [$vague(from.$again())])) : p.$copy(from);
  });
  return p;
}

function listOf(items: unknown, p: Promise<unknown>): Promise<unknown>[] | null {
  const all: Promise<unknown>[] = [];
  try {
    for (const each of $overMade(items, items == null ? 0 : 3)) all.push($asPromise(each));
    return all;
  } catch (e) {
    for (const each of all) each.$wake(() => {});
    p.$fail(e);
    return null;
  }
}

function outcome(of: Promise<unknown>): unknown {
  const made: $Shared<$Record<unknown>> = new $Record<unknown>();
  made.$set("status", of.$hasFailed() ? "rejected" : "fulfilled");
  if (of.$hasFailed()) made.$set("reason", of.$reason());
  else made.$set("value", of.$result());
  return made;
}

function gathered(items: unknown, isPatient: boolean): Promise<unknown> {
  const p = new Promise<unknown>(), all = listOf(items, p), results: Gc<unknown[]> = [];
  let left = all?.length ?? -1;
  if (left === 0) p.$accept(results);
  for (const each of all ?? []) {
    const at = results.push(undefined) - 1;
    each.$wake(() => {
      if (!isPatient && each.$hasFailed()) return p.$fail(each.$reason());
      results[at] = isPatient ? outcome(each) : each.$result();
      if (--left === 0) p.$accept(results);
    });
  }
  return p;
}

export abstract class Promise$open<T> {
  static resolve(value: unknown): Promise<unknown> {
    return $asPromise(value);
  }

  static all(items: unknown): Promise<unknown> {
    return gathered(items, false);
  }

  static allSettled(items: unknown): Promise<unknown> {
    return gathered(items, true);
  }

  static race(items: unknown): Promise<unknown> {
    const p = new Promise<unknown>();
    for (const each of listOf(items, p) ?? []) each.$wake(() => p.$copy(each));
    return p;
  }

  static any(items: unknown): Promise<unknown> {
    const p = new Promise<unknown>(), all = listOf(items, p), reasons: unknown[] = [];
    let left = all?.length ?? -1;
    if (left === 0) p.$fail($allRejected(reasons));
    for (const each of all ?? []) {
      const at = reasons.push(undefined) - 1;
      each.$wake(() => {
        if (!each.$hasFailed()) return p.$copy(each);
        reasons[at] = each.$reason();
        if (--left === 0) p.$fail($allRejected(reasons));
      });
    }
    return p;
  }

  then$1(use): Promise<unknown> {
    return handled(this, use, undefined);
  }

  then(use, mend): Promise<unknown> {
    return handled(this, use, mend);
  }

  catch(mend?): Promise<unknown> {
    return handled(this, undefined, mend);
  }

  finally(run?): Promise<T> {
    return typeof run === "function" ? this.$finally(() => run()) : this.then();
  }
}

export abstract class Array$open<T> {
  static fromAsync$2(source: unknown, make: unknown): Promise<Gc<unknown[]>> {
    return Array.fromAsync(source, make, undefined);
  }

  static async fromAsync(source: unknown, make?: unknown, self?: unknown): Promise<Gc<unknown[]>> {
    const all: Gc<unknown[]> = [];
    if (!$hasSymbol(source, "@@asyncIterator") && !$hasSymbol(source, "@@iterator")) {
      for (let i = 0, count = $wholeFor(source.length); i < count; i++) {
        const item = await source[i];
        all.push(make === undefined ? item : await $call2(make, self, item, i));
      }
      return all;
    }
    const it = $$asyncIterator(source);
    for (let step = await it.next(); !step.done; step = await it.next()) {
      try {
        all.push(make === undefined ? step.value : await $call2(make, self, step.value, all.length));
      } catch (e) {
        try {
          await $$closed(it);
        } catch {}
        throw e;
      }
    }
    return all;
  }
}
