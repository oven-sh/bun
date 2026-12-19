import { expect } from "bun:test";
import { isDockerEnabled } from "harness";
import { buildImage } from "../../../../docker/build-image";

if (isDockerEnabled()) {
  expect(await buildImage("alpine")).toEqual({ exitCode: 0, signalCode: null });
}
