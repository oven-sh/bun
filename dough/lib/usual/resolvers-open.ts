export abstract class Promise$resolvers<T> {
  static withResolvers(): unknown {
    const promise = new Promise<unknown>(), made: $Shared<$Record<unknown>> = new $Record<unknown>();
    promise.$begin((resolve, reject) => void (made.$set("resolve", resolve), made.$set("reject", reject)));
    made.$set("promise", promise);
    return made;
  }
}
