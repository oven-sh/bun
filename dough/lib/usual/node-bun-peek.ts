export abstract class peek {
  static $call<T>(x: T): unknown {
    return $asMade(x, (it): unknown => (!$isPromise(it) || !it.$isSettled() ? it : it.$hasFailed() ? it.$reason() : it.$result()));
  }

  static status<T>(x: T): string {
    return $asMade(x, (it): string => (!$isPromise(it) ? "fulfilled" : !it.$isSettled() ? "pending" : it.$hasFailed() ? "rejected" : "fulfilled"));
  }
}
