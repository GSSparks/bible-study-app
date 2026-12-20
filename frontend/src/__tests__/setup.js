import '@testing-library/jest-dom';

// jsdom has no layout engine. Reflow tests supply their own observer callback.
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};
