import { File, Paths } from 'expo-file-system';
import { createStorageError } from '../api/errors';
import { createSerialQueue, type SerialQueue } from './serialQueue';

/** Small JSON documents in the app's private document directory. */
export interface JsonStore {
  /** Resolves null when nothing was saved. Throws STORAGE_READ_FAILED instead of hiding a bad read. */
  read(name: string): Promise<unknown>;
  write(name: string, value: unknown): Promise<void>;
}

const queues = new Map<string, SerialQueue>();

/** Runs operations on one document in order so a slow older write never wins over a newer one. */
function serialize<T>(name: string, operation: () => Promise<T>): Promise<T> {
  const queue = queues.get(name) ?? createSerialQueue();
  queues.set(name, queue);
  return queue(operation);
}

function filesFor(name: string) {
  const base = `carenta-${name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  return {
    committed: new File(Paths.document, `${base}.json`),
    pending: new File(Paths.document, `${base}.pending.json`),
  };
}

async function readJson(file: File): Promise<{ readonly value: unknown } | null> {
  return file.exists ? { value: JSON.parse(await file.text()) as unknown } : null;
}

export const deviceJsonStore: JsonStore = {
  read: (name) =>
    serialize(name, async () => {
      const { committed, pending } = filesFor(name);
      let failure: unknown = null;
      try {
        const saved = await readJson(committed);
        if (saved) return saved.value;
      } catch (error) {
        failure = error;
      }
      // Replacing a file deletes the old copy before the new one takes its name. If the app stopped
      // in between, the pending copy is complete, because it was checked before the replacement.
      const recovered = await readJson(pending).catch(() => null);
      if (recovered) return recovered.value;
      if (failure) throw createStorageError('STORAGE_READ_FAILED', failure);
      return null;
    }),
  write: (name, value) =>
    serialize(name, async () => {
      try {
        const { committed, pending } = filesFor(name);
        const payload = JSON.stringify(value);
        if (!pending.exists) pending.create();
        await pending.write(payload);
        if ((await pending.text()) !== payload) throw new Error('The saved copy does not match.');
        await pending.move(committed, { overwrite: true });
      } catch (error) {
        throw createStorageError('STORAGE_WRITE_FAILED', error);
      }
    }),
};
