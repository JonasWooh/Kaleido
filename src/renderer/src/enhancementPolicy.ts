/** Never change a stream's decode size or queue video frames to make an enhancement fit. */
export function enhancementSize(width: number, height: number, viewWidth: number, viewHeight: number, dpr: number) {
  if (![width, height, viewWidth, viewHeight, dpr].every(v => Number.isFinite(v) && v > 0) || width * height > 3840 * 2160) return undefined
  const scale = Math.min(2, Math.max(1, Math.min(viewWidth * dpr / width, viewHeight * dpr / height)), 4096 / width, 4096 / height, Math.sqrt(3840 * 2160 / (width * height)))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
