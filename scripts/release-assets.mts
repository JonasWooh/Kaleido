import { bundleFileName, manifestFileName, readSigned } from '../src/main/code-bundle'

const windowsPackages = (version: string) =>
  [`Kaleido-${version}-win-x64.zip`, `Kaleido-${version}-win-x64-Setup.exe`]

export function missingDownloadLinks(readme: string, version: string, sites: string[]): string[] {
  return sites.flatMap(site => [`${site}/releases/tag/v${version}`,
    ...windowsPackages(version).map(name => `${site}/releases/download/v${version}/${name}`),
  ]).filter(url => !readme.includes(`](${url})`))
}

/** The checksum list, GitHub and CNB must all cover the same four files. */
export function releaseAssets(version: string, present: (name: string) => boolean): string[] {
  const names = [bundleFileName(version), manifestFileName(version), ...windowsPackages(version)]
  const missing = names.filter(name => !present(name))
  if (missing.length) throw Error(`Missing release files: ${missing.join(', ')}. Build all four with bun run package.`)
  return names
}

/** dist/Kaleido-<version>-build.json, written by `bun run package` right after electron-builder (scripts/release-code.mjs). */
export interface BuildStamp {
  version: string
  /** HEAD when it was packaged, and whether the working tree had nothing uncommitted. */
  commit: string; clean: boolean
  /** The app.asar the code bundle was made from, and the SHA-256 of each of the four files. */
  asarSha256: string; files: Record<string, string>
}

export const buildStampName = (version: string): string => `Kaleido-${version}-build.json`

/**
 * What keeps the four files from being one build of the commit to be tagged: then a new install, an in-app update and the
 * tagged source would not be the same code. `zipAsar` is the SHA-256 of resources/app.asar inside the ZIP.
 */
export function buildProblems(version: string, stamp: BuildStamp | undefined, now: {
  commit: string; clean: boolean; manifestAsar: string; zipAsar: string; files: Record<string, string>
}): string[] {
  if (!stamp) return [`no dist/${buildStampName(version)}: package the release with bun run package`]
  const problems: string[] = []
  if (stamp.version !== version) problems.push(`dist/${buildStampName(version)} is for ${stamp.version}`)
  if (!stamp.clean) problems.push('it was packaged with uncommitted changes: commit them and run bun run package again')
  if (stamp.commit !== now.commit) problems.push(`it was packaged from ${stamp.commit.slice(0, 8)}, HEAD is ${now.commit.slice(0, 8)}: run bun run package again`)
  if (!now.clean) problems.push('the working tree is not clean')
  if (stamp.asarSha256 !== now.manifestAsar) problems.push('the in-app update is not from the build of the ZIP and the installer: run bun run package again')
  if (now.zipAsar !== now.manifestAsar) problems.push('resources/app.asar in the ZIP is not the archive the manifest describes')
  for (const [name, hash] of Object.entries(now.files)) if (stamp.files[name] !== hash) problems.push(`${name} changed after bun run package`)
  return problems
}

/**
 * The runtime of a release's in-app update, or null when the release has none. A manifest that does not verify throws:
 * it says nothing about whether installed copies have to reinstall.
 */
export function releasedRuntime(assets: string[], download: (name: string) => string, publicKey: string): string | null {
  const manifest = assets.find(name => name.endsWith('-update.json'))
  if (!manifest) return null
  const signed = readSigned(download(manifest), publicKey)
  if (!signed) throw Error(`${manifest} does not verify with the key in src/main/update-key.ts`)
  return signed.runtime
}