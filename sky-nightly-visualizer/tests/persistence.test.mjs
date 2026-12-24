import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlaylistController } from '../src/ui/playlistController.js';
import { saveSongToLibrary, saveSongsBatchToLibrary } from '../src/state/persistence.js';

const entry = { id: 'old', rawJson: { name: 'new' } };
for (const failure of ['QuotaExceededError', 'AbortError', 'UnknownError', 'open', 'success']) {
  test('single and batch library commit: ' + failure, async (t) => {
    const error = new DOMException(failure, failure);
    let closed = 0;
    const committed = new Map([['old', { rawJson: { name: 'old' } }]]);
    const db = {
      close() { closed++; },
      transaction() {
        const staged = new Map();
        const tx = {
          objectStore(name) {
            return {
              get(id) {
                const req = { result: committed.get(id) };
                queueMicrotask(() => req.onsuccess());
                return req;
              },
              put(data) { if (data.rawJson) staged.set(data.id, data); }
            };
          }
        };
        setImmediate(() => {
          if (failure === 'success') {
            staged.forEach((v, k) => committed.set(k, v));
            tx.oncomplete();
          } else {
            tx.error = error;
            if (failure !== 'AbortError') tx.onerror?.({ target: tx });
            tx.onabort?.();
          }
        });
        return tx;
      }
    };
    const old = globalThis.indexedDB;
    t.after(() => { if (old) globalThis.indexedDB = old; else delete globalThis.indexedDB; });
    globalThis.indexedDB = { open() {
      const req = { result: db, error };
      queueMicrotask(() => failure === 'open' ? req.onerror() : req.onsuccess());
      return req;
    } };
    for (const save of [() => saveSongToLibrary(entry), () => saveSongsBatchToLibrary([entry])]) {
      if (failure === 'success') assert.ok(await save());
      else await assert.rejects(save, e => e === error);
      assert.equal(committed.get('old').rawJson.name, failure === 'success' ? 'new' : 'old');
    }
    assert.equal(closed, failure === 'open' ? 0 : 2);
    if (failure !== 'success') {
      const view = { mergeMetaIntoState() { assert.fail('Uncommitted metadata reached the UI'); } };
      await assert.rejects(PlaylistController.prototype.addSongsBatch.call(view, [entry]), e => e === error);
    }
  });
}
