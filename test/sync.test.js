const test = require("node:test"),
  assert = require("node:assert/strict"),
  sync = require("../renderer/sync");
test("51 items, cursor, deletion and concurrent edit", async () => {
  let rows = Array.from({ length: 51 }, (_, uid) => ({
    uid: String(uid),
    dirty: true,
    at: 10,
  }));
  const cloud = rows.map(({ uid, at }) => ({ uid, at }));
  cloud[2].deleted = true;
  cloud[2].at = 14;
  const batches = [];
  await sync(
    () => rows,
    (r) => (rows = r),
    async (b) => {
      if (b.sync_only) {
        batches.push(b.bookmarks.length);
        return { bookmarks: [] };
      }
      if (!b.cursor) return { bookmarks: cloud.slice(0, 25), next_cursor: "b" };
      rows[0].at = 12;
      return { bookmarks: cloud.slice(25) };
    },
  );
  assert.deepEqual(batches, [50, 1]);
  assert.equal(rows.length, 51);
  assert.equal(rows[0].deleted, true);
  assert.equal(rows[1].dirty, true);
  assert.equal(rows[2].dirty, undefined);
});
test("cursor loop must not overwrite data", async () => {
  await assert.rejects(
    sync(
      () => [],
      () => assert.fail(),
      async () => ({ bookmarks: [{ uid: "a" }], next_cursor: "b" }),
    ),
    /分页/,
  );
});
test("network failure retains local edits", async () => {
  await assert.rejects(
    sync(
      () => [{ dirty: true }],
      () => assert.fail(),
      async () => {
        throw Error("offline");
      },
    ),
    /offline/,
  );
});
