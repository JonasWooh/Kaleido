// Following the latest message: layout never pauses or resumes it, and the user can always get back to it.
exports.run = async ({ ui, data, room, send, join, win, url }) => {
  // Earlier records of unknown extent that turn out to be empty (the short-list check comes first).
  room.historyBefore = 200
  let reads = 0
  data.historyRead = () => { reads++; return { events: [], before: 1, hasMore: false } }
  await join()
  await require('../scroll-follow-integration.cjs')({ ui, send, win, url, join, reads: () => reads })
}
