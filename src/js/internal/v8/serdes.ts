const { Serializer, Deserializer, _writeHostObject, _readHostObject, serialize, deserialize } = $cpp(
  "NodeV8Serdes.cpp",
  "Bun::createV8SerdesBinding",
) as {
  Serializer: new () => any;
  Deserializer: new (buffer: ArrayBufferView) => any;
  _writeHostObject(view: unknown): void;
  _readHostObject(): ArrayBufferView;
  serialize(value: unknown): Buffer;
  deserialize(buffer: unknown): unknown;
};

class DefaultSerializer extends Serializer {
  constructor() {
    super();
    this._setTreatArrayBufferViewsAsHostObjects(true);
  }
}

class DefaultDeserializer extends Deserializer {}

const method = (value: Function) => ({ __proto__: null, value, writable: true, configurable: true });
Object.defineProperty(DefaultSerializer.prototype, "_writeHostObject", method(_writeHostObject));
Object.defineProperty(DefaultDeserializer.prototype, "_readHostObject", method(_readHostObject));

export default { DefaultDeserializer, DefaultSerializer, Deserializer, Serializer, deserialize, serialize };
