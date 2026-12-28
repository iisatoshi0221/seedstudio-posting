'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

// Exercise the production method itself without importing the network SDK.
const source = fs.readFileSync(path.join(__dirname, '../firebase.js'), 'utf8');
const start = source.indexOf('  async createPostingStaffSuzuki() {');
const end = source.indexOf('\n  },', start);
assert.ok(start >= 0 && end > start, 'registration method must be present');
const method = source.slice(start, end + '\n  },'.length);
const releaseId = 'vup1hjvJJe39WBbEFg6U';
const actorUid = 'release-admin';

function fixture(options = {}) {
  const rows = new Map(Array.from({length: 5}, (_, i) => {
    const id = `S${String(i + 10).padStart(4, '0')}`;
    return [id, {staffId: id, name: `Existing ${i}`, active: true, displayOrder: i,
      createdAt: {seconds: 1, nanoseconds: 0}, createdByUid: 'original-admin',
      updatedAt: {seconds: 2, nanoseconds: 0}, updatedByUid: 'original-admin'}];
  }));
  const original = structuredClone([...rows]);
  const writes = [];
  let queries = 0, transactions = 0;
  const snap = id => ({id, exists: () => rows.has(id), data: () => structuredClone(rows.get(id))});
  const expectedNew = () => ({staffId: releaseId, name: '鈴木 由香', active: true,
    displayOrder: 5, createdAt: {seconds: 3, nanoseconds: 0}, createdByUid: actorUid,
    updatedAt: {seconds: 3, nanoseconds: 0}, updatedByUid: actorUid});
  if (options.collision) rows.set(releaseId, {...expectedNew(), name: 'Different person'});
  const context = {
    config: {projectId: options.project || 'seedstudio-936e9'}, db: {},
    auth: {currentUser: {uid: actorUid}},
    getPostingActor: async () => ({user: {uid: actorUid}, staff: {role: options.role || 'admin', active: true}}),
    collection: (_db, name) => { assert.equal(name, 'postingStaff'); return name; },
    doc: (_db, name, id) => { assert.equal(name, 'postingStaff'); return {id}; },
    serverTimestamp: () => ({seconds: 3, nanoseconds: 0}),
    getDocsFromServer: async () => { queries++; return {docs: [...rows.keys()].map(snap)}; },
    getDocFromServer: async ref => snap(ref.id),
    runTransaction: async (_db, body) => {
      transactions++;
      // A second approved caller may win after inventory but before this read.
      if (options.concurrentWinner) rows.set(releaseId, expectedNew());
      return body({get: async ref => snap(ref.id), set: (ref, data) => {
        assert.equal(rows.has(ref.id), false, 'must never overwrite an existing document');
        writes.push(ref.id);
        rows.set(ref.id, structuredClone(data));
      }});
    }
  };
  const run = vm.runInNewContext(`({${method}}).createPostingStaffSuzuki`, context);
  return {run, rows, writes, original, expectedNew,
    counts: () => ({queries, transactions}),
    assertOriginals: () => { for (const [id, data] of original) assert.deepEqual(rows.get(id), data); }};
}

test('creates exactly one approved random-ID staff document and preserves all existing data', async () => {
  const f = fixture();
  const result = await f.run();
  assert.equal(result.status, 'created');
  assert.equal(result.staffId, releaseId);
  assert.notEqual(result.staffId, 'S0003');
  assert.deepEqual(f.writes, [releaseId]);
  assert.deepEqual(f.rows.get(releaseId), f.expectedNew());
  assert.equal(result.unchangedBeforeCount, 5);
  assert.equal(result.totalAfterCount, 6);
  assert.equal(f.rows.size, 6);
  f.assertOriginals();
});

test('repeating the registration returns existing staff without another write or transaction', async () => {
  const f = fixture();
  await f.run();
  const result = await f.run();
  assert.equal(result.status, 'already-registered');
  assert.equal(result.staffId, releaseId);
  assert.deepEqual(f.writes, [releaseId]);
  assert.equal(f.counts().transactions, 1);
  assert.equal(f.rows.size, 6);
  f.assertOriginals();
});

test('support role is denied before inventory or any write', async () => {
  const f = fixture({role: 'support'});
  await assert.rejects(f.run(), /POSTING_ADMIN_REQUIRED/);
  assert.deepEqual(f.counts(), {queries: 0, transactions: 0});
  assert.deepEqual(f.writes, []);
  f.assertOriginals();
});

test('wrong project is denied without querying or writing staff', async () => {
  const f = fixture({project: 'another-project'});
  await assert.rejects(f.run(), /POSTING_PROJECT_MISMATCH/);
  assert.deepEqual(f.counts(), {queries: 0, transactions: 0});
  assert.deepEqual(f.writes, []);
});

test('an occupied release ID never overwrites another person', async () => {
  const f = fixture({collision: true});
  await assert.rejects(f.run(), /POSTING_STAFF_ID_COLLISION/);
  assert.deepEqual(f.writes, []);
  assert.equal(f.rows.get(releaseId).name, 'Different person');
  f.assertOriginals();
});

test('a concurrent successful caller is read back without creating another document', async () => {
  const f = fixture({concurrentWinner: true});
  const result = await f.run();
  assert.equal(result.status, 'already-registered');
  assert.equal(result.staffId, releaseId);
  assert.equal(result.totalAfterCount, 6);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.rows.get(releaseId), f.expectedNew());
  f.assertOriginals();
});
