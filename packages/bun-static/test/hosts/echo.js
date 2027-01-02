const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];
export const echo = text => decoder.decode(encoder.encode(text));
