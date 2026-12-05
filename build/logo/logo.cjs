// Kaleido logo. The shipped mark is the prism bloom (`full` / `small` below, since 2026-12-05): three screens turned
// 60° apart on a pink squircle, all in white. Where two overlap the white is denser and where all three meet, a
// hexagon at the centre, it is solid, so the kaleidoscope comes from the form and one colour, not from many colours.
// The earlier prism grid (2026-11-29, pink/lilac/green panes) and the kaleidoscope hexagon are kept for comparison.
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

// ---- Prism bloom: three screens turned 60° apart on a pink squircle.

/** The app's pink (#ff6699) at the top, deepening toward the bottom: one hue, no second colour. */
const PLATE = ['#fb6699', '#d9346f']

/**
 * @param {object} o
 * @param {number} o.half   half the squircle's width
 * @param {number} o.length length of each screen
 * @param {number} o.width  height of each screen; the solid hexagon in the middle is as tall as this is wide
 * @param {number} o.corner corner radius of the screens
 * @param {number[]} o.tones white where one and where two screens overlap; where all three overlap it is solid
 * @param {string[]} o.plate top and bottom of the squircle
 */
function bloom({ half = 244, length = 336, width = 96, corner = 30, tones = [0.34, 0.67], plate = PLATE }) {
  const bar = pane(C - length / 2, C - width / 2, length, width, [corner, corner, corner, corner])
  // One screen upright and two at ±30°, so the figure stands on a vertical axis.
  const turns = [-30, 30, 90].map(a => `rotate(${a} ${C} ${C})`)
  const [one, two] = tones
  // Two screens at `one` add up to 1 - (1 - one)²; each pairwise overlap gets a top-up to reach `two` exactly.
  const topUp = 1 - (1 - two) / (1 - one) ** 2
  // Where all three strips overlap: a regular hexagon whose apothem is half a screen's width, pointy at the top.
  const centre = path([0, 1, 2, 3, 4, 5].map(k => pt(width / 2 / Math.cos(rad(30)), -90 + 60 * k)))
  const defs = `<linearGradient id="plate" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${plate[0]}"/><stop offset="1" stop-color="${plate[1]}"/></linearGradient>`
    + turns.map((t, i) => `<clipPath id="bar${i}"><path d="${bar}" transform="${t}"/></clipPath>`).join('')
  // The clip sits on an untransformed group, so it is read in artboard space rather than in the turned screen's.
  const pairs = [[0, 1], [1, 2], [2, 0]].map(([i, j]) => `<g clip-path="url(#bar${j})"><path d="${bar}" transform="${turns[i]}"/></g>`).join('')
  const body = `<path d="${squircle(half)}" fill="url(#plate)"/>`
    + `<g fill="#fff" fill-opacity="${one}">${turns.map(t => `<path d="${bar}" transform="${t}"/>`).join('')}</g>`
    + (topUp > 0.001 ? `<g fill="#fff" fill-opacity="${+topUp.toFixed(3)}">${pairs}</g>` : '')
    + `<path d="${centre}" fill="#fff"/>`
  return { defs, body }
}

const bloomFull = size => svg(bloom({}), size)
/** 16–24 px: a fuller squircle, longer and wider screens and denser white, so the petals do not melt into the plate. */
const bloomSmall = size => svg(bloom({ half: 250, length: 384, width: 124, corner: 30, tones: [0.5, 0.8] }), size)

const full = bloomFull
const small = bloomSmall

module.exports = { full, small, bloom, svg, bloomFull, bloomSmall, hexFull, hexSmall, gridFull, gridSmall, PALETTE, PLATE }
