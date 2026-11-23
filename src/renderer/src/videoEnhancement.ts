import type { EnhancementMode } from '@shared/player'
import { enhancementSize } from './enhancementPolicy'

const scaleShader = `@group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var dst:texture_storage_2d<rgba16float,write>; @group(0) @binding(2) var smp:sampler;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3<u32>){let size=textureDimensions(dst);if(any(id.xy>=size)){return;}let uv=(vec2<f32>(id.xy)+vec2<f32>(0.5))/vec2<f32>(size);textureStore(dst,id.xy,textureSampleLevel(src,smp,uv,0.0));}`
// AMD FidelityFX CAS, MIT, no-scaling fast coefficient variant, sharpness .3; scaling is a separate pass.
// See third-party/video-enhancement/AMD-CAS-LICENSE.txt.
const casShader = `@group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var dst:texture_storage_2d<rgba16float,write>;
fn load(p:vec2<i32>)->vec3<f32>{let hi=vec2<i32>(textureDimensions(src))-vec2<i32>(1);return textureLoad(src,clamp(p,vec2<i32>(0),hi),0).rgb;}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id:vec3<u32>){let size=textureDimensions(dst);if(any(id.xy>=size)){return;}let p=vec2<i32>(id.xy);let b=load(p+vec2<i32>(0,-1));let d=load(p+vec2<i32>(-1,0));let e=load(p);let f=load(p+vec2<i32>(1,0));let h=load(p+vec2<i32>(0,1));let mn=min(min(min(d,e),f),min(b,h));let mx=max(max(max(d,e),f),max(b,h));let amp=sqrt(clamp(min(mn,vec3<f32>(1.0)-mx)/max(mx,vec3<f32>(0.000001)),vec3<f32>(0),vec3<f32>(1)));let w=amp.g*(-1.0/(8.0-3.0*0.3));let rgb=clamp(((b+d+f+h)*w+e)/(1.0+4.0*w),vec3<f32>(0),vec3<f32>(1));textureStore(dst,id.xy,vec4<f32>(rgb,1.0));}`
const presentShader = `@group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var smp:sampler;
struct V { @builtin(position) position:vec4<f32>, @location(0) uv:vec2<f32> };
@vertex fn vs(@builtin(vertex_index) i:u32)->V {let p=array<vec2<f32>,3>(vec2<f32>(-1,-1),vec2<f32>(3,-1),vec2<f32>(-1,3));var v:V;v.position=vec4<f32>(p[i],0,1);v.uv=vec2<f32>((p[i].x+1)*.5,(1-p[i].y)*.5);return v;}
@fragment fn fs(v:V)->@location(0) vec4<f32>{return vec4<f32>(clamp(textureSample(src,smp,v.uv).rgb,vec3<f32>(0),vec3<f32>(1)),1);}`

type Run = (encoder: GPUCommandEncoder) => void
async function compute(device: GPUDevice, source: GPUTexture, target: GPUTexture, code: string, scale = false): Promise<Run> {
  const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } })
  const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: source.createView() }, { binding: 1, resource: target.createView() }]
  if (scale) entries.push({ binding: 2, resource: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }) })
  const bind = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries })
  return encoder => { const pass = encoder.beginComputePass(); pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.dispatchWorkgroups(Math.ceil(target.width / 8), Math.ceil(target.height / 8)); pass.end() }
}

/** One current decoded frame at a time. No CPU pixel copies, frame queue, decoder replacement or audio processing. */
export function enhanceVideo(video: HTMLVideoElement, canvas: HTMLCanvasElement, mode: Exclude<EnhancementMode, 'off'>, ready: (message?: string) => void, failed: () => void, preparing: () => void): () => void {
  let stopped = false, callback = 0, device: GPUDevice | undefined, context: GPUCanvasContext | null = null
  let textures: GPUTexture[] = [], input: GPUTexture, run: Run, present: Run, signature = '', first = true
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let initializing: ReturnType<typeof setTimeout> | undefined
  const dispose = () => { if (stopped) return; stopped = true; video.cancelVideoFrameCallback(callback); clearTimeout(watchdog); clearTimeout(initializing); textures.forEach(t => t.destroy()); textures = []; context?.unconfigure(); device?.destroy() }
  const fail = (reason: unknown) => {
    if (stopped) return
    console.warn('[video enhancement]', reason)
    dispose()
    failed()
  }
  const next = () => { if (!stopped) callback = video.requestVideoFrameCallback(() => { void draw().catch(fail) }) }
  const rebuild = async () => {
    const width = video.videoWidth, height = video.videoHeight
    const size = enhancementSize(width, height, video.clientWidth, video.clientHeight, devicePixelRatio)
    if (!size || !device || size.width > device.limits.maxTextureDimension2D || size.height > device.limits.maxTextureDimension2D) throw Error('size')
    const key = `${width}:${height}:${size.width}:${size.height}`
    if (signature === key) return
    preparing()
    textures.forEach(t => t.destroy()); textures = []; signature = key
    const gpu = device
    const texture = (w: number, h: number) => { const t = gpu.createTexture({ size: [w, h], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }); textures.push(t); return t }
    input = texture(width, height)
    let output: GPUTexture, message: string | undefined
    if (mode === 'anime' && width * height <= 1920 * 1080 && width * 2 <= gpu.limits.maxTextureDimension2D && height * 2 <= gpu.limits.maxTextureDimension2D) {
      const { CNNx2M } = await import('anime4k-webgpu')
      if (stopped) return
      // The upstream pipeline owns intermediate textures but exposes no dispose method. Track those allocations too.
      const create = gpu.createTexture.bind(gpu)
      gpu.createTexture = descriptor => { const t = create(descriptor); textures.push(t); return t }
      try { const cnn = new CNNx2M({ device: gpu, inputTexture: input }); output = cnn.getOutputTexture(); run = encoder => cnn.pass(encoder) } finally { gpu.createTexture = create }
    } else {
      if (mode === 'anime') message = '当前分辨率使用轻量增强'
      const scaled = texture(size.width, size.height); output = texture(size.width, size.height)
      const scale = await compute(gpu, input, scaled, scaleShader, true), sharpen = await compute(gpu, scaled, output, casShader)
      run = encoder => { scale(encoder); sharpen(encoder) }
    }
    if (stopped) return
    canvas.width = size.width; canvas.height = size.height
    canvas.style.aspectRatio = `${width} / ${height}`
    context!.configure({ device: gpu, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' })
    const shader = gpu.createShaderModule({ code: presentShader })
    const pipeline = await gpu.createRenderPipelineAsync({ layout: 'auto', vertex: { module: shader, entryPoint: 'vs' }, fragment: { module: shader, entryPoint: 'fs', targets: [{ format: navigator.gpu.getPreferredCanvasFormat() }] }, primitive: { topology: 'triangle-list' } })
    const bind = gpu.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: output.createView() }, { binding: 1, resource: gpu.createSampler({ minFilter: 'linear', magFilter: 'linear' }) }] })
    present = encoder => { const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context!.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] }); pass.setPipeline(pipeline); pass.setBindGroup(0, bind); pass.draw(3); pass.end() }
    first = true; firstMessage = message
  }
  let firstMessage: string | undefined
  const draw = async () => {
    if (stopped || !device) return
    await rebuild()
    if (stopped) return
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) { next(); return }
    device.queue.copyExternalImageToTexture({ source: video }, { texture: input }, [video.videoWidth, video.videoHeight])
    const encoder = device.createCommandEncoder(); run(encoder); present(encoder); device.queue.submit([encoder.finish()])
    watchdog = setTimeout(() => fail('GPU submission timed out'), 200)
    await device.queue.onSubmittedWorkDone(); clearTimeout(watchdog)
    if (stopped) return
    if (first) { first = false; clearTimeout(initializing); ready(firstMessage) }
    next()
  }
  initializing = setTimeout(() => fail('First enhanced frame timed out'), 10000)
  void (async () => {
    if (!navigator.gpu || !video.requestVideoFrameCallback) throw Error('WebGPU unavailable')
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (stopped) return
    if (!adapter) throw Error('No WebGPU adapter')
    if (adapter.info.isFallbackAdapter) throw Error('Hardware GPU unavailable')
    const gpu = await adapter.requestDevice()
    if (stopped) { gpu.destroy(); return }
    device = gpu; context = canvas.getContext('webgpu')
    if (!context) throw Error('canvas')
    device.addEventListener('uncapturederror', event => { event.preventDefault(); fail(event.error.message) })
    void device.lost.then(info => fail(info.message))
    next()
  })().catch(fail)
  return dispose
}
