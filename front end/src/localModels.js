// Open-source AI models that run inside the browser with transformers.js.
// Nothing is sent to a server: the model files download once from
// Hugging Face, the browser caches them, and all processing happens on the
// user's device (WebGPU when available, otherwise WebAssembly).

// Depth Anything V2 (small): estimates how far away every pixel is.
export const depthModelId = 'onnx-community/depth-anything-v2-small'

// SegFormer-B2 fine-tuned on ADE20K (150 indoor and outdoor classes such as
// wall, floor, bed, sofa, door, windowpane, curtain). It labels every pixel.
export const segmenterModelId = 'Xenova/segformer-b2-finetuned-ade-512-512'
// Smaller backup (SegFormer-B0) if the B2 model cannot load.
export const smallSegmenterModelId = 'Xenova/segformer-b0-finetuned-ade-512-512'

// How each model is loaded, in order of preference. If an attempt fails to
// load or to run, the next one is tried. Full-precision (fp32) files are
// used on WebAssembly because some quantized files use operators that the
// browser runtime does not support. Download sizes: SegFormer-B2 110 MB,
// SegFormer-B0 15 MB, Depth Anything V2 small 99 MB.
const modelSetups = {
  'depth-estimation': [
    { modelId: depthModelId, device: 'webgpu', dtype: 'fp32' },
    { modelId: depthModelId, device: 'wasm', dtype: 'fp32' },
  ],
  'image-segmentation': [
    { modelId: segmenterModelId, device: 'wasm', dtype: 'fp32' },
    { modelId: smallSegmenterModelId, device: 'wasm', dtype: 'fp32' },
  ],
}

const loaders = new Map()
const progressListeners = new Set()

// Report download progress (0-100) of whichever model is loading.
export function onModelProgress(listener) {
  progressListeners.add(listener)
  return () => progressListeners.delete(listener)
}

function describe(error) {
  return error instanceof Error ? error.message : String(error)
}

function loadAttempt(task, attempt) {
  const { modelId } = attempt
  const key = `${task}:${modelId}:${attempt.device}:${attempt.dtype}`

  if (!loaders.has(key)) {
    const promise = (async () => {
      const { pipeline } = await import('@huggingface/transformers')

      return pipeline(task, modelId, {
        device: attempt.device,
        dtype: attempt.dtype,
        progress_callback: (event) => {
          if (event.status === 'progress' && event.total) {
            const value = Math.round((event.loaded / event.total) * 100)
            progressListeners.forEach((listener) => listener(value, modelId))
          }
        },
      })
    })()

    promise.catch(() => loaders.delete(key))
    loaders.set(key, promise)
  }

  return loaders.get(key)
}

// Returns a function that runs the model, trying each device in turn until
// one both loads and runs. Errors name the model and every failed attempt.
function modelRunner(task) {
  const usable = modelSetups[task].filter(
    (attempt) => attempt.device !== 'webgpu' || navigator.gpu,
  )

  return async (...args) => {
    const failures = []

    for (const attempt of usable) {
      try {
        const model = await loadAttempt(task, attempt)
        return await model(...args)
      } catch (error) {
        console.warn(`${attempt.modelId} failed on ${attempt.device}/${attempt.dtype}:`, error)
        failures.push(`${attempt.modelId} on ${attempt.device}: ${describe(error)}`)
      }
    }

    throw new Error(`The ${task} model could not run (${failures.join('; ')})`)
  }
}

export function loadDepthEstimator() {
  return Promise.resolve(modelRunner('depth-estimation'))
}

export function loadSegmenter() {
  return Promise.resolve(modelRunner('image-segmentation'))
}

// Draw a photo file onto a canvas no larger than maxSide pixels.
export async function photoToCanvas(file, maxSide) {
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
  })

  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')

  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  return canvas
}
