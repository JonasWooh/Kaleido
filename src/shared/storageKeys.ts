/** localStorage names shared between the code that uses a preference and the settings transfer that carries it. */
export const STORAGE_KEYS = {
  display: 'displayPreferences.v2',
  legacyDisplay: 'displayPreferences.v1',
  theme: 'themePreference',
  palette: 'themePalette',
  favorites: 'favoriteRooms.v1',
  layouts: 'layouts.v1',
  playerLatency: 'player.latency.v1',
  playerVolume: 'player.volume.v1',
  playerQuality: 'player.qn.v1',
  playerHeight: 'player.height.v1',
  /** Local to this Mac and its audio devices. */
  systemPause: 'player.systemPause.v1',
  /** 超分: the strength last chosen, for every room (never the mode: that is off until chosen again). Belongs to this computer's graphics card, so the settings transfer does not carry it. */
  wallLayout: 'wall.layout.v1',
  wallSmallQuality: 'wall.smallQuality.v1',
  wallMain: 'wall.main.v1',
  wallLiveOnly: 'wall.liveOnly.v1',
  wallTiles: 'wall.tiles.v1',
  wallOrder: 'wall.order.v1',
  replyRecentEmotes: 'replies.recentEmotes.v1',
  transferJournal: 'settingsTransfer.pending.v1',
  /** Belongs to this install, so the settings transfer does not carry it. */
  onboarding: 'onboarding.seen.v1',
  /** Belongs to this install too: the follow card shows once. */
  followEgg: 'followEgg.seen.v1',
} as const
