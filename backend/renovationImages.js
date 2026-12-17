// Server-side FLUX text-to-image generation. The browser never sees the API token.
const MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const cache = new Map();
const pending = new Map();
const TTL = 30 * 60 * 1000;

function imageData(buffer) {
  if (buffer.length > 8 * 1024 * 1024 || buffer.length < 12) throw new Error('Invalid image size');
  let mime;
  if (buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) mime = 'image/png';
  else if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) mime = 'image/jpeg';
  else if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') mime = 'image/webp';
  else throw new Error('Unsupported image format');
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

async function fetchImage(prompt) {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (!account || !token) throw new Error('Missing Cloudflare configuration');
  const form = new FormData();
  form.set('prompt', prompt);
  form.set('width', '1024');
  form.set('height', '768');
  // Let fetch set the multipart boundary automatically.
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${MODEL}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok) throw new Error(`Cloudflare HTTP ${response.status}`);
  let buffer;
  if (response.headers.get('content-type')?.startsWith('image/')) {
    buffer = Buffer.from(await response.arrayBuffer());
  } else {
    const body = await response.json();
    if (body.success === false) throw new Error('Cloudflare rejected image generation');
    const base64 = body.result?.image ?? body.image;
    if (typeof base64 !== 'string') throw new Error('No generated image');
    if (base64.length > 12 * 1024 * 1024) throw new Error('Invalid image size');
    buffer = Buffer.from(base64.replace(/^data:image\/(?:png|jpeg|webp);base64,/, ''), 'base64');
  }
  return { image: imageData(buffer), model: 'FLUX.2 Klein 4B' };
}

async function generateConcept(prompt) {
  const fullPrompt = `Photorealistic interior architecture photograph of a completed home renovation, coherent and realistic room proportions, professionally styled but practical, natural materials, no text or watermark. ${prompt}`;
  const hit = cache.get(fullPrompt);
  if (hit && Date.now() - hit.time < TTL) return hit.result;
  if (pending.has(fullPrompt)) return pending.get(fullPrompt);
  const request = fetchImage(fullPrompt).then(result => {
    if (cache.size >= 12) cache.delete(cache.keys().next().value);
    cache.set(fullPrompt, { result, time: Date.now() });
    return result;
  }).finally(() => pending.delete(fullPrompt));
  pending.set(fullPrompt, request);
  return request;
}

module.exports = { generateConcept, imageData };
