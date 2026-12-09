import { createRequire } from 'node:module';

export function getNodeRequire(): NodeRequire {
  if (typeof require === 'function') {
    return require;
  }
  return createRequire(import.meta.url);
}
