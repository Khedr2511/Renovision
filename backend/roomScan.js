// Photo-to-room scanning.
// Room photos go to a vision AI model, which describes the room as
// structured JSON. The JSON is checked here and sent to the Room Designer,
// where it becomes an editable 3D room.

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const Anthropic = require('@anthropic-ai/sdk');

const { requireUser, allowedOrigins } = require('./auth');

const WALL_HEIGHT = 2.7;
const MAX_PHOTOS = 4;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

// Keep these lists in step with floorCatalog, wallCatalog and models in
// "front end/src/RoomDesigner.jsx".
const floorCatalog = {
  'Living room': ['Sofa', 'Armchair', 'Coffee table', 'Side table', 'TV stand', 'Sideboard', 'Bookshelf', 'Ottoman', 'Floor lamp', 'Plant', 'Rug'],
  Bedroom: ['Bed', 'Single bed', 'Nightstand', 'Wardrobe', 'Dresser', 'Desk', 'Office chair', 'Armchair', 'Bench', 'Floor lamp', 'Plant', 'Rug'],
  Kitchen: ['Dining table', 'Dining chair', 'Bar stool', 'Kitchen island', 'Cabinet', 'Kitchen sink', 'Stove', 'Dishwasher', 'Fridge', 'Plant'],
  Bathroom: ['Vanity', 'Toilet', 'Bathtub', 'Shower tray', 'Storage cabinet', 'Washing machine', 'Laundry basket', 'Plant'],
  Office: ['Desk', 'Office chair', 'Bookshelf', 'Filing cabinet', 'Armchair', 'Side table', 'Floor lamp', 'Plant', 'Rug'],
};

// Doors, windows and curtains can go on the walls of every room type.
const openings = ['Door', 'Window', 'Large window', 'Curtains'];

const wallCatalog = {
  'Living room': [...openings, 'Wall shelf', 'Wall TV', 'Picture frame', 'Wall clock', 'Wall light'],
  Bedroom: [...openings, 'Wall shelf', 'Mirror', 'Picture frame', 'Wall light', 'Coat rack'],
  Kitchen: [...openings, 'Wall cabinet', 'Wall shelf', 'Wall clock', 'Coat rack'],
  Bathroom: [...openings, 'Wall cabinet', 'Mirror', 'Towel rack', 'Wall shelf'],
  Office: [...openings, 'Wall shelf', 'Whiteboard', 'Picture frame', 'Wall clock', 'Wall light'],
};

const roomTypes = Object.keys(floorCatalog);

function buildPrompt({ roomHint, knownLength }) {
  const catalogText = roomTypes
    .map((type) =>
      `- ${type}: floor items [${floorCatalog[type].join(', ')}]; ` +
      `wall items [${wallCatalog[type].join(', ')}]`
    )
    .join('\n');

  return `You are the room-scanning step of Renovision, a home renovation app.
The images are photos of ONE room taken by its owner, possibly from different corners.
Reconstruct the room as a simple rectangular 3D model.

Coordinate system (metres):
- The room is a rectangle centred on (0, 0). "length" runs along x, "width" runs along z.
- There are four walls: "back" at z = -width/2, "front" at z = +width/2, "left" at x = -length/2, "right" at x = +length/2.
- Choose the back wall to be the wall most visible in the first photo. Looking at the back wall, "left" is on your left and "right" on your right; "front" is behind you.
- x and z of a floor item are the position of its centre. angle is its rotation in degrees (0, 90, 180 or 270); at 0 the item faces +z (away from the back wall).
- Wall items hang on one of the four walls. For them, x (back and front walls) or z (left and right walls) is the position along the wall, and y is the height of the bottom edge above the floor.
- Ceiling height is about ${WALL_HEIGHT} m.

Allowed room types and items:
${catalogText}

Rules:
- roomType must be one of: ${roomTypes.join(', ')}.${roomHint ? `\n- The owner says this is a ${roomHint}.` : ''}
- Only use item names from the lists for the chosen roomType. Map what you see to the closest item (a bed-side table is a "Nightstand"). Skip things that fit no item.
- Estimate length and width from the size of standard objects (doors are about 0.9 m wide and 2.0 m tall, beds, worktops at 0.9 m, tiles).${knownLength ? `\n- The owner measured the longer floor side as ${knownLength} m. Use it for the longer of length and width.` : ''}
- Always look for doors and windows. A "Door" has y = 0. A "Window" (up to about 1.3 m wide) usually has its sill at y = 0.8 to 1.0; use "Large window" for wider windows or glass doors to a balcony (y about 0.1 to 0.7). Add "Curtains" over a window when you see them.
- wallColor is the main wall colour as a #rrggbb hex. floorMaterial is a short phrase such as "light oak laminate".
- confidence is "low", "medium" or "high".
- notes: 1 to 3 short sentences on what you saw and what you were unsure about.

Reply with JSON only, no markdown, in exactly this shape:
{"roomType":"Bedroom","length":4.2,"width":3.5,"wallColor":"#e8e2d6","floorMaterial":"light oak laminate","confidence":"medium","notes":"...","items":[{"name":"Bed","wall":null,"x":0.3,"y":0,"z":-0.7,"angle":0},{"name":"Window","wall":"back","x":-1.0,"y":0.9,"z":0,"angle":0},{"name":"Door","wall":"left","x":0,"y":0,"z":1.1,"angle":0}]}`;
}

// ---------------------------------------------------------------------------
// AI providers. Pick one with AI_PROVIDER in backend/.env:
//   gemini - Google Gemini vision, free tier (needs GEMINI_API_KEY)
//   claude - Claude vision (needs ANTHROPIC_API_KEY)
//   demo   - fixed sample room, no key needed (for offline demos)

async function askGemini(prompt, photos) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw configError('Add GEMINI_API_KEY to backend/.env.');

  const model = process.env.GEMINI_MODEL || 'gemini-flash-latest';

  let response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              ...photos.map((photo) => ({
                inline_data: { mime_type: photo.mimeType, data: photo.data },
              })),
              { text: prompt },
            ],
          }],
          generationConfig: {
            responseMimeType: 'application/json',
          },
        }),
        signal: AbortSignal.timeout(120_000),
      }
    );
  } catch (error) {
    throw providerError(`Could not reach Gemini: ${error.message}`);
  }

  const body = await response.json().catch(() => ({}));

  if (!response.ok) {
    const detail = `Gemini returned ${response.status}: ${body.error?.message || 'unknown error'}`;

    if (response.status === 400 && /api key/i.test(detail)) {
      throw configError(detail);
    }
    if (response.status === 401 || response.status === 403) {
      throw configError(detail);
    }
    if (response.status === 404) {
      throw configError(`${detail} (check GEMINI_MODEL)`);
    }
    if (response.status === 429) {
      throw providerError(detail, 'The free AI limit was reached. Please wait a minute and try again.');
    }
    throw providerError(detail);
  }

  const candidate = body.candidates?.[0];
  const text = candidate?.content?.parts
    ?.map((part) => part.text || '')
    .join('') || '';

  if (!text) {
    throw providerError(
      `Gemini returned no text (finishReason: ${candidate?.finishReason || body.promptFeedback?.blockReason || 'unknown'}).`,
      'These photos could not be analysed. Try different photos of the room.'
    );
  }

  return text;
}

let anthropicClient = null;

function getAnthropic() {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw configError('Add ANTHROPIC_API_KEY to backend/.env.');
  }
  if (!anthropicClient) {
    // Reads ANTHROPIC_API_KEY from the environment.
    anthropicClient = new Anthropic({ timeout: 120_000 });
  }
  return anthropicClient;
}

async function askClaude(prompt, photos) {
  const client = getAnthropic();

  let response;
  try {
    response = await client.beta.messages.create({
      model: process.env.CLAUDE_MODEL || 'claude-opus-5-5',
      max_tokens: 16000,
      output_config: { effort: 'medium' },
      // If a request is declined, the API retries it on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{
        role: 'user',
        content: [
          ...photos.map((photo) => ({
            type: 'image',
            source: { type: 'base64', media_type: photo.mimeType, data: photo.data },
          })),
          { type: 'text', text: prompt },
        ],
      }],
    });
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw configError(`Claude rejected the API key: ${error.message}`);
    }
    if (error instanceof Anthropic.RateLimitError) {
      throw providerError(`Claude rate limit: ${error.message}`, 'The AI service is busy. Please try again in a minute.');
    }
    if (error instanceof Anthropic.APIError) {
      throw providerError(`Claude API error ${error.status}: ${error.message}`);
    }
    throw error;
  }

  if (response.stop_reason === 'refusal') {
    throw providerError('Claude declined to analyse the photos.', 'These photos could not be analysed. Try different photos of the room.');
  }

  return response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

// Offline demo: lets the whole flow run without an API key.
async function askDemo(prompt, photos) {
  return JSON.stringify({
    roomType: 'Bedroom',
    length: 4.2,
    width: 3.6,
    wallColor: '#e6ded3',
    floorMaterial: 'light oak laminate',
    confidence: 'low',
    notes: `Demo mode: this room was not read from your ${photos.length} photo(s). Set AI_PROVIDER=gemini or claude for a real scan.`,
    items: [
      { name: 'Bed', wall: null, x: 0.4, y: 0, z: -0.75, angle: 0 },
      { name: 'Nightstand', wall: null, x: 1.45, y: 0, z: -1.55, angle: 0 },
      { name: 'Wardrobe', wall: null, x: -1.75, y: 0, z: 0.6, angle: 90 },
      { name: 'Desk', wall: null, x: 0.5, y: 0, z: 1.45, angle: 180 },
      { name: 'Large window', wall: 'front', x: -0.6, y: 0.6, z: 0, angle: 0 },
      { name: 'Rug', wall: null, x: 0.3, y: 0, z: 0.8, angle: 0 },
      { name: 'Picture frame', wall: 'back', x: 0.4, y: 1.35, z: 0, angle: 0 },
      { name: 'Window', wall: 'back', x: -1.0, y: 0.9, z: 0, angle: 0 },
      { name: 'Curtains', wall: 'back', x: -1.0, y: 0.25, z: 0, angle: 0 },
      { name: 'Door', wall: 'right', x: 0, y: 0, z: 0.9, angle: 0 },
    ],
  });
}

const providers = {
  gemini: askGemini,
  claude: askClaude,
  demo: askDemo,
};

function configError(message) {
  const error = new Error(message);
  error.publicMessage = 'Photo scanning is not set up on the server yet.';
  error.status = 503;
  return error;
}

function providerError(message, publicMessage) {
  const error = new Error(message);
  error.publicMessage = publicMessage || 'The AI service could not read the photos. Please try again.';
  error.status = 502;
  return error;
}

// ---------------------------------------------------------------------------
// Validation of the AI answer. Never trust model output as-is.

function parseJson(text) {
  const cleaned = String(text)
    .replace(/^```(?:json)?/i, '')
    .replace(/```\s*$/, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');

  if (start === -1 || end <= start) return null;

  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function sanitizeScan(raw, { roomHint, knownLength }) {
  if (!raw || typeof raw !== 'object') return null;

  let roomType = roomTypes.find(
    (type) => type.toLowerCase() === String(raw.roomType || '').toLowerCase()
  );
  if (roomHint) roomType = roomHint;
  if (!roomType) roomType = 'Living room';

  let length = Number(raw.length);
  let width = Number(raw.width);
  if (!Number.isFinite(length)) length = 4;
  if (!Number.isFinite(width)) width = 3.5;

  // Scale everything so the longer side matches the owner's measurement.
  let scale = 1;
  if (knownLength && length > 0 && width > 0) {
    scale = knownLength / Math.max(length, width);
    length *= scale;
    width *= scale;
  }

  length = round(clamp(length, 1.5, 15));
  width = round(clamp(width, 1.5, 15));

  const wallColor = /^#[0-9a-f]{6}$/i.test(raw.wallColor)
    ? raw.wallColor.toLowerCase()
    : '#e5e9ee';

  const items = [];
  const rawItems = Array.isArray(raw.items) ? raw.items.slice(0, 30) : [];

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;

    const wall = ['back', 'left', 'front', 'right'].includes(item.wall) ? item.wall : null;
    const allowed = wall ? wallCatalog[roomType] : floorCatalog[roomType];
    const name = allowed.find(
      (entry) => entry.toLowerCase() === String(item.name || '').toLowerCase()
    );
    if (!name) continue;

    const x = Number(item.x);
    const y = Number(item.y);
    const z = Number(item.z);
    const angle = Number(item.angle);

    items.push({
      name,
      wall,
      x: round(clamp(Number.isFinite(x) ? x * scale : 0, -length / 2, length / 2)),
      y: round(clamp(Number.isFinite(y) ? y : 1.2, 0, WALL_HEIGHT)),
      z: round(clamp(Number.isFinite(z) ? z * scale : 0, -width / 2, width / 2)),
      angle: Number.isFinite(angle) ? ((Math.round(angle / 90) * 90) % 360 + 360) % 360 : 0,
    });
  }

  const confidence = ['low', 'medium', 'high'].includes(raw.confidence)
    ? raw.confidence
    : 'medium';

  return {
    roomType,
    room: { length, width },
    wallColor,
    floorMaterial: typeof raw.floorMaterial === 'string' ? raw.floorMaterial.slice(0, 80) : '',
    confidence,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 600) : '',
    items,
  };
}

function readPhotos(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_PHOTOS) {
    return null;
  }

  const photos = [];

  for (const value of input) {
    const match = typeof value === 'string' &&
      /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
    if (!match) return null;

    const bytes = Math.floor(match[2].length * 3 / 4);
    if (bytes > MAX_PHOTO_BYTES) return null;

    photos.push({ mimeType: match[1], data: match[2] });
  }

  return photos;
}

// ---------------------------------------------------------------------------
// Route

const scanRouter = express.Router();

scanRouter.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).json({ error: 'This website origin is not allowed.' });
  }
  next();
});

const scanLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many scans. Try again in an hour.' },
});

scanRouter.post(
  '/',
  express.json({ limit: `${MAX_PHOTOS * 6}mb` }),
  requireUser,
  scanLimiter,
  async (req, res, next) => {
    const photos = readPhotos(req.body?.photos);

    if (!photos) {
      return res.status(400).json({
        error: `Send 1 to ${MAX_PHOTOS} JPEG, PNG or WebP photos, each under 4 MB.`,
      });
    }

    const roomHint = roomTypes.includes(req.body.roomType) ? req.body.roomType : null;

    const knownLengthValue = Number(req.body.knownLength);
    const knownLength = Number.isFinite(knownLengthValue) &&
      knownLengthValue >= 1 && knownLengthValue <= 15
      ? knownLengthValue
      : null;

    const providerName = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
    const ask = providers[providerName];

    if (!ask) {
      return next(configError(`Unknown AI_PROVIDER "${providerName}".`));
    }

    try {
      const text = await ask(buildPrompt({ roomHint, knownLength }), photos);
      const scan = sanitizeScan(parseJson(text), { roomHint, knownLength });

      if (!scan) {
        throw providerError('The AI answer was not valid room JSON.');
      }

      res.json({ scan, provider: providerName });
    } catch (error) {
      next(error);
    }
  }
);

// eslint-disable-next-line no-unused-vars
scanRouter.use((error, req, res, next) => {
  if (error.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The photos are too large. Try fewer or smaller photos.' });
  }

  console.error('Room scan failed:', error.message);

  res.status(error.status || 500).json({
    error: error.publicMessage || 'The room scan failed. Please try again.',
  });
});

module.exports = { scanRouter, sanitizeScan, parseJson };
