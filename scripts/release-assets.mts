import { bundleFileName, manifestFileName } from '../src/main/code-bundle'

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
