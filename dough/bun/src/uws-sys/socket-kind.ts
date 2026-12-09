"use on demand";

export const enum SocketKind {
  /**
   * Reserved. `loop.c` callocs sockets, so 0 must be a value that crashes
   * loudly if dispatch ever sees it instead of silently routing somewhere.
   */
  Invalid,
  /**
   * Dispatch reads `group->vtable->on_*`. For sockets whose handler set is
   * only known at runtime (uWS C++ via per-App vtable, tests).
   */
  Dynamic,
  BunSocketTcp,
  BunSocketTls,
  /** Server-accepted socket, until its open event re-stamps it to `BunSocket{Tcp,Tls}`. */
  BunListenerTcp,
  BunListenerTls,
  HttpClient,
  HttpClientTls,
  WsClientUpgrade,
  WsClientUpgradeTls,
  WsClient,
  WsClientTls,
  Postgres,
  PostgresTls,
  Mysql,
  MysqlTls,
  Valkey,
  ValkeyTls,
  SpawnIpc,
  UwsHttp,
  UwsHttpTls,
  UwsWs,
  UwsWsTls,
}
