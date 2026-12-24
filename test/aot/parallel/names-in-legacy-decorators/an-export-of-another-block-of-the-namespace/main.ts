// With emitDecoratorMetadata a type that another block of the namespace exports is read from the namespace.
(Reflect as any).metadata = (key: string, type: { label?: string }) => () => console.log(key, type.label);

const note = (..._parts: unknown[]): void => {};
namespace Outer {
  export class Event {
    static label = "Outer.Event";
  }
}
namespace Outer {
  export class Holder {
    @note event!: Event;
  }
}
console.log(Outer.Holder.name);
