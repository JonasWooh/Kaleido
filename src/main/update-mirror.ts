/** Only the publisher and public builds need the official repository. Never accept a mirror URL from IPC. */
declare const __INTERNAL_BUILD__: boolean | undefined
export const CNB_REPOSITORY = typeof __INTERNAL_BUILD__ !== 'undefined' && __INTERNAL_BUILD__ ? undefined : 'https://cnb.cool/JonasWooh/Kaleido'
