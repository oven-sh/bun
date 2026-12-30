// Getters that the program writes under the key of the metadata. A decorated class below runs them, and they change the class that they are on.
const key: unique symbol = Symbol.for("Symbol.metadata") as any;
function tag(target: Function, context: ClassDecoratorContext): void {
  (context.metadata as any).n = 1;
}
const metadataOf = (target: any): any => target[key];
class Counted {
  static count = 5;
  static get [key](): any {
    this.count += 10;
    return { count: this.count };
  }
  b = 1;
  total(): number {
    return this.b * 3;
  }
}
class Recounted extends Counted {
  static override count = 50;
}
@tag
class BelowCounted extends Counted {}
@tag
class BelowRecounted extends Recounted {}
console.log(metadataOf(BelowCounted).count, metadataOf(BelowRecounted).count, Counted.count, Recounted.count);
console.log(new BelowCounted().total(), new BelowRecounted().total(), metadataOf(BelowCounted).n);

class Extended {
  p = 2;
  get twice(): number {
    return this.p * 2;
  }
}
Object.defineProperty(Extended, key, {
  get() {
    this.prototype.added = 4;
    return null;
  },
});
@tag
class BelowExtended extends Extended {}
console.log((new BelowExtended() as any).added, new BelowExtended().twice, (new Extended() as any).added);

class Replaced {
  hit(): number {
    return 1;
  }
  static get [Symbol.for("Symbol.metadata")](): any {
    this.prototype.hit = () => 2;
    return null;
  }
}
@tag
class BelowReplaced extends Replaced {}
console.log(new BelowReplaced().hit(), new Replaced().hit());
export {};
