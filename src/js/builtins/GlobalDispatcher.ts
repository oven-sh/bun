// For src/jsc/bindings/Undici.cpp
export function getDefault() {
  return require("internal/undici/bun").defaultAgent();
}
