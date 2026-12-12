import type { EnhancementMode, EnhancementStrength } from '@shared/player'
import { capKey, enhancementDetail, enhancementLadder, enhancementSize, frameInterval, ladderStep, overBudget, recordFailure, HUNG_FRAME_MS, RESIZE_SETTLE_MS, SLOW_FRAME_MS, SLOW_FRAMES_TO_STEP_DOWN, STATS_WINDOW_MS, WINDOWS_TO_STEP_DOWN, type EnhancementPlan, type PlanCap } from './enhancementPolicy'

// Lanczos-2 over the 4x4 texels around each output pixel, held between the lowest and the highest of the four nearest
// so an edge does not ring. Bilinear, which this replaces, softens the picture before the sharpening pass has seen it.
const lanczosShader = `@group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var dst:texture_storage_2d<rgba16float,write>;
fn lanczos(x:f32)->f32{let a=abs(x);if(a<0.0001){return 1.0;}if(a>=2.0){return 0.0;}let p=3.14159265*a;return sin(p)*sin(p*0.5)/(p*p*0.5);}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3<u32>){let size=textureDimensions(dst);if(any(id.xy>=size)){return;}
let srcSize=vec2<f32>(textureDimensions(src));let hi=vec2<i32>(textureDimensions(src))-vec2<i32>(1);
let pos=(vec2<f32>(id.xy)+vec2<f32>(0.5))*srcSize/vec2<f32>(size)-vec2<f32>(0.5);let base=floor(pos);let f=pos-base;let b=vec2<i32>(base);
var sum=vec3<f32>(0.0);var total=0.0;var mn=vec3<f32>(1000000.0);var mx=vec3<f32>(-1000000.0);
for(var j=-1;j<=2;j++){let wy=lanczos(f32(j)-f.y);for(var i=-1;i<=2;i++){let c=textureLoad(src,clamp(b+vec2<i32>(i,j),vec2<i32>(0),hi),0).rgb;let k=lanczos(f32(i)-f.x)*wy;sum+=c*k;total+=k;if(i>=0&&i<=1&&j>=0&&j<=1){mn=min(mn,c);mx=max(mx,c);}}}
textureStore(dst,id.xy,vec4<f32>(clamp(sum/total,mn,mx),1.0));}`
// AMD FidelityFX CAS, MIT, no-scaling fast coefficient variant; scaling is a separate pass.
// See third-party/video-enhancement/AMD-CAS-LICENSE.txt.
const casShader = (sharpness: number): string => `@group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var dst:texture_storage_2d<rgba16float,write>;
fn load(p:vec2<i32>)->vec3<f32>{let hi=vec2<i32>(textureDimensions(src))-vec2<i32>(1);return textureLoad(src,clamp(p,vec2<i32>(0),hi),0).rgb;}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3<u32>){let size=textureDimensions(dst);if(any(id.xy>=size)){return;}let p=vec2<i32>(id.xy);let b=load(p+vec2<i32>(0,-1));let d=load(p+vec2<i32>(-1,0));let e=load(p);let f=load(p+vec2<i32>(1,0));let h=load(p+vec2<i32>(0,1));let mn=min(min(min(d,e),f),min(b,h));let mx=max(max(max(d,e),f),max(b,h));let amp=sqrt(clamp(min(mn,vec3<f32>(1.0)-mx)/max(mx,vec3<f32>(0.000001)),vec3<f32>(0),vec3<f32>(1)));let w=amp.g*(-1.0/(8.0-3.0*${sharpness.toFixed(3)}));let rgb=clamp(((b+d+f+h)*w+e)/(1.0+4.0*w),vec3<f32>(0),vec3<f32>(1));textureStore(dst,id.xy,vec4<f32>(rgb,1.0));}`
const presentShader = `@group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var smp:sampler;
struct V { @builtin(position) position:vec4<f32>, @location(0) uv:vec2<f32> };
@vertex fn vs(@builtin(vertex_index) i:u32)->V {let p=array<vec2<f32>,3>(vec2<f32>(-1,-1),vec2<f32>(3,-1),vec2<f32>(-1,3));var v:V;v.position=vec4<f32>(p[i],0,1);v.uv=vec2<f32>((p[i].x+1)*.5,(1-p[i].y)*.5);return v;}
@fragment fn fs(v:V)->@location(0) vec4<f32>{return vec4<f32>(clamp(textureSample(src,smp,v.uv).rgb,vec3<f32>(0),vec3<f32>(1)),1);}`

type Run = (encoder: GPUCommandEncoder) => void
async function compute(device: GPUDevice, source: GPUTexture, target: GPUTexture, code: string): Promise<Run> {
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } })
  const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: source.createView() }, { binding: 1, resource: target.createView() }] })
  return encoder => { const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(target.width / 8), Math.ceil(target.height / 8)); pass.end() }
}

const workTexture = (gpu: GPUDevice, textures: GPUTexture[], w: number, h: number): GPUTexture => { const t = gpu.createTexture({ size: [w, h], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }); textures.push(t); return t }
/**
 * What a plan does to one picture: from `input` (the picture's own size) to `output`. Every texture made for it is
 * added to `textures`, for whoever asked to destroy. Nothing when `alive` says the asker has gone meanwhile.
 * 补帧 uses the same stage on its own pictures (frameInterpolation.ts).
 */
export async function buildEnhancementStage(gpu: GPUDevice, input: GPUTexture, chosen: EnhancementPlan, textures: GPUTexture[], alive: () => boolean): Promise<{ output: GPUTexture; run: Run } | undefined> {
  let output: GPUTexture, built: Run
  if (chosen.kind === 'anime') {
    const { ClampHighlights, CNNM, CNNSoftM, CNNVL, CNNx2M } = await import('anime4k-webgpu')
    if (!alive()) return undefined
    const Restore = chosen.restore === 'vl' ? CNNVL : chosen.restore === 'soft' ? CNNSoftM : CNNM
    // The upstream pipelines own their intermediate textures but expose no dispose method. Track those allocations too.
    const create = gpu.createTexture.bind(gpu)
    gpu.createTexture = descriptor => { const t = create(descriptor); textures.push(t); return t }
    try {
      const passes: { pass(encoder: GPUCommandEncoder): void; getOutputTexture(): GPUTexture }[] = []
      let current = input
      const add = (pipeline: typeof passes[number]): void => { passes.push(pipeline); current = pipeline.getOutputTexture() }
      // The order of Anime4K's own presets: tame the highlights the 2x network would ring on, restore, then enlarge.
      if (chosen.upscale) add(new ClampHighlights({ device: gpu, inputTexture: current }))
      add(new Restore({ device: gpu, inputTexture: current }))
      if (chosen.upscale) add(new CNNx2M({ device: gpu, inputTexture: current }))
      output = current
      built = encoder => { for (const pipeline of passes) pipeline.pass(encoder) }
    } finally { gpu.createTexture = create }
  } else {
    output = workTexture(gpu, textures, chosen.width, chosen.height)
    const scaled = chosen.upscale ? workTexture(gpu, textures, chosen.width, chosen.height) : undefined
    const scale = scaled ? await compute(gpu, input, scaled, lanczosShader) : undefined
    const sharpen = await compute(gpu, scaled ?? input, output, casShader(chosen.sharpness))
    built = encoder => { scale?.(encoder); sharpen(encoder) }
  }
  return alive() ? { output, run: built } : undefined
}

export interface EnhancementEvents {
  /** The picture is being enhanced. Called again whenever what is done, or what it costs, has changed. */
  active(state: { label: string; detail: string; steppedDown: boolean; averageMs?: number }): void
  /** Being set up (again): the original picture shows meanwhile. */
  preparing(): void
  /** Given up for good: the original picture shows. `reason` is for the hover text. */
  failed(reason: string): void
}

/**
 * One current decoded frame at a time. No CPU pixel copies, frame queue, decoder replacement or audio processing.
 *
 * A frame whose work takes too long is simply late, and the next one is taken when it is done, so a hitch costs frames
 * and nothing else. Only hitches in a row, or an average cost above the time between two frames, step down to the next
 * cheaper plan (enhancementPolicy.ts). A lost graphics device is set up again, twice at most.
 */
const reasons: Record<string, string> = { size: '画面尺寸超出了支持的范围', canvas: '无法创建画布' }

export function enhanceVideo(video: HTMLVideoElement, canvas: HTMLCanvasElement, mode: Exclude<EnhancementMode, 'off'>, strength: EnhancementStrength, events: EnhancementEvents): () => void {
  let stopped = false, callback = 0, device: GPUDevice | undefined, context: GPUCanvasContext | null = null
  let textures: GPUTexture[] = [], input: GPUTexture, run: Run, present: Run, signature = '', first = true
  let hung: ReturnType<typeof setTimeout> | undefined
  /** The size of the picture the running plan was made for, what is being made ready beside it, and what is ready to take its place. */
  let liveSource = '', building: string | undefined, ready: Built | undefined
  let initializing: ReturnType<typeof setTimeout> | undefined
  /** The plans that proved too much (see `PlanCap`), what is running now, and whether that is less than was asked for. */
  const failed: PlanCap[] = []
  let plan: EnhancementPlan | undefined, lastPlan = false, stepped = false
  /** The size of the window last asked for, and since when: built for once it stands still. */
  let wanted = '', wantedSince = 0
  let slowInARow = 0, windowsOver = 0, restarts = 0
  const stats = { since: 0, frames: 0, ms: 0, presented: 0, interval: 1000 / 30, average: undefined as number | undefined }
  const release = (): void => { video.cancelVideoFrameCallback(callback); clearTimeout(hung); clearTimeout(initializing); textures.forEach(t => t.destroy()); textures = []; signature = ''; ready?.textures.forEach(t => t.destroy()); ready = undefined; building = undefined; try { context?.unconfigure() } catch { /* the device went first */ } device?.destroy(); device = undefined }
  const dispose = (): void => { if (stopped) return; stopped = true; release() }
  const fail = (reason: unknown = '显卡处理出错'): void => { if (!stopped) { dispose(); events.failed(reason instanceof Error ? reasons[reason.message] ?? reason.message : String(reason)) } }
  const report = (): void => { if (plan) events.active({ label: plan.label, steppedDown: stepped, averageMs: stats.average,
    detail: enhancementDetail(plan, video.videoWidth, video.videoHeight, stats.average, stats.interval, stepped, lastPlan && windowsOver >= WINDOWS_TO_STEP_DOWN) }) }
  /**
   * The next cheaper plan; false when there is none. Counted once for the running plan: slow frames that pass before
   * the cheaper one is in place are the same step (see `recordFailure`).
   * `broken`: the running plan cannot go on meanwhile (an error), so the original picture stands in until the next one is there.
   */
  const stepDown = (broken = false): boolean => { if (lastPlan || !plan) return false; recordFailure(failed, plan); if (broken) signature = ''; slowInARow = 0; windowsOver = 0; stats.since = 0; stats.average = undefined; return true }
  /** The graphics device is gone or stuck: once or twice that is worth setting up again, more often it is not. */
  const restart = (): void => {
    if (stopped) return
    if (++restarts > 2) { fail('显卡设备多次丢失或没有响应'); return }
    release(); events.preparing()
    initializing = setTimeout(() => { void start().catch(error => fail(error)) }, 500)
  }
  const next = (): void => { if (!stopped) callback = video.requestVideoFrameCallback((_now, metadata) => { void draw(metadata).catch(problem) }) }
  /** An error while building or drawing: usually this plan's size or shaders, so the cheaper one is tried before giving up. */
  const problem = (error?: unknown): void => { if (stopped) return; if (stepDown(true)) next(); else fail(error) }
  interface Built { asked: string; gpu: GPUDevice; source: string; stepped: boolean; textures: GPUTexture[]; input: GPUTexture; run: Run; present: Run; plan: EnhancementPlan; lastPlan: boolean }
  const keyOf = (width: number, height: number, size: { width: number; height: number }, within: readonly PlanCap[]): string => `${width}:${height}:${size.width}:${size.height}:${capKey(within)}`
  /** One plan for one size of picture, made beside whatever is running: nothing on screen changes until it is put in place. */
  const build = async (gpu: GPUDevice, width: number, height: number, size: { width: number; height: number }, within: readonly PlanCap[]): Promise<Built | undefined> => {
    within = [...within]
    const asked = keyOf(width, height, size, within), made: GPUTexture[] = []
    const alive = (): boolean => !stopped && device === gpu
    const gone = (): undefined => { made.forEach(t => t.destroy()); return undefined }
    const ladder = enhancementLadder(mode, strength, width, height, size)
    const step = ladderStep(ladder, within)
    const chosen = ladder[step]
    const source = gpu.createTexture({ size: [width, height], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }); made.push(source)
    const stage = await buildEnhancementStage(gpu, source, chosen, made, alive)
    if (!stage) return gone()
    const shader = gpu.createShaderModule({ code: presentShader })
    const pipeline = await gpu.createRenderPipelineAsync({ layout: 'auto', vertex: { module: shader, entryPoint: 'vs' }, fragment: { module: shader, entryPoint: 'fs', targets: [{ format: navigator.gpu.getPreferredCanvasFormat() }] }, primitive: { topology: 'triangle-list' } })
    if (!alive()) return gone()
    const bind = gpu.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: stage.output.createView() }, { binding: 1, resource: gpu.createSampler({ minFilter: 'linear', magFilter: 'linear' }) }] })
    const show: Run = encoder => { const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context!.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] }); pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(3); pass.end() }
    return { asked, gpu, source: `${width}:${height}`, stepped: step > 0, textures: made, input: source, run: stage.run, present: show, plan: chosen, lastPlan: step === ladder.length - 1 }
  }
  /** Put in place within one task, followed at once by a frame drawn with it, so the canvas is never seen empty. */
  const install = (built: Built, width: number, height: number): void => {
    textures.forEach(t => t.destroy()); textures = built.textures
    ;({ input, run, present, plan, lastPlan } = built)
    stepped = built.stepped; signature = built.asked; liveSource = built.source
    if (canvas.width !== built.plan.width || canvas.height !== built.plan.height) { canvas.width = built.plan.width; canvas.height = built.plan.height }
    canvas.style.aspectRatio = `${width} / ${height}`
    context!.configure({ device: built.gpu, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' })
    first = true; stats.since = 0; stats.average = undefined
  }
  /**
   * The first time, after an error, and when the stream's own size changes, there is nothing to show meanwhile and the
   * original picture stands in. A step down for being too slow, or a new size of the window, is made ready beside the
   * plan that runs and swapped in between two frames: going through the original picture for that moment showed as a flash.
   */
  const rebuild = async (): Promise<void> => {
    const width = video.videoWidth, height = video.videoHeight
    const size = enhancementSize(width, height, video.clientWidth, video.clientHeight, devicePixelRatio)
    if (!size || !device || size.width > device.limits.maxTextureDimension2D || size.height > device.limits.maxTextureDimension2D) throw Error('size')
    const key = keyOf(width, height, size, failed), gpu = device
    if (signature === key) return
    if (ready && ready.gpu === gpu && ready.asked === key) { const built = ready; ready = undefined; install(built, width, height); return }
    if (!signature || liveSource !== `${width}:${height}`) {
      events.preparing(); signature = ''
      const built = await build(gpu, width, height, size, failed)
      if (built && !stopped && device === gpu) install(built, width, height); else built?.textures.forEach(t => t.destroy())
      return
    }
    // One at a time, and only for a size that has stood still: dragging the window passes a new size every frame, and
    // a full set of textures and pipelines for each of them at once is how the graphics memory ran out.
    if (wanted !== key) { wanted = key; wantedSince = performance.now() }
    if (building || performance.now() - wantedSince < RESIZE_SETTLE_MS) return
    building = key
    ready?.textures.forEach(t => t.destroy()); ready = undefined
    void build(gpu, width, height, size, failed).then(built => {
      if (building === key) building = undefined
      if (!built) return
      if (stopped || device !== gpu) { built.textures.forEach(t => t.destroy()); return }
      ready?.textures.forEach(t => t.destroy()); ready = built
    }).catch(error => { if (building === key) building = undefined; problem(error) })
  }
  const draw = async (metadata?: VideoFrameCallbackMetadata): Promise<void> => {
    if (stopped || !device) return
    const gpu = device
    await rebuild()
    if (stopped || device !== gpu) return
    if (!signature || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) { next(); return }
    gpu.queue.copyExternalImageToTexture({ source: video }, { texture: input }, [video.videoWidth, video.videoHeight])
    const encoder = gpu.createCommandEncoder(); run(encoder); present(encoder)
    const began = performance.now()
    gpu.queue.submit([encoder.finish()])
    hung = setTimeout(restart, HUNG_FRAME_MS)
    await gpu.queue.onSubmittedWorkDone(); clearTimeout(hung)
    if (stopped || device !== gpu) return
    const took = performance.now() - began
    if (first) { first = false; clearTimeout(initializing); report() }
    // A hitch gives up frames, not the enhancement; several in a row are this plan being too much.
    slowInARow = took > SLOW_FRAME_MS ? slowInARow + 1 : 0
    if (slowInARow >= SLOW_FRAMES_TO_STEP_DOWN && !stepDown()) { fail('连续多帧处理过慢'); return }
    measure(took, metadata)
    next()
  }
  /** Averages the cost over a window, says so, and steps down when it stays above the time between two frames. */
  const measure = (took: number, metadata?: VideoFrameCallbackMetadata): void => {
    const now = performance.now(), presented = metadata?.presentedFrames ?? 0
    if (!stats.since) { stats.since = now; stats.frames = 0; stats.ms = 0; stats.presented = presented; return }
    stats.frames++; stats.ms += took
    if (now - stats.since < STATS_WINDOW_MS) return
    stats.average = stats.ms / stats.frames
    stats.interval = frameInterval(presented - stats.presented, now - stats.since)
    windowsOver = overBudget(stats.average, stats.interval) ? windowsOver + 1 : 0
    stats.since = now; stats.frames = 0; stats.ms = 0; stats.presented = presented
    if (windowsOver >= WINDOWS_TO_STEP_DOWN && stepDown()) return
    report()
  }
  const start = async (): Promise<void> => {
    if (!navigator.gpu || !video.requestVideoFrameCallback) throw Error('这台电脑的图形环境不支持 WebGPU')
    clearTimeout(initializing)
    initializing = setTimeout(() => fail('准备超过 10 秒没有完成'), 10000)
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter || stopped) { if (!stopped) fail('没有可用的显卡（WebGPU 没有返回适配器）'); return }
    if (adapter.info.isFallbackAdapter) throw Error('只有软件渲染可用，没有硬件显卡加速')
    const gpu = await adapter.requestDevice()
    if (stopped) { gpu.destroy(); return }
    device = gpu; context = canvas.getContext('webgpu')
    if (!context) throw Error('canvas')
    // A validation or memory error belongs to the plan in use; a lost device to the card or its driver.
    gpu.addEventListener('uncapturederror', event => { event.preventDefault(); if (device === gpu && !stopped && !stepDown(true)) fail(event.error?.message ?? '显卡报告了错误') })
    void gpu.lost.then(() => { if (!stopped && device === gpu) restart() })
    next()
  }
  void start().catch(error => fail(error))
  return dispose
}
