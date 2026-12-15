import { expect, test } from 'bun:test'
import { missingDownloadLinks, releaseAssets } from '../scripts/release-assets.mts'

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
