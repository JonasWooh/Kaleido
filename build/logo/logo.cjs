// Kaleido logo. The shipped mark is the prism grid (`full` / `small` below): a squircle holding an uneven bento grid
// like the monitor wall (one large pane, two small), crossed by a prism beam that displaces the panes seen through it.
// The kaleidoscope hexagon is kept for comparison. Colours come from the app's palettes (粉白, 丁香紫, 嫩绿).
// All geometry is computed here so the mark can be retuned in one place; run `bun run icons` afterwards.
const C = 256
const rad = d => d * Math.PI / 180
const pt = (r, deg) => [C + r * Math.cos(rad(deg)), C + r * Math.sin(rad(deg))]
const path = pts => 'M' + pts.map(p => p.map(v => +v.toFixed(2)).join(' ')).join('L') + 'Z'

const PALETTE = {
  green: ['#c4f095', '#74c043'],
  pink: ['#ff9dbd', '#f2457f'],
  purple: ['#d3c2ff', '#8a66f2'],
}

/**
 * @param {object} o
 * @param {number} o.R     distance from the centre to a hexagon corner (artboard is 512)
 * @param {number} o.r     distance from the centre to the star's inner corners
 * @param {number} o.seam  width of the transparent gaps between the pieces; 0 for none
 * @param {boolean} o.shade darken every other mirror slice
 */
function mark({ R, r, seam, shade }) {
  const V = k => pt(R, -90 + 60 * k) // hexagon corners, pointy top
  const M = k => pt(R * Math.cos(rad(30)), -60 + 60 * k) // edge midpoints = star tips
  const I = k => pt(r, -90 + 60 * k) // star's inner corners
  const star = path([0, 1, 2, 3, 4, 5].flatMap(k => [I(k), M(k)]))
  const kites = [0, 1, 2, 3, 4, 5].map(k => path([M(k - 1), V(k), M(k), I(k)]))
  const pieces = [star, ...kites]
  const slices = [0, 2, 4, 6, 8, 10].map(j => path([[C, C], pt(R * 1.6, -90 + 30 * j), pt(R * 1.6, -60 + 30 * j)]))

  const gradients = Object.entries(PALETTE).map(([name, [a, b]]) =>
    `<linearGradient id="${name}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`)
  const defs = [...gradients]
  if (shade) defs.push(`<clipPath id="pieces">${pieces.map(d => `<path d="${d}"/>`).join('')}</clipPath>`)
  if (seam) defs.push(`<mask id="seams" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512"><rect width="512" height="512" fill="#fff"/><g fill="none" stroke="#000" stroke-width="${seam}" stroke-linejoin="round">${pieces.map(d => `<path d="${d}"/>`).join('')}</g></mask>`)

  const body = [
    `<path d="${star}" fill="url(#green)"/>`,
    ...kites.map((d, k) => `<path d="${d}" fill="url(#${k % 2 ? 'purple' : 'pink'})"/>`),
    shade ? `<g clip-path="url(#pieces)" fill="#0b0d18" opacity=".16">${slices.map(d => `<path d="${d}"/>`).join('')}</g>` : '',
  ].join('')
  return { defs: defs.join(''), body: seam ? `<g mask="url(#seams)">${body}</g>` : body }
}

function svg({ defs, body }, size) {
  const wh = size ? ` width="${size}" height="${size}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"${wh}><defs>${defs}</defs>${body}</svg>\n`
}

/** The mark at 32 px and up: seams and mirror shading. */
const hexFull = size => svg(mark({ R: 236, r: 116, seam: 14, shade: true }), size)
/** 16–24 px: no seams or shading, a little larger, so the colours stay distinct instead of blurring. */
const hexSmall = size => svg(mark({ R: 246, r: 120, seam: 0, shade: false }), size)

// ---- Prism grid: a squircle holding an uneven bento grid (one large pane, two small), crossed by a prism beam.

/** Superellipse |x|^n + |y|^n = 1 around the artboard centre. */
function squircle(half, n = 5, steps = 160) {
  const pts = []
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t)
    pts.push([C + half * Math.sign(c) * Math.abs(c) ** (2 / n), C + half * Math.sign(s) * Math.abs(s) ** (2 / n)])
  }
  return path(pts)
}

/** Rectangle with its own radius per corner: [top-left, top-right, bottom-right, bottom-left]. */
function pane(x, y, w, h, [tl, tr, br, bl]) {
  const n = v => +v.toFixed(2)
  return `M${n(x + tl)} ${n(y)}H${n(x + w - tr)}A${tr} ${tr} 0 0 1 ${n(x + w)} ${n(y + tr)}V${n(y + h - br)}A${br} ${br} 0 0 1 ${n(x + w - br)} ${n(y + h)}`
    + `H${n(x + bl)}A${bl} ${bl} 0 0 1 ${n(x)} ${n(y + h - bl)}V${n(y + tl)}A${tl} ${tl} 0 0 1 ${n(x + tl)} ${n(y)}Z`
}

/**
 * @param {object} o
 * @param {number} o.half   half the squircle's width
 * @param {number} o.pad    squircle edge to panes
 * @param {number} o.gap    gutter between panes (at least 28 on the 512 artboard = 14 px at 256)
 * @param {number} o.split  share of the width taken by the large pane
 * @param {number} o.outer  radius of pane corners that face the squircle's corners
 * @param {number} o.inner  radius of pane corners that face the gutters
 * @param {number} o.beam   half-width of the prism beam; 0 for none
 * @param {number} o.refract how far the panes seen through the beam are displaced; 0 for none
 * @param {boolean} o.glass highlights, inner edges and beam edge lines (large sizes only)
 */
function grid({ half = 244, pad = 40, gap = 30, split = 0.56, outer = 70, inner = 22, beam = 40, refract = 14, glass = true }) {
  const x0 = C - half + pad, x1 = C + half - pad, y0 = x0, y1 = x1
  const lw = (x1 - x0 - gap) * split, rx = x0 + lw + gap, th = (y1 - y0 - gap) / 2
  const panes = [
    { d: pane(x0, y0, lw, y1 - y0, [outer, inner, inner, outer]), fill: 'pink' },
    { d: pane(rx, y0, x1 - rx, th, [inner, outer, inner, inner]), fill: 'purple' },
    { d: pane(rx, y0 + th + gap, x1 - rx, th, [inner, inner, outer, inner]), fill: 'green' },
  ]
  // The beam runs bottom-left to top-right, a little steeper than 45°, through the point where the gutters meet,
  // so the refraction visibly breaks both gutters there.
  const junction = [x0 + lw + gap / 2, y0 + th + gap / 2]
  const angle = -54, dir = [Math.cos(rad(angle)), Math.sin(rad(angle))], nrm = [-dir[1], dir[0]]
  const along = (t, o) => [junction[0] + dir[0] * t + nrm[0] * o, junction[1] + dir[1] * t + nrm[1] * o]
  const band = path([along(-460, -beam), along(460, -beam), along(460, beam), along(-460, beam)])
  const edge = o => `M${along(-460, o).map(v => v.toFixed(1)).join(' ')}L${along(460, o).map(v => v.toFixed(1)).join(' ')}`
  const shift = `translate(${(nrm[0] * refract).toFixed(2)} ${(nrm[1] * refract).toFixed(2)})`

  const tiles = {
    pink: ['#ff4f8e', '#ff8fbf', '#f1b6ff'],
    purple: ['#dacdff', '#b29bff', '#8463f2'],
    green: ['#cdf5a3', '#94d866', '#5cb83c'],
  }
  const frame = squircle(half), inside = squircle(half - 7)
  const defs = [
    `<linearGradient id="frame" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b3f55"/><stop offset="1" stop-color="#191b25"/></linearGradient>`,
    ...Object.entries(tiles).map(([k, [a, b, c]]) => `<linearGradient id="${k}" x1="0" y1="0" x2=".35" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`),
    `<clipPath id="panes">${panes.map(p => `<path d="${p.d}"/>`).join('')}</clipPath>`,
    `<clipPath id="band"><path d="${band}"/></clipPath>`,
    `<clipPath id="inside"><path d="${inside}"/></clipPath>`,
    // Across the beam: tinted cyan on one side and pink on the other, like light split by a prism.
    `<linearGradient id="beam" gradientUnits="userSpaceOnUse" x1="${along(0, -beam)[0]}" y1="${along(0, -beam)[1]}" x2="${along(0, beam)[0]}" y2="${along(0, beam)[1]}">`
      + `<stop offset="0" stop-color="#bff4ff" stop-opacity=".55"/><stop offset=".45" stop-color="#fff" stop-opacity=".3"/>`
      + `<stop offset="1" stop-color="#ffd6f0" stop-opacity=".45"/></linearGradient>`,
    `<linearGradient id="shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".42" stop-color="#fff" stop-opacity="0"/></linearGradient>`,
  ]
  const fills = panes.map(p => `<path d="${p.d}" fill="url(#${p.fill})"/>`).join('')
  const shine = glass ? `<g fill="url(#shine)">${panes.map(p => `<path d="${p.d}"/>`).join('')}</g>` : ''
  const body = [
    `<path d="${frame}" fill="url(#frame)"/>`,
    `<path d="${squircle(half - 2)}" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="3"/>`,
    fills, shine,
    glass ? `<g fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="2">${panes.map(p => `<path d="${p.d}"/>`).join('')}</g>` : '',
    // Inside the beam: the frame again, then the same panes displaced and tinted, so edges and gutters jump sideways.
    beam ? `<g clip-path="url(#inside)"><g clip-path="url(#band)"><path d="${frame}" fill="url(#frame)"/>`
      + `<g transform="${shift}">${fills}<g clip-path="url(#panes)"><path d="${band}" transform="translate(${(-nrm[0] * refract).toFixed(2)} ${(-nrm[1] * refract).toFixed(2)})" fill="url(#beam)"/></g></g></g>`
      + `</g>` : '',
    // Beam edges: bright on the glass, faint where they cross the frame.
    beam && glass ? [['inside', '.22'], ['panes', '1']].map(([clip, o]) => `<g clip-path="url(#${clip})" opacity="${o}">`
      + `<path d="${edge(-beam)}" stroke="#effdff" stroke-opacity=".95" stroke-width="3"/><path d="${edge(beam)}" stroke="#fff0fa" stroke-opacity=".7" stroke-width="2.5"/></g>`).join('') : '',
  ]
  return { defs: defs.join(''), body: body.join('') }
}

const gridFull = size => svg(grid({}), size)
/** 16–24 px: wider gutters, flat panes and a plain tinted beam, so the three panes stay apart on the taskbar. */
const gridSmall = size => svg(grid({ half: 250, pad: 44, gap: 56, outer: 60, inner: 26, beam: 44, refract: 0, glass: false }), size)

const full = gridFull
const small = gridSmall

module.exports = { full, small, hexFull, hexSmall, gridFull, gridSmall, PALETTE }
