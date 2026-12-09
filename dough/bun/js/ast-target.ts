/** Defaults to `Browser`; keep `Default` so resolver can field-default it. */
export const enum Target {
  Browser,
  Bun,
  BunMacro,
  Node,
  /**
   * The separate SSR graph when server-components bundling is configured
   * with `ServerComponents.separate_ssr_graph`. Resolves like [`Target::Bun`].
   */
  ServerComponentsSsr,
}
