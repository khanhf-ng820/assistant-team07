import { File, Paths } from 'expo-file-system';
import { createStorageError } from '../api/errors';

/** Small JSON documents in the app's private document directory. */
export interface JsonStore {
  /** Resolves null when nothing was saved. Throws STORAGE_READ_FAILED instead of hiding a bad read. */
  read(name: string): Promise<unknown>;
  write(name: string, value: unknown): Promise<void>;
}

const queues = new Map<string, Promise<unknown>>();

/** Runs operations on one document in order so a slow older write never wins over a newer one. */
function serialize<T>(name: string, operation: () => Promise<T>): Promise<T> {
  const result = (queues.get(name) ?? Promise.resolve()).then(operation, operation);
  queues.set(name, result.catch(() => {}));
  return result;
}

function safeName(name: string): string {
  return `carenta-${name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export const deviceJsonStore: JsonStore = {
  read: (name) =>
    serialize(name, async () => {
      try {
        const file = new File(Paths.document, `${safeName(name)}.json`);
        return file.exists ? (JSON.parse(await file.text()) as unknown) : null;
      } catch (error) {
        throw createStorageError('STORAGE_READ_FAILED', error);
      }
    }),
  write: (name, value) =>
    serialize(name, async () => {
      try {
        const file = new File(Paths.document, `${safeName(name)}.json`);
        if (!file.exists) file.create();
        file.write(JSON.stringify(value));
      } catch (error) {
        throw createStorageError('STORAGE_WRITE_FAILED', error);
      }
    }),
};
