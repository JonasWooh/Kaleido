/** Light-mode color schemes. The tokens live in styles/tokens.css under `[data-palette]`; the swatches here only preview them. */
export const PALETTES = [
  { id: 'green', label: '嫩绿', detail: '清爽的春叶绿', swatches: ['#f2f7e6', '#cdeeb0', '#a3d977', '#3f7a1a'] },
  { id: 'pink', label: '粉白', detail: '最初的配色', swatches: ['#fdf1f6', '#ffc4d8', '#fb5a90', '#c8215f'] },
  { id: 'purple', label: '丁香紫', detail: '轻快的浅紫', swatches: ['#f5f1ff', '#e0d6ff', '#b49bff', '#6a3fd4'] },
] as const
export type Palette = typeof PALETTES[number]['id']
export const DEFAULT_PALETTE: Palette = 'pink'
export const validPalette = (value: unknown): value is Palette => PALETTES.some(palette => palette.id === value)
