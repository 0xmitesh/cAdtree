import test from 'node:test';
import assert from 'node:assert/strict';
import { runSavePool, SAVE_BYTES_AT_ONCE, SAVE_FILES_AT_ONCE } from './save-pool';

interface Item { name: string; key: string; size: number }
const item = (name: string, size = 1, key = name): Item => ({ name, key, size });
const options = (signal?: AbortSignal) => ({ keyOf: (i: Item) => i.key, sizeOf: (i: Item) => i.size, signal });
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Runs the pool with items that finish only when the test says so. */
function manual(items: Item[], signal?: AbortSignal) {
  const open = new Map<string, { done: () => void; fail: (error: Error) => void }>();
  const started: string[] = [];
  const result = runSavePool(items, options(signal), (i) => new Promise<void>((done, fail) => {
    started.push(i.name);
    open.set(i.name, { done, fail });
  }));
  const finish = async (name: string, error?: Error) => {
    const entry = open.get(name)!;
    open.delete(name);
    if (error) entry.fail(error);
    else entry.done();
    await tick();
  };
  const drain = async () => { while (open.size) await finish([...open.keys()][0]); };
  return { open, started, result, finish, drain };
}

test('at most eight files run at once, started in order', async () => {
  const names = Array.from({ length: 20 }, (_, i) => `f${String(i).padStart(2, '0')}`);
  const pool = manual(names.map((n) => item(n)));
  await tick();
  assert.equal(pool.open.size, SAVE_FILES_AT_ONCE);
  await pool.finish('f03');
  assert.deepEqual(pool.started, names.slice(0, SAVE_FILES_AT_ONCE + 1));
  assert.equal(pool.open.size, SAVE_FILES_AT_ONCE);
  await pool.drain();
  await pool.result;
  assert.deepEqual(pool.started, names);
});

test('a file over the size limit runs on its own between many small ones', async () => {
  const pool = manual([item('a'), item('b'), item('big', SAVE_BYTES_AT_ONCE + 1), item('c'), item('d')]);
  await tick();
  assert.deepEqual([...pool.open.keys()], ['a', 'b']);
  await pool.finish('a');
  assert.deepEqual([...pool.open.keys()], ['b'], 'the big file waits for every small one');
  await pool.finish('b');
  assert.deepEqual([...pool.open.keys()], ['big']);
  await pool.finish('big');
  assert.deepEqual([...pool.open.keys()], ['c', 'd']);
  await pool.drain();
  await pool.result;
});

test('files that together pass the size limit do not run together', async () => {
  const half = SAVE_BYTES_AT_ONCE / 2;
  const pool = manual([item('a', half), item('b', half), item('c', half)]);
  await tick();
  assert.deepEqual([...pool.open.keys()], ['a', 'b']);
  await pool.finish('b');
  assert.deepEqual([...pool.open.keys()], ['a', 'c']);
  await pool.drain();
  await pool.result;
});

test('files with the same content run one after another', async () => {
  const pool = manual([item('a', 1, 'same'), item('b'), item('c', 1, 'same')]);
  await tick();
  assert.deepEqual([...pool.open.keys()], ['a', 'b']);
  await pool.finish('a');
  assert.deepEqual([...pool.open.keys()], ['b', 'c']);
  await pool.drain();
  await pool.result;
});

test('after a failure nothing new starts, and the call settles only when the running files have', async () => {
  const pool = manual(Array.from({ length: 12 }, (_, i) => item(`f${i}`)).concat(item('again', 1, 'f1')));
  let settled = false;
  const outcome = pool.result.then(() => undefined, (error: Error) => error).finally(() => { settled = true; });
  await tick();
  await pool.finish('f2', new Error('first'));
  await pool.finish('f3', new Error('second'));
  assert.equal(pool.started.length, SAVE_FILES_AT_ONCE);
  assert.equal(settled, false);
  await pool.drain();
  assert.equal((await outcome)!.message, 'first');
  assert.equal(pool.started.includes('again'), false, 'a second file of a running group must not start either');
});

test('after a cancel nothing new starts, and it is reported as cancelled once the running files end', async () => {
  const abort = new AbortController();
  const pool = manual(Array.from({ length: 12 }, (_, i) => item(`f${i}`)), abort.signal);
  let settled = false;
  const outcome = pool.result.then(() => undefined, (error: Error) => error).finally(() => { settled = true; });
  await tick();
  abort.abort();
  await pool.finish('f0');
  assert.equal(pool.started.length, SAVE_FILES_AT_ONCE);
  assert.equal(settled, false);
  await pool.drain();
  assert.equal((await outcome)!.name, 'AbortError');
});
