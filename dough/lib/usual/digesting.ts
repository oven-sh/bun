import { Buffer } from "./bytes.ts";

/** In a program that takes them for streams they are streams: see node-crypto-flowing.ts */
export abstract class $Digesting {
  private $hasMore(): void {}
  abstract $pass(bytes: Buffer): Buffer | undefined;
  abstract $rest(): Buffer | undefined;
}

export abstract class $Gathering {
  private $hasMore(): void {}
  abstract $pass(bytes: Buffer): void;
}
