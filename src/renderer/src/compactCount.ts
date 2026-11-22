/** 12345 → 1.2万, 123456789 → 1.2亿; smaller numbers keep their digits. */
export const compactCount = (value: number): string =>
  value >= 1e8 ? `${(value / 1e8).toFixed(1)}亿` : value >= 1e4 ? `${(value / 1e4).toFixed(1)}万` : value.toLocaleString('zh-CN')
