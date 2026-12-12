// What the AI models can recognise, and what Renovision does with it.
//
// - `styles` are the interior styles the CLIP image model chooses between
//   when it looks at a room photo. Each style has the prompt CLIP compares
//   the photo with, a wall palette and the pieces that give the look.
// - `ideas` are renovation ideas. The sentence-embedding model compares the
//   user's own words ("I want a cosy corner to read") with each idea's
//   description and suggests the closest ones.

export const styles = {
  Modern: {
    prompt: 'a modern interior with clean lines, sleek furniture and neutral colours',
    note: 'Modern rooms use clean lines, neutral walls and a few bold accents.',
    palette: [
      { name: 'Gallery white', hex: '#eceae6' },
      { name: 'Concrete grey', hex: '#cfd0cf' },
      { name: 'Soft charcoal', hex: '#8e9296' },
    ],
    pieces: ['Wall TV', 'Floor lamp', 'Rug', 'Picture frame'],
  },
  Scandinavian: {
    prompt: 'a scandinavian interior with light wood, white walls, plants and cosy textiles',
    note: 'Scandinavian style is bright and calm: white or pale walls, light wood, plants and soft textiles.',
    palette: [
      { name: 'Nordic white', hex: '#f2f1ec' },
      { name: 'Pale birch', hex: '#e9e2d4' },
      { name: 'Fog blue', hex: '#d5dde2' },
    ],
    pieces: ['Plant', 'Rug', 'Floor lamp', 'Wall shelf'],
  },
  Industrial: {
    prompt: 'an industrial loft interior with exposed brick, metal and dark leather',
    note: 'Industrial style mixes dark tones, metal, open shelving and warm leather.',
    palette: [
      { name: 'Graphite', hex: '#6f7275' },
      { name: 'Brick clay', hex: '#b9826b' },
      { name: 'Smoke', hex: '#bfbdb8' },
    ],
    pieces: ['Bookshelf', 'Floor lamp', 'Wall clock', 'Wall shelf'],
  },
  Bohemian: {
    prompt: 'a bohemian interior with many plants, patterned rugs and colourful textiles',
    note: 'Bohemian rooms are relaxed and layered: lots of plants, patterned rugs and warm colours.',
    palette: [
      { name: 'Terracotta blush', hex: '#e2bfa5' },
      { name: 'Saffron cream', hex: '#efd9a8' },
      { name: 'Olive leaf', hex: '#c6c79f' },
    ],
    pieces: ['Plant', 'Rug', 'Ottoman', 'Picture frame', 'Curtains'],
  },
  Minimalist: {
    prompt: 'a minimalist interior with very few objects, empty space and plain white walls',
    note: 'Minimalism is about fewer, better pieces and plenty of empty floor.',
    palette: [
      { name: 'Pure white', hex: '#f5f5f3' },
      { name: 'Warm stone', hex: '#e4e0d8' },
      { name: 'Pale greige', hex: '#d8d4cc' },
    ],
    pieces: [],
    maxCoverage: 0.3,
  },
  Classic: {
    prompt: 'a classic traditional interior with ornate wooden furniture, curtains and framed paintings',
    note: 'Classic style uses rich wood, framed art, curtains and symmetry.',
    palette: [
      { name: 'Antique cream', hex: '#ede3cf' },
      { name: 'Heritage green', hex: '#a9b59b' },
      { name: 'Burgundy mist', hex: '#c8a4a4' },
    ],
    pieces: ['Picture frame', 'Curtains', 'Sideboard', 'Armchair', 'Wall clock'],
  },
}

// Extra things CLIP checks in the photo. Each list is compared on its own.
export const photoChecks = {
  lighting: [
    { key: 'bright', prompt: 'a bright room full of daylight' },
    { key: 'dim', prompt: 'a dark, dimly lit room' },
  ],
  clutter: [
    { key: 'tidy', prompt: 'a tidy, organised room with clear surfaces' },
    { key: 'cluttered', prompt: 'a cluttered, messy room with things everywhere' },
  ],
}

// Storage pieces to suggest for a cluttered room, best first.
export const storageFor = {
  'Living room': ['Sideboard', 'Bookshelf', 'Wall shelf'],
  Bedroom: ['Dresser', 'Wardrobe', 'Wall shelf'],
  Kitchen: ['Cabinet', 'Wall cabinet'],
  Bathroom: ['Storage cabinet', 'Wall cabinet', 'Laundry basket'],
  Office: ['Filing cabinet', 'Bookshelf', 'Wall shelf'],
}

// Renovation ideas matched against what the user types.
// `text` is what the model reads; `pieces` are added (if the room type
// has them and they fit); `color` optionally repaints the walls.
export const ideas = [
  {
    id: 'reading-corner',
    title: 'Create a cosy reading corner',
    text: 'a cosy reading nook with a comfortable armchair, a lamp and books, a quiet place to relax and read',
    pieces: ['Armchair', 'Floor lamp', 'Bookshelf'],
    category: 'comfort',
  },
  {
    id: 'storage',
    title: 'Add more storage',
    text: 'more storage space to hide clutter, cabinets, shelves and drawers to keep things organised and tidy',
    pieces: ['Wardrobe', 'Dresser', 'Sideboard', 'Bookshelf', 'Storage cabinet', 'Cabinet', 'Filing cabinet', 'Wall shelf', 'Wall cabinet'],
    limit: 2,
    category: 'function',
  },
  {
    id: 'work-from-home',
    title: 'Set up a home office corner',
    text: 'work from home, study and focus with a desk, an ergonomic chair and good task lighting',
    pieces: ['Desk', 'Office chair', 'Floor lamp', 'Wall shelf'],
    category: 'function',
  },
  {
    id: 'feel-bigger',
    title: 'Make the room feel bigger',
    text: 'make a small room feel bigger, brighter and more spacious with light colours, mirrors and less furniture',
    pieces: ['Mirror'],
    color: '#f2f1ec',
    declutter: true,
    category: 'layout',
  },
  {
    id: 'better-sleep',
    title: 'Sleep better',
    text: 'better sleep and rest, a calm and dark bedroom with blackout curtains and soft bedside lighting',
    pieces: ['Curtains', 'Nightstand', 'Wall light', 'Rug'],
    color: '#c9d6df',
    category: 'comfort',
  },
  {
    id: 'entertain',
    title: 'Make space for guests',
    text: 'host friends and family, entertain guests, more seating and a place to sit together and talk',
    pieces: ['Armchair', 'Ottoman', 'Side table', 'Dining chair', 'Bar stool'],
    limit: 2,
    category: 'function',
  },
  {
    id: 'movie-night',
    title: 'Build a movie corner',
    text: 'watch movies and tv, gaming, a comfortable sofa facing a big screen with dimmable lights',
    pieces: ['Sofa', 'TV stand', 'Wall TV', 'Rug', 'Curtains'],
    limit: 3,
    category: 'comfort',
  },
  {
    id: 'greenery',
    title: 'Bring nature inside',
    text: 'more plants and greenery, natural, fresh and organic feeling, bring nature indoors',
    pieces: ['Plant', 'Plant', 'Wall shelf'],
    color: '#d3dccd',
    category: 'style',
  },
  {
    id: 'natural-light',
    title: 'Get more natural light',
    text: 'more natural light and daylight, bigger windows, a brighter and sunnier room',
    pieces: ['Large window', 'Mirror'],
    color: '#f3efe6',
    category: 'comfort',
  },
  {
    id: 'cosy',
    title: 'Make it cosier',
    text: 'warm, cosy and inviting atmosphere with soft rugs, warm lighting, cushions and curtains',
    pieces: ['Rug', 'Floor lamp', 'Curtains', 'Ottoman'],
    color: '#e8dcc7',
    category: 'style',
  },
  {
    id: 'art',
    title: 'Personalise the walls',
    text: 'decorate the walls with art, photos, paintings and a clock to show personality',
    pieces: ['Picture frame', 'Picture frame', 'Wall clock'],
    category: 'style',
  },
  {
    id: 'cooking',
    title: 'Make cooking easier',
    text: 'cook more easily, more counter space and kitchen storage, a kitchen island for food preparation',
    pieces: ['Kitchen island', 'Wall cabinet', 'Cabinet'],
    limit: 2,
    category: 'function',
  },
  {
    id: 'family-dining',
    title: 'Eat together as a family',
    text: 'family meals and dining together around a table with chairs',
    pieces: ['Dining table', 'Dining chair', 'Dining chair', 'Dining chair', 'Dining chair'],
    category: 'function',
  },
  {
    id: 'spa',
    title: 'Turn the bathroom into a spa',
    text: 'relaxing spa bathroom, a bathtub to unwind, plants, soft towels and calm colours',
    pieces: ['Bathtub', 'Plant', 'Towel rack'],
    color: '#cfe3df',
    category: 'comfort',
  },
  {
    id: 'laundry',
    title: 'Add a laundry area',
    text: 'washing clothes and laundry, a washing machine and a basket',
    pieces: ['Washing machine', 'Laundry basket'],
    category: 'function',
  },
]
