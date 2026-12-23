export type SerialQueue = <T>(operation: () => Promise<T>) => Promise<T>;

/** Runs operations one after another. A failed one rejects for its caller and does not stop the next. */
export function createSerialQueue(): SerialQueue {
  let last: Promise<unknown> = Promise.resolve();
  return (operation) => {
    const result = last.then(operation, operation);
    last = result.catch(() => {});
    return result;
  };
}
