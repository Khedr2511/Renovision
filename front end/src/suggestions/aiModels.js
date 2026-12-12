// The two AI models behind Renovision's suggestions. Both are open-source
// Hugging Face models that run inside the browser with Transformers.js
// (ONNX Runtime on WebAssembly). No API key, no server and no paid
// service: the model files are downloaded once from Hugging Face and then
// cached by the browser, and photos never leave the user's device.
//
// 1. CLIP (openai/clip-vit-base-patch32, ONNX export by Xenova)
//    A vision-language model trained on 400 million image-text pairs. We
//    use it for zero-shot image classification: it scores how well a room
//    photo matches text descriptions such as "a scandinavian interior with
//    light wood...". That gives the room's style, how bright it is and how
//    cluttered it is, without training a model of our own.
//
// 2. all-MiniLM-L6-v2 (sentence-transformers, ONNX export by Xenova)
//    A sentence-embedding model. It turns a sentence into a 384-number
//    vector so that sentences with similar meaning get similar vectors. We
//    embed what the user types ("I work from home and need to focus") and
//    every renovation idea, then rank the ideas by cosine similarity. This
//    is semantic search: it matches meaning, not keywords.

import { ideas, photoChecks, styles } from './aiKnowledge.js'

export const modelInfo = {
  vision: {
    id: 'Xenova/clip-vit-base-patch32',
    name: 'CLIP ViT-B/32',
    size: 'about 150 MB',
  },
  text: {
    id: 'Xenova/all-MiniLM-L6-v2',
    name: 'all-MiniLM-L6-v2',
    size: 'about 23 MB',
  },
}

const loaders = {}

function progressReporter(onProgress) {
  const files = new Map()

  return (event) => {
    if (event.status !== 'progress' || !event.total) return
    files.set(event.file, [event.loaded, event.total])

    let loaded = 0
    let total = 0
    for (const [done, size] of files.values()) {
      loaded += done
      total += size
    }

    onProgress?.(Math.round((loaded / total) * 100))
  }
}

function load(task, model, onProgress) {
  const key = `${task}:${model}`

  if (!loaders[key]) {
    loaders[key] = (async () => {
      const { pipeline } = await import('@huggingface/transformers')
      return pipeline(task, model, {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: progressReporter(onProgress),
      })
    })()

    // Allow a retry after a failed download.
    loaders[key].catch(() => {
      delete loaders[key]
    })
  }

  return loaders[key]
}

function softmaxByLabel(results) {
  return Object.fromEntries(results.map((r) => [r.label, r.score]))
}

// Look at a room photo and describe it.
export async function analyzePhoto(file, onProgress) {
  const classify = await load(
    'zero-shot-image-classification',
    modelInfo.vision.id,
    onProgress,
  )
  const { RawImage } = await import('@huggingface/transformers')
  const image = await RawImage.fromBlob(file)
  const options = { hypothesis_template: '{}' }

  const styleNames = Object.keys(styles)
  const styleScores = softmaxByLabel(
    await classify(
      image,
      styleNames.map((name) => styles[name].prompt),
      options,
    ),
  )

  const rankedStyles = styleNames
    .map((name) => ({ name, score: styleScores[styles[name].prompt] ?? 0 }))
    .sort((a, b) => b.score - a.score)

  const check = async (list) => {
    const scores = softmaxByLabel(
      await classify(image, list.map((item) => item.prompt), options),
    )
    const best = [...list].sort(
      (a, b) => (scores[b.prompt] ?? 0) - (scores[a.prompt] ?? 0),
    )[0]
    return { value: best.key, confidence: scores[best.prompt] ?? 0 }
  }

  return {
    styles: rankedStyles,
    style: rankedStyles[0].name,
    lighting: await check(photoChecks.lighting),
    clutter: await check(photoChecks.clutter),
  }
}

let ideaVectors = null

function cosine(a, b) {
  let dot = 0
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i]
  return dot // vectors are already normalised
}

// Rank renovation ideas by how close they are in meaning to the request.
export async function matchIdeas(request, onProgress) {
  const embed = await load(
    'feature-extraction',
    modelInfo.text.id,
    onProgress,
  )
  const vectors = async (texts) =>
    (await embed(texts, { pooling: 'mean', normalize: true })).tolist()

  if (!ideaVectors) {
    ideaVectors = await vectors(ideas.map((idea) => idea.text))
  }

  const [query] = await vectors([request])

  return ideas
    .map((idea, index) => ({
      id: idea.id,
      similarity: cosine(query, ideaVectors[index]),
    }))
    .sort((a, b) => b.similarity - a.similarity)
}
