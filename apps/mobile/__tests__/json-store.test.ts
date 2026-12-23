import { ApiError } from '../src/api/errors';
import type { JsonStore } from '../src/storage/jsonStore';

const mockFiles = new Map<string, string>();
let mockStopAt: 'write' | 'replace' | null = null;

/** Behaves like expo-file-system: replacing a file deletes the old one before the rename. */
jest.mock('expo-file-system', () => ({
  Paths: { document: 'doc' },
  File: class {
    path: string;
    constructor(...parts: string[]) {
      this.path = parts.join('/');
    }
    get exists() {
      return mockFiles.has(this.path);
    }
    create() {
      mockFiles.set(this.path, '');
    }
    async text() {
      return mockFiles.get(this.path) ?? '';
    }
    async write(content: string) {
      await Promise.resolve();
      if (mockStopAt === 'write') {
        mockFiles.set(this.path, content.slice(0, 5));
        throw new Error('stopped while writing');
      }
      mockFiles.set(this.path, content);
    }
    async move(target: { path: string }) {
      mockFiles.delete(target.path);
      if (mockStopAt === 'replace') throw new Error('stopped while replacing');
      mockFiles.set(target.path, mockFiles.get(this.path)!);
      mockFiles.delete(this.path);
    }
  },
}));

// jest.setup.js replaces the store with a signed-in one; this suite tests the real one.
const { deviceJsonStore: store } = jest.requireActual<{ deviceJsonStore: JsonStore }>('../src/storage/jsonStore');
const FILE = 'doc/carenta-planner-local.json';

beforeEach(() => {
  mockFiles.clear();
  mockStopAt = null;
});

it('returns what was written and null when nothing was', async () => {
  expect(await store.read('planner-local')).toBeNull();
  await store.write('planner-local', { version: 1 });
  await store.write('planner-local', { version: 1, habits: ['Gửi xe'] });
  expect(await store.read('planner-local')).toEqual({ version: 1, habits: ['Gửi xe'] });
  expect([...mockFiles.keys()]).toEqual([FILE]);
});

it('keeps the previous copy when a write stops half-way', async () => {
  await store.write('planner-local', { copy: 'old' });
  mockStopAt = 'write';
  await expect(store.write('planner-local', { copy: 'new' })).rejects.toMatchObject({ code: 'STORAGE_WRITE_FAILED' });
  expect(await store.read('planner-local')).toEqual({ copy: 'old' });
});

it('recovers the checked new copy when the app stops between deleting the old one and renaming', async () => {
  await store.write('planner-local', { copy: 'old' });
  mockStopAt = 'replace';
  await expect(store.write('planner-local', { copy: 'new' })).rejects.toBeInstanceOf(ApiError);
  expect(mockFiles.has(FILE)).toBe(false);
  expect(await store.read('planner-local')).toEqual({ copy: 'new' });
});

it('treats a first write that never finished as nothing saved', async () => {
  mockStopAt = 'write';
  await expect(store.write('planner-local', { copy: 'new' })).rejects.toBeInstanceOf(ApiError);
  expect(await store.read('planner-local')).toBeNull();
});

it('reports an unreadable document instead of returning an empty one', async () => {
  mockFiles.set(FILE, '{"version":1,"hab');
  await expect(store.read('planner-local')).rejects.toMatchObject({ code: 'STORAGE_READ_FAILED' });
});

it('finishes writes in the order they were asked for', async () => {
  await Promise.all([1, 2, 3].map((copy) => store.write('planner-local', { copy })));
  expect(await store.read('planner-local')).toEqual({ copy: 3 });
});
