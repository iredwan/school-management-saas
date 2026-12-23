import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(() => {
  cleanup();
});

// jsdom lacks a few browser APIs that Radix primitives rely on.
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const globalWithStubs = globalThis as unknown as {
  ResizeObserver?: unknown;
};
globalWithStubs.ResizeObserver ??= ResizeObserverStub;

const elementProto = Element.prototype as unknown as {
  hasPointerCapture?: () => boolean;
  releasePointerCapture?: () => void;
  setPointerCapture?: () => void;
  scrollIntoView?: () => void;
};
elementProto.hasPointerCapture ??= () => false;
elementProto.releasePointerCapture ??= () => {};
elementProto.setPointerCapture ??= () => {};
elementProto.scrollIntoView ??= () => {};
