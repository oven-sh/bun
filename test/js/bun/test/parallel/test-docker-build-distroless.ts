import { expect } from "bun:test";
import { isDockerEnabled } from "harness";
import { buildImage } from "../../../../docker/build-image";

if (isDockerEnabled()) {
  expect(await buildImage("distroless")).toEqual({ exitCode: 0, signalCode: null });
}
