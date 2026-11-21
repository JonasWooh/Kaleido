/** A room number, or the number in a live.bilibili.com link. Short numbers are resolved to the real room by the server. */
export function parseRoomInput(input: string): number {
  const text = input.trim()
  const match = /live\.bilibili\.com\/(?:h5\/|blanc\/)?(\d+)/.exec(text) ?? /^(\d+)$/.exec(text)
  const id = match ? Number(match[1]) : Number.NaN
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('请输入有效的直播间号或直播间链接')
  return id
}
