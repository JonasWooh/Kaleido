import { LAG_LIMIT, LAG_MARGIN, SLOW_PAIR_MS, SLOW_PAIRS_TO_STOP, STATS_WINDOW_MS, WINDOWS_TO_STOP, displayFastEnough, frameClock, frameStep, interpolationDetail, median, neighbours, overBudget } from './interpolationPolicy'
import type { EnhancementMode, EnhancementStrength } from '@shared/player'
import { RESIZE_SETTLE_MS, capKey, enhancementLadder, enhancementSize, ladderStep, recordFailure, type EnhancementPlan, type PlanCap } from './enhancementPolicy'
import { buildEnhancementStage } from './videoEnhancement'

/**
 * 补帧 (prototype): a picture between each two frames of the stream, made on the graphics card from where things moved.
 *
 * Where each piece of the earlier frame went in the later one is searched coarse to fine on small copies (brightness
 * and colour): at 1/8 size over ±8 (motion up to about ±64 pixels between two frames), then at 1/2 size ±2 around
 * what the coarse step found, one vector for every 8×8 pixels, placed between whole pixels by how fast the match gets
 * worse to either side. The search starts from what is in the frame, so a small thing on a plain ground (an eye on a
 * face) has to be found again; searching from the picture in between instead lets it match plain ground on both
 * sides and wipes the small thing out, which is what the first attempt did. A vector that disagrees with all its
 * neighbours is replaced by the one of them nearest to the rest. The same is done from the later frame back.
 *
 * The picture in between takes every pixel from the earlier frame, half its way along: whole pixels, no mixing of
 * the two frames, so grain and sharpness are those of a real frame and every other picture is not softer than the
 * rest. Where a vector cannot be trusted (motion too fast, a cut), the earlier frame shows as it is, which is what is
 * on screen without 补帧; where something moved off a still ground, the ground comes from the later frame.
 */

const head = (inputs: number): string => `${Array.from({ length: inputs }, (_, i) => `@group(0) @binding(${i}) var t${i}:texture_2d<f32>;`).join(' ')} @group(0) @binding(${inputs}) var dst:texture_storage_2d<rgba16float,write>;
fn l0(p:vec2<i32>)->vec3<f32>{let hi=vec2<i32>(textureDimensions(t0))-vec2<i32>(1);return textureLoad(t0,clamp(p,vec2<i32>(0),hi),0).rgb;}
fn df(a:vec3<f32>,b:vec3<f32>)->f32{let d=abs(a-b);return d.x+0.5*(d.y+d.z);}
${inputs > 1 ? 'fn l1(p:vec2<i32>)->vec3<f32>{let hi=vec2<i32>(textureDimensions(t1))-vec2<i32>(1);return textureLoad(t1,clamp(p,vec2<i32>(0),hi),0).rgb;}' : ''}`
const main = '@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3<u32>){let size=textureDimensions(dst);if(any(id.xy>=size)){return;}let g=vec2<i32>(id.xy);'
/** A frame at half its size: brightness and two colour differences. */
const halfShader = `${head(1)}
${main}let hi=vec2<i32>(textureDimensions(t0))-vec2<i32>(1);var s=vec3<f32>(0.0);
for(var j=0;j<2;j++){for(var i=0;i<2;i++){s+=textureLoad(t0,clamp(g*2+vec2<i32>(i,j),vec2<i32>(0),hi),0).rgb;}}
let c=s*0.25;let y=dot(c,vec3<f32>(0.299,0.587,0.114));textureStore(dst,id.xy,vec4<f32>(y,c.r-y,c.b-y,1.0));}`
/** The half-size copy at a quarter of that. */
const eighthShader = `${head(1)}
${main}var s=vec3<f32>(0.0);for(var j=0;j<4;j++){for(var i=0;i<4;i++){s+=l0(g*4+vec2<i32>(i,j));}}
textureStore(dst,id.xy,vec4<f32>(s*0.0625,1.0));}`
/** Coarse search. t0: the frame the pieces are taken from, t1: the frame they are looked for in, both at 1/8 size. One vector for 2×2 of their pixels, compared over 4×4. */
const coarseShader = `${head(2)}
${main}let o=g*2-vec2<i32>(1);var best=vec2<f32>(0.0);var bestCost=1000000.0;
for(var dy=-8;dy<=8;dy++){for(var dx=-8;dx<=8;dx++){let v=vec2<i32>(dx,dy);var sad=0.0;
for(var j=0;j<4;j++){for(var i=0;i<4;i++){let q=o+vec2<i32>(i,j);sad+=df(l0(q),l1(q+v));}}
let cost=sad+0.02*length(vec2<f32>(v));if(cost<bestCost){bestCost=cost;best=vec2<f32>(v);}}}
textureStore(dst,id.xy,vec4<f32>(best,bestCost,1.0));}`
/** Fine search. t0, t1: as above at 1/2 size; t2: the coarse vectors. One vector for 4×4 of their pixels, compared over 8×8 at every other pixel. Standing still is tried first and wins a tie. */
const fineShader = `${head(3)}
fn sad(o:vec2<i32>,v:vec2<i32>)->f32{var s=0.0;for(var j=0;j<4;j++){for(var i=0;i<4;i++){let q=o+vec2<i32>(i,j)*2;s+=df(l0(q),l1(q+v));}}return s;}
${main}let ch=vec2<i32>(textureDimensions(t2))-vec2<i32>(1);let base=vec2<i32>(round(textureLoad(t2,clamp(g/2,vec2<i32>(0),ch),0).xy*4.0));let o=g*4-vec2<i32>(2);
var best=vec2<i32>(0);var bestCost=sad(o,best);
for(var dy=-2;dy<=2;dy++){for(var dx=-2;dx<=2;dx++){let v=base+vec2<i32>(dx,dy);let cost=sad(o,v)+0.02*length(vec2<f32>(f32(dx),f32(dy)))+0.02;if(cost<bestCost){bestCost=cost;best=v;}}}
let c=sad(o,best);let l=sad(o,best-vec2<i32>(1,0));let r=sad(o,best+vec2<i32>(1,0));let u=sad(o,best-vec2<i32>(0,1));let d=sad(o,best+vec2<i32>(0,1));
var part=vec2<f32>(0.0);if(l-2.0*c+r>0.0001){part.x=clamp(0.5*(l-r)/(l-2.0*c+r),-0.5,0.5);}if(u-2.0*c+d>0.0001){part.y=clamp(0.5*(u-d)/(u-2.0*c+d),-0.5,0.5);}
textureStore(dst,id.xy,vec4<f32>(vec2<f32>(best)+part,bestCost,1.0));}`
/** Each vector becomes the one among itself and its eight neighbours that is nearest to all the others. */
const settleShader = `${head(1)}
${main}let hi=vec2<i32>(textureDimensions(t0))-vec2<i32>(1);var v:array<vec2<f32>,9>;
for(var j=0;j<3;j++){for(var i=0;i<3;i++){v[j*3+i]=textureLoad(t0,clamp(g+vec2<i32>(i-1,j-1),vec2<i32>(0),hi),0).xy;}}
var best=v[4];var bestSum=1000000.0;for(var a=0;a<9;a++){var s=0.0;for(var b=0;b<9;b++){s+=distance(v[a],v[b]);}if(s<bestSum){bestSum=s;best=v[a];}}
textureStore(dst,id.xy,vec4<f32>(best,0.0,1.0));}`
/**
 * The picture in between. t0, t1: the earlier and the later frame; t2: where the earlier frame's pieces went, t3: where
 * the later frame's came from (both in half-size pixels); t4, t5: both frames at half size.
 * A pixel comes from the earlier frame, half its way along, when the vector found there is also the vector at the place
 * it points back to and both ends of it look alike. Failing that, where the later frame stands still it is what was
 * behind something that has moved away: the later frame's pixel. Failing that too, the earlier frame as it is.
 */
const betweenShader = `${head(6)} @group(0) @binding(7) var smp:sampler;
${main}let full=vec2<f32>(size);let pos=vec2<f32>(id.xy)+vec2<f32>(0.5);let top=vec2<i32>(size)-vec2<i32>(1);
let f0=textureSampleLevel(t2,smp,pos/full,0.0).xy*2.0;let f=textureSampleLevel(t2,smp,(pos-0.5*f0)/full,0.0).xy*2.0;
let b0=textureSampleLevel(t3,smp,pos/full,0.0).xy*2.0;let b=textureSampleLevel(t3,smp,(pos-0.5*b0)/full,0.0).xy*2.0;
let d=abs(textureSampleLevel(t4,smp,(pos-0.5*f)/full,0.0).rgb-textureSampleLevel(t5,smp,(pos+0.5*f)/full,0.0).rgb);
var colour=textureLoad(t0,g,0).rgb;
if(length(f-f0)<1.5+0.1*length(f0)&&max(d.x,max(d.y,d.z))<0.1){colour=textureLoad(t0,clamp(vec2<i32>(floor(pos-0.5*f)),vec2<i32>(0),top),0).rgb;}
else if(length(b0)<1.0&&length(b)<1.0){colour=textureLoad(t1,g,0).rgb;}
textureStore(dst,id.xy,vec4<f32>(colour,1.0));}`
const presentShader = `@group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var smp:sampler;
struct V { @builtin(position) position:vec4<f32>, @location(0) uv:vec2<f32> };
@vertex fn vs(@builtin(vertex_index) i:u32)->V {let p=array<vec2<f32>,3>(vec2<f32>(-1,-1),vec2<f32>(3,-1),vec2<f32>(-1,3));var v:V;v.position=vec4<f32>(p[i],0,1);v.uv=vec2<f32>((p[i].x+1)*.5,(1-p[i].y)*.5);return v;}
@fragment fn fs(v:V)->@location(0) vec4<f32>{return vec4<f32>(clamp(textureSample(src,smp,v.uv).rgb,vec3<f32>(0),vec3<f32>(1)),1);}`

type Run = (encoder: GPUCommandEncoder) => void

export interface InterpolationEvents {
  /** Frames are being added. Called again as the measured rates and cost change. */
  active(state: { detail: string; averageMs?: number; sourceFps?: number; outputFps?: number; enhancement?: { label: string; steppedDown: boolean; detail: string } }): void
  /** Being set up: the original picture shows meanwhile. */
  preparing(): void
  /** Given up: the original picture shows. `reason` is for the hover text. */
  failed(reason: string): void
  /** For measuring only: a picture has just been handed to the canvas, in this same task. */
  presented?(kind: 'between' | 'frame'): void
}

/**
 * With `enhance`, every picture that goes on screen, the real frames and the ones in between, passes through 超分 first
 * (videoEnhancement.ts). That is 超分 twice for each frame of the stream; when it does not fit in the time there is,
 * 超分 steps down its ladder before 补帧 gives up.
 */
export function interpolateVideo(video: HTMLVideoElement, canvas: HTMLCanvasElement, events: InterpolationEvents, enhance?: { mode: Exclude<EnhancementMode, 'off'>; strength: EnhancementStrength }): () => void {
  let stopped = false, callback = 0, animation = 0, device: GPUDevice | undefined, context: GPUCanvasContext | null = null
  let textures: GPUTexture[] = [], initializing: ReturnType<typeof setTimeout> | undefined
  /** What is running now, what is being made ready beside it, and what is ready to take its place at the next frame. */
  let liveKey = '', liveSize = '', building: string | undefined, ready: Built | undefined
  /** Two of everything a frame needs, taking turns at being the later one. */
  let frames: GPUTexture[] = [], prepare: Run[] = [], between: Run[] = [], showFrame: Run[] = [], showBetween: Run | undefined
  /** With 超分: what puts a real frame, and the picture in between, through it and keeps the result until it is shown. */
  let enhanceFrame: Run[] = [], enhanceBetween: Run | undefined
  let current = 0, copied = 0, first = true
  let previousMediaTime: number | undefined, previousPresented: number | undefined
  /**
   * Nothing goes on screen when it is worked out. Each picture is kept and shown at its time: the picture in between
   * `lag` after the later frame arrived, that frame half a frame time after it. `lag` follows what a pair takes, so the
   * work has nearly a whole frame time and the pictures still come evenly. (Shown the moment they were ready, the work
   * had to fit in half a frame time, and 超分 on top stepped down all the time.)
   */
  let queue: { at: number; show: Run; kind: 'between' | 'frame' }[] = [], lag = 0
  let outWidth = 0, outHeight = 0, canvasKey = ''
  const displaySteps: number[] = []
  /** The stream's frame time from the frames caught, and when to give up on ever knowing it. */
  const clock = frameClock()
  let lastTick = 0, displayInterval: number | undefined, interval: number | undefined
  let slowInARow = 0, windowsOver = 0
  /**
   * Nothing is said to be running, and the original picture stays on screen, until the display is known to have room
   * for twice the stream's frames: that takes some twenty refreshes and four frames of the stream. Said at the first
   * frame, a 60-frame stream on a 60 Hz display read 已开启 and fell back a third of a second later.
   */
  let checked = false
  /** 超分 on top: the plans that proved too much (see `PlanCap`), what runs now, and whether that is less than was asked for. */
  const failed: PlanCap[] = []
  let plan: EnhancementPlan | undefined, lastPlan = true, stepped = false
  /** The size of the window last asked for, and since when: built for once it stands still. */
  let wanted = '', wantedSince = 0
  const stats = { since: 0, pairs: 0, ms: 0, works: 0, workMs: 0, frames: 0, shown: 0, betweens: 0, average: undefined as number | undefined, sourceFps: undefined as number | undefined, outputFps: undefined as number | undefined, share: undefined as number | undefined }
  const dispose = (): void => {
    if (stopped) return
    stopped = true; video.cancelVideoFrameCallback(callback); cancelAnimationFrame(animation); clearTimeout(initializing)
    textures.forEach(t => t.destroy()); textures = []; ready?.textures.forEach(t => t.destroy()); ready = undefined; try { context?.unconfigure() } catch { /* the device went first */ } device?.destroy()
  }
  const fail = (reason: unknown = '显卡处理出错'): void => { if (!stopped) { dispose(); events.failed(reason instanceof Error ? reason.message : String(reason)) } }
  const report = (): void => { if (checked) events.active({ averageMs: stats.average, sourceFps: stats.sourceFps, outputFps: stats.outputFps, enhancement: plan && { label: plan.label, steppedDown: stepped,
      detail: `${plan.label}：${video.videoWidth}×${video.videoHeight}${plan.width !== video.videoWidth || plan.height !== video.videoHeight ? ` → ${plan.width}×${plan.height}` : ''}。与补帧同开，负载加倍${stats.average === undefined ? '' : `（每对帧约 ${stats.average < 10 ? stats.average.toFixed(1) : Math.round(stats.average)} ms）`}${stepped ? '；显卡负载过高，已自动降档' : ''}` },
    detail: interpolationDetail(video.videoWidth, video.videoHeight, { sourceFps: stats.sourceFps, outputFps: stats.outputFps, averageMs: stats.average, intervalMs: interval, between: stats.share })
      + (plan ? `；每帧同步超分（${plan.label}），输出 ${plan.width}×${plan.height}${stepped ? '（负载过高，超分已降档）' : ''}` : '') }) }
  /** Too slow with 超分 on top: its next cheaper plan, if there is one. Counted once until that plan is in place (see `recordFailure`). */
  const stepDown = (): boolean => { if (!plan || lastPlan) return false; recordFailure(failed, plan); slowInARow = 0; windowsOver = 0; stats.since = 0; stats.average = undefined; return true }
  const next = (): void => { if (!stopped) callback = video.requestVideoFrameCallback((now, metadata) => { void draw(now, metadata).catch(fail) }) }

  type Size = { width: number; height: number } | undefined
  interface Built { asked: string; width: number; height: number; size: Size; stepped: boolean; textures: GPUTexture[]; frames: GPUTexture[]; prepare: Run[]; between: Run[]; showFrame: Run[]; showBetween: Run; enhanceFrame: Run[]; enhanceBetween?: Run; plan?: EnhancementPlan; lastPlan: boolean }
  const keyOf = (width: number, height: number, size: Size, within: readonly PlanCap[]): string => `${width}:${height}:${size?.width}:${size?.height}:${capKey(within)}`
  /** Everything for one size of picture and one step of the ladder, made beside whatever is running: nothing on screen changes until it is put in place. */
  const build = async (width: number, height: number, size: Size, within: readonly PlanCap[]): Promise<Built | undefined> => {
    within = [...within]
    const gpu = device!, textures: GPUTexture[] = [], asked = keyOf(width, height, size, within)
    const gone = (): undefined => { textures.forEach(t => t.destroy()); return undefined }
    const texture = (w: number, h: number): GPUTexture => { const t = gpu.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT }); textures.push(t); return t }
    const hw = Math.ceil(width / 2), hh = Math.ceil(height / 2), ew = Math.ceil(hw / 4), eh = Math.ceil(hh / 4)
    const frames = [texture(width, height), texture(width, height)]
    const half = [texture(hw, hh), texture(hw, hh)], eighth = [texture(ew, eh), texture(ew, eh)]
    const vectors = (): GPUTexture => texture(Math.ceil(hw / 4), Math.ceil(hh / 4))
    const coarse = texture(Math.ceil(ew / 2), Math.ceil(eh / 2)), rough = vectors(), calmer = vectors(), forward = vectors(), backward = vectors(), mixed = texture(width, height)
    const sampler = gpu.createSampler({ minFilter: 'linear', magFilter: 'linear' })
    const pipelines = new Map<string, Promise<GPUComputePipeline>>()
    const compute = async (code: string, inputs: GPUTexture[], target: GPUTexture, sampled = false): Promise<Run> => {
      if (!pipelines.has(code)) pipelines.set(code, gpu.createComputePipelineAsync({ layout: 'auto', compute: { module: gpu.createShaderModule({ code }), entryPoint: 'main' } }))
      const pipeline = await pipelines.get(code)!
      const entries: GPUBindGroupEntry[] = [...inputs.map((input, binding) => ({ binding, resource: input.createView() })), { binding: inputs.length, resource: target.createView() }]
      if (sampled) entries.push({ binding: inputs.length + 1, resource: sampler })
      const bind = gpu.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries })
      return encoder => { const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(target.width / 8), Math.ceil(target.height / 8)); pass.end() }
    }
    const join = (...runs: Run[]): Run => encoder => { for (const run of runs) run(encoder) }
    const builtPrepare: Run[] = [], builtBetween: Run[] = []
    for (const later of [0, 1]) {
      const earlier = 1 - later
      builtPrepare.push(join(await compute(halfShader, [frames[later]], half[later]), await compute(eighthShader, [half[later]], eighth[later])))
      const flow = async (from: number, to: number, target: GPUTexture): Promise<Run> => join(await compute(coarseShader, [eighth[from], eighth[to]], coarse), await compute(fineShader, [half[from], half[to], coarse], rough),
        await compute(settleShader, [rough], calmer), await compute(settleShader, [calmer], target))
      builtBetween.push(join(await flow(earlier, later, forward), await flow(later, earlier, backward),
        await compute(betweenShader, [frames[earlier], frames[later], forward, backward, half[earlier], half[later]], mixed, true)))
    }
    // 超分 has one way in: each picture is copied there before it is worked on.
    let chosen: EnhancementPlan | undefined, down = false, last = true, stage: { output: GPUTexture; run: Run } | undefined, entry: GPUTexture | undefined
    if (enhance && size) {
      const ladder = enhancementLadder(enhance.mode, enhance.strength, width, height, size)
      const step = ladderStep(ladder, within); chosen = ladder[step]; down = step > 0; last = step === ladder.length - 1
      entry = texture(width, height)
      stage = await buildEnhancementStage(gpu, entry, chosen, textures, () => !stopped)
      if (!stage) return gone()
    }
    if (stopped) return gone()
    const shader = gpu.createShaderModule({ code: presentShader })
    const pipeline = await gpu.createRenderPipelineAsync({ layout: 'auto', vertex: { module: shader, entryPoint: 'vs' }, fragment: { module: shader, entryPoint: 'fs', targets: [{ format: navigator.gpu.getPreferredCanvasFormat() }] }, primitive: { topology: 'triangle-list' } })
    const blit = (source: GPUTexture, using: GPURenderPipeline, target: () => GPUTextureView): Run => {
      const bind = gpu.createBindGroup({ layout: using.getBindGroupLayout(0), entries: [{ binding: 0, resource: source.createView() }, { binding: 1, resource: sampler }] })
      return encoder => { const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] }); pass.setPipeline(using); pass.setBindGroup(0, bind); pass.draw(3); pass.end() }
    }
    const screen = (): GPUTextureView => context!.getCurrentTexture().createView()
    const through = (source: GPUTexture, then: Run): Run => encoder => { encoder.copyTextureToTexture({ texture: source }, { texture: entry! }, [width, height]); stage!.run(encoder); then(encoder) }
    const show = (source: GPUTexture): Run => blit(source, pipeline, screen)
    // Without 超分 the pictures to show are the frames themselves and the one mixed between them. With it they are its
    // results, kept: two for the real frames, which wait longest, one for the picture in between.
    let makeFrame: Run[] = [], makeBetween: Run | undefined, shownFrame = [show(frames[0]), show(frames[1])], shownBetween = show(mixed)
    if (stage && chosen) {
      const out = stage.output, large = chosen
      const keeping = await gpu.createRenderPipelineAsync({ layout: 'auto', vertex: { module: shader, entryPoint: 'vs' }, fragment: { module: shader, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] }, primitive: { topology: 'triangle-list' } })
      const hold = (): GPUTexture => texture(large.width, large.height)
      const into = (target: GPUTexture): Run => { const view = target.createView(); return blit(out, keeping, () => view) }
      const kept = [hold(), hold()], held = hold()
      makeFrame = [through(frames[0], into(kept[0])), through(frames[1], into(kept[1]))]; makeBetween = through(mixed, into(held))
      shownFrame = [show(kept[0]), show(kept[1])]; shownBetween = show(held)
    }
    if (stopped) return gone()
    return { asked, width, height, size, stepped: down, textures, frames, prepare: builtPrepare, between: builtBetween, showFrame: shownFrame, showBetween: shownBetween, enhanceFrame: makeFrame, enhanceBetween: makeBetween, plan: chosen, lastPlan: last }
  }
  /** Put in place between two frames. The canvas keeps its last picture, and its size, until the first picture made with this is shown. */
  const install = (built: Built): void => {
    textures.forEach(t => t.destroy()); textures = built.textures
    ;({ frames, prepare, between, showFrame, showBetween, enhanceFrame, enhanceBetween, plan, lastPlan } = built)
    stepped = built.stepped; liveKey = built.asked; liveSize = `${built.width}:${built.height}`
    outWidth = built.plan?.width ?? built.width; outHeight = built.plan?.height ?? built.height
    copied = 0; queue = []; previousMediaTime = undefined; previousPresented = undefined
    first = true; stats.since = 0; stats.average = undefined
  }
  /**
   * The first time, and when the stream's own size changes, there is nothing to show meanwhile and the original picture
   * stands in. A step down the ladder or a new size of the window is made ready beside what runs and swapped in between
   * two frames: going through the original picture for that moment showed as a flash.
   */
  const rebuild = async (): Promise<void> => {
    const width = video.videoWidth, height = video.videoHeight, gpu = device!
    if (!width || !height || width * height > 3840 * 2160 || Math.max(width, height) > gpu.limits.maxTextureDimension2D) throw Error('画面分辨率超出支持范围')
    const size = enhance ? enhancementSize(width, height, video.clientWidth, video.clientHeight, devicePixelRatio) : undefined
    if (enhance && (!size || Math.max(size.width, size.height) > gpu.limits.maxTextureDimension2D)) throw Error('画面分辨率超出支持范围')
    const key = keyOf(width, height, size, failed)
    if (liveKey === key) return
    if (ready && ready.asked === key) { const built = ready; ready = undefined; install(built); return }
    if (!liveKey || liveSize !== `${width}:${height}`) {
      events.preparing(); liveKey = ''; queue = []
      const built = await build(width, height, size, failed)
      if (built && !stopped) install(built); else built?.textures.forEach(t => t.destroy())
      return
    }
    // One at a time, and only for a size that has stood still: dragging the window passes a new size every frame, and
    // a full set of textures and pipelines for each of them at once is how the graphics memory ran out.
    if (wanted !== key) { wanted = key; wantedSince = performance.now() }
    if (building || performance.now() - wantedSince < RESIZE_SETTLE_MS) return
    building = key
    ready?.textures.forEach(t => t.destroy()); ready = undefined
    void build(width, height, size, failed).then(built => {
      if (building === key) building = undefined
      if (!built) return
      if (stopped) { built.textures.forEach(t => t.destroy()); return }
      ready?.textures.forEach(t => t.destroy()); ready = built
    }).catch(error => { if (building === key) building = undefined; fail(error) })
  }

  /** A new frame of the stream: the picture between it and the one before is worked out, and both get their time on screen. */
  const draw = async (now: number, metadata: VideoFrameCallbackMetadata): Promise<void> => {
    if (stopped || !device) return
    const gpu = device
    await rebuild()
    if (stopped) return
    if (!liveKey || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) { next(); return }
    current = 1 - current
    gpu.queue.copyExternalImageToTexture({ source: video }, { texture: frames[current] }, [video.videoWidth, video.videoHeight])
    copied++
    // How many frames the video put out since the last one caught here: more than one, and a frame was missed (the
    // work took longer than a frame time), so these two are not neighbours and nothing is made between them.
    const presented = previousPresented === undefined ? 1 : Math.max(1, metadata.presentedFrames - previousPresented)
    const step = previousMediaTime === undefined ? undefined : frameStep(previousMediaTime, metadata.mediaTime, presented)
    const measured = clock(step)
    interval = measured.interval
    // Without the stream's frame time nothing is ever checked (about 2 frames a second or fewer, or times that jump
    // about): said after a bounded number of frames, rather than 准备中 for ever with the card working all along.
    if (measured.giveUp) { fail('直播流帧率太低或不稳定，无法补帧'); return }
    const paired = copied >= 2 && presented === 1 && interval !== undefined && previousMediaTime !== undefined && neighbours(previousMediaTime, metadata.mediaTime, interval)
    previousMediaTime = metadata.mediaTime; previousPresented = metadata.presentedFrames
    // What has not been shown by now (the page was busy) and is about to be written over is given up: the picture in
    // between, and any real frame but the last one, which has a place of its own.
    const waiting = queue.filter(item => item.kind === 'frame').pop()
    queue = waiting ? [waiting] : []
    const encoder = gpu.createCommandEncoder()
    prepare[current](encoder)
    if (paired) {
      between[current](encoder); enhanceBetween?.(encoder); enhanceFrame[current]?.(encoder)
      queue.push({ at: now + lag, show: showBetween!, kind: 'between' }, { at: now + lag + interval! / 2, show: showFrame[current], kind: 'frame' })
    } else { enhanceFrame[current]?.(encoder); queue.push({ at: now + lag, show: showFrame[current], kind: 'frame' }) }
    while (queue.length > 6) queue.shift()
    const began = performance.now()
    gpu.queue.submit([encoder.finish()])
    stats.frames++; if (paired) stats.betweens++
    await gpu.queue.onSubmittedWorkDone()
    if (stopped) return
    const took = performance.now() - began
    if (first) { first = false; clearTimeout(initializing); report() }
    slowInARow = took > SLOW_PAIR_MS ? slowInARow + 1 : 0
    if (slowInARow >= SLOW_PAIRS_TO_STOP && !stepDown()) { fail('连续多帧处理过慢'); return }
    // Every frame's work counts against the budget: a card so slow that no two frames in a row are caught makes no
    // pairs at all, and an average of pairs alone would never say so.
    stats.works++; stats.workMs += took
    if (paired) { stats.pairs++; stats.ms += took }
    // Up at once when a pair took longer than allowed for, down slowly: an even rhythm matters more than the last millisecond.
    const wanted = Math.min(took * LAG_MARGIN + 1, (interval ?? 1000 / 30) * LAG_LIMIT)
    lag = wanted > lag ? wanted : lag * 0.98 + wanted * 0.02
    measure()
    next()
  }
  /** Every refresh of the display: the picture whose time has come goes on screen. */
  const tick = (time: number): void => {
    if (stopped) return
    animation = requestAnimationFrame(tick)
    if (lastTick && displaySteps.length < 60) { displaySteps.push(time - lastTick); if (displaySteps.length >= 20) displayInterval = median(displaySteps) }
    lastTick = time
    if (displayInterval !== undefined && interval !== undefined && !displayFastEnough(displayInterval, interval)) {
      fail(`显示器刷新率（约 ${Math.round(1000 / displayInterval)} Hz）过低，无法补帧`); return
    }
    if (!checked && displayInterval !== undefined && interval !== undefined) { checked = true; if (!first) report() }
    if (!device || !queue.length) return
    let due: typeof queue[number] | undefined
    while (queue.length && queue[0].at <= time + (displayInterval ?? 0) / 2) due = queue.shift()
    if (!due) return
    // The canvas takes the size of what it is about to show in the same task as showing it, so it is never seen empty.
    const key = `${outWidth}:${outHeight}`
    if (canvasKey !== key) { canvas.width = outWidth; canvas.height = outHeight; context!.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' }); canvasKey = key }
    const encoder = device.createCommandEncoder()
    due.show(encoder)
    device.queue.submit([encoder.finish()])
    stats.shown++
    events.presented?.(due.kind)
  }
  const measure = (): void => {
    const now = performance.now()
    if (!stats.since) { stats.since = now; stats.pairs = 0; stats.ms = 0; stats.works = 0; stats.workMs = 0; stats.frames = 0; stats.shown = 0; stats.betweens = 0; return }
    if (now - stats.since < STATS_WINDOW_MS) return
    const seconds = (now - stats.since) / 1000
    stats.average = stats.pairs ? stats.ms / stats.pairs : stats.works ? stats.workMs / stats.works : stats.average
    stats.sourceFps = stats.frames / seconds; stats.outputFps = stats.shown / seconds; stats.share = stats.frames ? stats.betweens / stats.frames : undefined
    windowsOver = stats.average !== undefined && interval !== undefined && overBudget(stats.average, interval) ? windowsOver + 1 : 0
    stats.since = now; stats.pairs = 0; stats.ms = 0; stats.works = 0; stats.workMs = 0; stats.frames = 0; stats.shown = 0; stats.betweens = 0
    if (windowsOver >= WINDOWS_TO_STOP) { if (stepDown()) return; fail(plan ? '显卡性能不足，无法实时完成补帧和超分' : '显卡性能不足，无法实时补帧'); return }
    report()
  }
  const start = async (): Promise<void> => {
    if (!navigator.gpu || !video.requestVideoFrameCallback) throw Error('当前设备不支持 WebGPU')
    initializing = setTimeout(() => fail('初始化超时（超过 10 秒）'), 10000)
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter || stopped) { if (!stopped) fail('未检测到可用的 WebGPU 显卡'); return }
    if (adapter.info.isFallbackAdapter) throw Error('仅支持软件渲染，缺少硬件加速')
    const gpu = await adapter.requestDevice()
    if (stopped) { gpu.destroy(); return }
    device = gpu; context = canvas.getContext('webgpu')
    if (!context) throw Error('无法创建画布')
    // A validation or memory error belongs to the plan in use. With 超分 on top that is first its next cheaper plan, built
    // anew with the original picture standing in, as 超分 by itself does (videoEnhancement.ts); without, or at its last, 补帧 ends.
    gpu.addEventListener('uncapturederror', event => {
      event.preventDefault()
      if (stopped || device !== gpu) return
      // What was being made ready beside it goes first: memory may be what ran out.
      if (stepDown()) { ready?.textures.forEach(t => t.destroy()); ready = undefined; liveKey = ''; return }
      fail(event.error?.message ?? '显卡运行出错')
    })
    void gpu.lost.then(() => { if (!stopped) fail('显卡设备丢失') })
    animation = requestAnimationFrame(tick)
    next()
  }
  void start().catch(fail)
  return dispose
}
