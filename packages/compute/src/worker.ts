// The compute worker. It receives the compiled module once and then one call at a time: raw
// argument bytes in, raw reply bytes out. Validation and decoding stay on the calling thread.
interface Entry {
  memory: WebAssembly.Memory;
  jb_alloc(length: number): number;
  jb_free(pointer: number, length: number): void;
  [exportId: string]: unknown;
}
type Message =
  | { module: WebAssembly.Module }
  | { id: number; exportId: string; input: Uint8Array; align: number };

const scope = globalThis as unknown as {
  onmessage: ((event: { data: Message }) => void) | null;
  postMessage(message: unknown, transfer?: ArrayBuffer[]): void;
};
let entry: Promise<Entry> | undefined;

scope.onmessage = async ({ data }) => {
  if ('module' in data) {
    // Synchronous instantiation is allowed off the main thread, whatever the module's size.
    entry = Promise.resolve(new WebAssembly.Instance(data.module, {}).exports as unknown as Entry);
    return;
  }
  const { id, exportId, input, align } = data;
  try {
    const exports = await (entry as Promise<Entry>);
    const target = exports[exportId];
    if (typeof target !== 'function') {
      scope.postMessage({ id, missing: true });
      return;
    }
    // Seven spare bytes, so the numbers in the message can start on an 8-byte boundary and
    // a `&[T]` parameter reads them in place.
    const size = input.length + 7;
    const pointer = exports.jb_alloc(size);
    if (!pointer) {
      scope.postMessage({ id, tooLarge: true });
      return;
    }
    const start = pointer + ((8 - ((pointer + align) & 7)) & 7);
    new Uint8Array(exports.memory.buffer, start, input.length).set(input);
    const packed = BigInt.asUintN(
      64,
      (target as (p: number, n: number) => bigint)(start, input.length),
    );
    // The argument buffer stays the host's: the module only reads it.
    exports.jb_free(pointer, size);
    const at = Number(packed >> 32n);
    const length = Number(packed & 0xffffffffn);
    const reply = new Uint8Array(exports.memory.buffer, at, length).slice();
    exports.jb_free(at, length);
    scope.postMessage({ id, reply }, [reply.buffer]);
  } catch (cause) {
    // A trap leaves the instance unusable; the owner replaces this worker.
    scope.postMessage({ id, trap: String(cause) });
  }
};
