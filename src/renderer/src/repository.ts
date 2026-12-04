/** An internal test build (`bun run package:internal`) is handed to testers before the project is public: it carries no link to the repository. */
export const INTERNAL = typeof __INTERNAL_BUILD__ !== 'undefined' && __INTERNAL_BUILD__ === true
// Written so that the address is not in an internal build's files at all; scripts/package-internal.mjs checks that.
// It is also the only place the address is kept: the update check is handed it from here, so an internal build has
// nothing to ask about either.
export const REPOSITORY = INTERNAL ? undefined : 'https://github.com/JonasWooh/Kaleido'