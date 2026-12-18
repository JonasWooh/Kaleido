import { expect, test } from 'bun:test'
import { type BuildStamp, buildProblems, missingDownloadLinks, releaseAssets, releasedRuntime } from '../scripts/release-assets.mts'
import { publisher, release } from './support/bundles'

const version = '2.3.4'
const update = ['Kaleido-2.3.4-code.asar.gz', 'Kaleido-2.3.4-update.json']
const packages = ['Kaleido-2.3.4-win-x64.zip', 'Kaleido-2.3.4-win-x64-Setup.exe']

test('every release includes both Windows packages and the in-app update, all for the same version', () => {
  const files = [...update, ...packages]
  expect(releaseAssets(version, name => files.includes(name))).toEqual(files)
  for (const absent of files) {
    const available = new Set(files.filter(name => name !== absent))
    available.add(absent.replace(version, '2.3.3'))
    expect(() => releaseAssets(version, name => available.has(name))).toThrow(absent)
  }
})

test('both download sources must link to this release and its installer and ZIP', () => {
  const sites = ['https://github.com/test/app', 'https://cnb.cool/test/app/-']
  const links = sites.flatMap(site => [`${site}/releases/tag/v2.3.4`,
    ...packages.map(name => `${site}/releases/download/v2.3.4/${name}`)])
  const readme = links.map(link => `[download](${link})`).join('\n')
  expect(missingDownloadLinks(readme, version, sites)).toEqual([])
  for (const url of links) {
    const stale = readme.replace(url, url.replaceAll(version, '2.3.3'))
    expect(missingDownloadLinks(stale, version, sites)).toEqual([url])
  }
})

test('sums takes the four files only as one package build of the commit being tagged, with nothing uncommitted', () => {
  const files = Object.fromEntries([...update, ...packages].map((name, i) => [name, String(i).repeat(64)]))
  const stamp: BuildStamp = { version, commit: 'a'.repeat(40), clean: true, asarSha256: 'e'.repeat(64), files }
  const now = { commit: stamp.commit, clean: true, manifestAsar: stamp.asarSha256, zipAsar: stamp.asarSha256, files }
  expect(buildProblems(version, stamp, now)).toEqual([])
  expect(buildProblems(version, undefined, now)).toEqual([expect.stringContaining('bun run package')])
  // Packaged, then the code changed and `bun run package:code` (or a second build) replaced the update only.
  expect(buildProblems(version, stamp, { ...now, manifestAsar: 'f'.repeat(64) }).join()).toContain('not from the build of the ZIP')
  expect(buildProblems(version, stamp, { ...now, zipAsar: 'f'.repeat(64) }).join()).toContain('app.asar in the ZIP')
  expect(buildProblems(version, { ...stamp, clean: false }, now).join()).toContain('uncommitted')
  expect(buildProblems(version, stamp, { ...now, clean: false }).join()).toContain('not clean')
  expect(buildProblems(version, stamp, { ...now, commit: 'b'.repeat(40) }).join()).toContain('packaged from aaaaaaaa, HEAD is bbbbbbbb')
  expect(buildProblems(version, stamp, { ...now, files: { ...files, [packages[1]]: 'f'.repeat(64) } })).toEqual([`${packages[1]} changed after bun run package`])
  expect(buildProblems(version, { ...stamp, version: '2.3.3' }, now).join()).toContain('is for 2.3.3')
})

test('release check reads "reinstall" only from a verified manifest, never from a failed download or a bad signature', () => {
  const ours = publisher(), stranger = publisher(), runtime = '0123456789abcdef'
  const assets = [...packages, ...update]
  expect(releasedRuntime(assets, () => release(ours.privateKey, version, runtime).text, ours.publicKey)).toBe(runtime)
  expect(releasedRuntime(packages, () => { throw Error('not asked') }, ours.publicKey)).toBeNull()
  expect(() => releasedRuntime(assets, () => release(stranger.privateKey, version, runtime).text, ours.publicKey)).toThrow('does not verify')
  expect(() => releasedRuntime(assets, () => { throw Error('HTTP 401') }, ours.publicKey)).toThrow('HTTP 401')
})