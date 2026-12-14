"use strict";
async function syncBookmarks(read, write, request) {
  const pending = read().filter((x) => x.dirty);
  for (let i = 0; i < pending.length; i += 50) {
    await request({ bookmarks: pending.slice(i, i + 50), sync_only: true });
  }
  const remote = new Map(),
    seen = new Set();
  let cursor;
  do {
    const page = await request({ bookmarks: [], cursor });
    if (!Array.isArray(page.bookmarks)) throw Error("书签数据异常");
    for (const x of page.bookmarks) remote.set(x.uid, x);
    cursor = page.next_cursor;
    if (cursor && (seen.has(cursor) || !page.bookmarks.length))
      throw Error("书签分页异常");
    seen.add(cursor);
  } while (cursor);
  for (const x of read()) {
    const server = remote.get(x.uid);
    if (!server || x.at > server.at) remote.set(x.uid, x);
  }
  const rows = [...remote.values()].sort((a, b) => b.at - a.at);
  write(rows);
  return rows.filter((x) => !x.deleted).length;
}
if (typeof module !== "undefined") module.exports = syncBookmarks;
