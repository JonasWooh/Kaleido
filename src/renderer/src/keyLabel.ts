import { shortcutLabel, type ShortcutId } from '../../shared/keys'

export const keyLabel = (id: ShortcutId): string => shortcutLabel(id, window.api.platform)
