// Browser shim for Node's `util` module (used by vscode-emmet-helper, etc.)
export const TextDecoder = globalThis.TextDecoder;
export const TextEncoder = globalThis.TextEncoder;

export function deprecate<T extends (...args: unknown[]) => unknown>(fn: T): T {
  return fn;
}

export function inherits(ctor: { prototype: unknown; super_?: unknown }, superCtor: { prototype: unknown }): void {
  if (!ctor || !superCtor) return;
  ctor.super_ = superCtor;
  Object.setPrototypeOf(ctor.prototype as object, superCtor.prototype as object);
}

export function promisify<T extends (...args: unknown[]) => unknown>(fn: T) {
  return (...args: unknown[]) =>
    new Promise((resolve, reject) => {
      fn(...args, (err: unknown, result: unknown) => {
        if (err) reject(err);
        else resolve(result);
      });
    });
}

export function inspect(value: unknown): string {
  try {
    return typeof value === 'string' ? value : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export default {
  TextDecoder,
  TextEncoder,
  deprecate,
  inherits,
  promisify,
  inspect,
};
