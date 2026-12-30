import { expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dayRange, recordingUrl, validRecordingId, validRecordingQuery } from '../src/shared/recordingLibrary'
import { byteRange, fileState, recordedMedia, recordingPath, type IndexedFile } from '../src/main/recorder/media'
import { ShiftPart } from '../src/main/recorder/shift'
import { transportIndex, transportPlaylist } from '../src/main/recorder/transport-index'

test('only recording IDs, bounded search and a local, half-open calendar day reach the library', () => {
  const id = randomUUID()
  expect(validRecordingId(id)).toBeTrue()
  for (const bad of ['../' + id, id + '?path=test', 12, {}, 'recording']) expect(validRecordingId(bad)).toBeFalse()
  for (const day of ['2026-03-08', '2026-11-01', '2028-02-29']) {
    const from = new Date(day + 'T00:00:00')
    expect(dayRange(day)).toEqual({ from: +from, to: new Date(from.getFullYear(), from.getMonth(), from.getDate() + 1).getTime() })
  }
  expect(validRecordingQuery({ text: '春日', day: dayRange('2026-11-01'), before: { id, at: Date.now() } })).toBeTrue()
  for (const query of [null, [], { text: 'x'.repeat(201) }, { text: '', day: { from: 0, to: 0 } }, { text: '', before: { id, at: Infinity } },
    { text: '', day: null }, { text: 12 }]) expect(validRecordingQuery(query)).toBeFalse()
  const folder = join(tmpdir(), '海边_蓝_123')
  expect(recordingPath(join(folder, '20280229-194005-片段-2.ts'))).toEqual({
    name: '海边_蓝', roomId: 123, startedAt: +new Date(2028, 1, 29, 19, 40, 5), format: 'ts', clip: true,
  })
  for (const file of ['20260229-194005.ts', '20261225-244005.flv', '20261225-184005-0.mp4', 'file.flv', '20261225-184005.mp4.exe'])
    expect(recordingPath(join(folder, file))).toBeUndefined()
  expect(recordingPath('海边_123/20261225-184005.mp4')).toBeUndefined()
})

test('single media byte ranges include the last byte and reject empty or reversed spans', () => {
  expect(byteRange(null, 100)).toEqual({ start: 0, end: 99 })
  expect(byteRange('bytes=87-', 100)).toEqual({ start: 87, end: 99 })
  expect(byteRange('bytes=82-125', 100)).toEqual({ start: 82, end: 99 })
  expect(byteRange('bytes=-2', 100)).toEqual({ start: 98, end: 99 })
  expect(byteRange('bytes=-120', 100)).toEqual({ start: 0, end: 99 })
  for (const header of ['bytes=-', 'bytes=-0', 'bytes=2-1', 'bytes=100-', 'bytes=abc', 'bytes=1-4,8-10', 'a=0-'])
    expect(byteRange(header, 100)).toBeUndefined()
})

test('an indexed TS playlist preserves gaps before the first entry only for the original file', () => {
  const file = new ShiftPart('', 0, 0, { written: 1880 })
  file.kind = 'ts'
  file.segment(188, 752, 0, 2100, true)
  file.segment(940, 376, 2100, 1000, false)
  file.segment(1316, 564, 3100, 2000, true)
  const full = transportIndex([file])!, clip = transportIndex([file, file], 1316)!
  expect(full).toEqual({ at: [188, 1316], ms: [0, 3100], duration: 5100 })
  expect(clip).toEqual({ at: [0, 564, 1692], ms: [0, 2000, 5100], duration: 7100 })
  const url = recordingUrl(randomUUID()), playlist = transportPlaylist(full, 1880, url)!
  expect(playlist).toContain(`#EXT-X-TARGETDURATION:4`)
  expect(playlist).toContain(`#EXT-X-BYTERANGE:1128@188\n${url}`)
  expect(playlist).toContain(`#EXT-X-BYTERANGE:564@1316\n${url}\n#EXT-X-ENDLIST`)
  expect(transportPlaylist({ ...full, at: [0, 0] }, 1880, url)).toBeUndefined()
  expect(transportPlaylist({ ...full, duration: NaN }, 1880, url)).toBeUndefined()
  expect(transportPlaylist(full, 500, url)).toBeUndefined()
})

test('the protocol serves a verified local media file by ID, cancels live reads and never takes a path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kaleido-library-'))
  try {
    const folder = join(dir, '观星_112'), id = randomUUID()
    await mkdir(folder)
    const path = join(folder, '20261122-010203.flv'), body = Buffer.alloc(2 ** 20, 2)
    body.write('FLV\x01')
    await writeFile(path, body)
    const file: IndexedFile = { path, roomId: 112, id, bytes: body.length, writing: false }
    const url = recordingUrl(id)
    const get = (init?: RequestInit, data = file, address = url) => recordedMedia(new Request(address, init), async () => data)
    expect(await fileState(file)).toEqual({ bytes: body.length, state: 'ready' })
    const head = await get({ method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.body).toBeNull()
    const tail = await get({ headers: { Range: 'bytes=-9' } })
    expect(tail.status).toBe(206)
    expect(tail.headers.get('content-range')).toBe(`bytes ${body.length - 9}-${body.length - 1}/${body.length}`)
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(new Uint8Array(9).fill(2))
    expect((await get({ headers: { range: 'bytes=-0' } })).status).toBe(416)
    expect((await get({ method: 'POST' })).status).toBe(404)
    for (const address of [url + '?path=' + path, url + '/index', recordingUrl(id, true), recordingUrl(randomUUID())])
      expect((await get({}, file, address)).status).toBe(404)
    for (const changed of [{ writing: true }, { roomId: 5 }, { bytes: 11 }, { id: randomUUID() }])
      expect((await get({}, { ...file, ...changed })).status).toBe(404)
    const abort = new AbortController(), read = (await get({ signal: abort.signal })).body!.getReader()
    expect((await read.read()).value!.byteLength).toBeLessThan(body.length)
    abort.abort()
    await expect(read.read()).rejects.toBeDefined()
    const other = (await get()).body!.getReader()
    await other.cancel()
    expect((await other.read()).done).toBeTrue()
    await writeFile(path, Buffer.alloc(body.length))
    expect((await get()).status).toBe(404)
    await rm(path)
    expect((await fileState(file)).state).toBe('missing')
    if (process.platform !== 'win32') {
      const source = join(dir, 'hidden.flv')
      await writeFile(source, body)
      await symlink(source, path)
      expect((await get()).status).toBe(404)
      expect((await fileState(file)).state).toBe('changed')
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})
