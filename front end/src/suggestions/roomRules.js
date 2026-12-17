// Knowledge base for the Renovision suggestion engine.
//
// Everything the engine "knows" about good rooms lives here as plain data:
// which pieces a room needs, which pieces belong together, comfortable
// clearances, colour palettes and rough prices. Changing a rule means
// editing this file only; the engine in suggestionEngine.js reads it.

// Minimum walking / usage gaps in metres (based on common interior
// design guidelines).
export const clearances = {
  walkway: 0.6, // narrowest comfortable path between two pieces
  doorSwing: 0.9, // keep this much floor free in front of a door
  window: 0.5, // tall furniture closer than this blocks the window
  wallTouch: 0.15, // a piece this close to a wall counts as "against" it
}

// What each room needs to work. `anyOf` means one of the names is enough.
// `minArea` (m²) skips the rule in rooms too small for it.
export const essentials = {
  'Living room': [
    { anyOf: ['Sofa'], why: 'A sofa is the main seating of a living room.' },
    { anyOf: ['TV stand', 'Wall TV'], why: 'Most living rooms are arranged around a TV or another focal point.' },
    { anyOf: ['Floor lamp', 'Wall light', 'Chandelier'], why: 'A second light source makes the room cosy in the evening.' },
  ],
  Bedroom: [
    { anyOf: ['Bed', 'Single bed'], why: 'Every bedroom needs a bed.' },
    { anyOf: ['Wardrobe', 'Dresser'], why: 'Clothes need closed storage to keep the room tidy.' },
    { anyOf: ['Floor lamp', 'Wall light'], why: 'Soft reading light near the bed is better than a ceiling light at night.' },
  ],
  Kitchen: [
    { anyOf: ['Fridge'], why: 'A kitchen needs cold storage.' },
    { anyOf: ['Stove'], why: 'A kitchen needs a cooking area.' },
    { anyOf: ['Kitchen sink'], why: 'A sink is needed for washing and food preparation.' },
    { anyOf: ['Cabinet', 'Wall cabinet'], why: 'Cabinets give storage and worktop space.' },
    { anyOf: ['Dining table', 'Kitchen island'], why: 'A table or island gives you somewhere to eat and prepare food.', minArea: 9 },
  ],
  Bathroom: [
    { anyOf: ['Toilet'], why: 'A bathroom needs a toilet.' },
    { anyOf: ['Vanity'], why: 'A vanity gives a washbasin and storage.' },
    { anyOf: ['Shower tray', 'Bathtub'], why: 'A bathroom needs a shower or bathtub.' },
    { anyOf: ['Towel rack'], why: 'Towels need a place to dry.' },
  ],
  Office: [
    { anyOf: ['Desk'], why: 'A desk is the centre of a work space.' },
    { anyOf: ['Office chair'], why: 'An adjustable chair protects your back during long work sessions.' },
    { anyOf: ['Bookshelf', 'Filing cabinet'], why: 'Storage keeps papers and books off the desk.' },
    { anyOf: ['Floor lamp', 'Wall light'], why: 'Task lighting reduces eye strain.' },
  ],
}

// Doors and windows matter in every room.
export const architecture = [
  { anyOf: ['Door'], why: 'Mark where the door is so the suggestions can keep the entrance free.' },
  { anyOf: ['Window', 'Large window'], why: 'Mark the windows so furniture does not block daylight.' },
]

// When the first piece is present, the second should be close by.
// `count` is how many of the partner piece are ideal.
export const pairs = [
  { anchor: 'Bed', partner: 'Nightstand', count: 2, why: 'Two nightstands make a double bed usable from both sides.' },
  { anchor: 'Single bed', partner: 'Nightstand', count: 1, why: 'A nightstand gives you a place for a lamp, phone and glass of water.' },
  { anchor: 'Desk', partner: 'Office chair', count: 1, why: 'A desk needs a chair to be usable.' },
  { anchor: 'Dining table', partner: 'Dining chair', count: 4, why: 'A dining table for four needs four chairs.' },
  { anchor: 'Kitchen island', partner: 'Bar stool', count: 2, why: 'Bar stools turn the island into a breakfast spot.' },
  { anchor: 'Sofa', partner: 'Coffee table', count: 1, why: 'A coffee table in front of the sofa completes the seating area.' },
  { anchor: 'Vanity', partner: 'Mirror', count: 1, why: 'A mirror belongs above the vanity.' },
]

// Pieces there should only be one of in a room.
export const singletons = [
  'Fridge', 'Stove', 'Kitchen sink', 'Dishwasher', 'Toilet', 'Bathtub',
  'Washing machine', 'TV stand', 'Wall TV', 'Kitchen island', 'Wardrobe',
]

// Pieces that are fine to remove first when a room is crowded,
// most removable first.
export const decorative = [
  'Ottoman', 'Bench', 'Side table', 'Laundry basket', 'Plant',
  'Armchair', 'Sideboard', 'Bookshelf', 'Floor lamp',
]

// Lights that hang from the ceiling. They are in the floor catalog so they
// can be placed anywhere, but they take no floor space.
export const ceilingPieces = new Set(['Ceiling light', 'Chandelier'])

// Pieces that stand against a wall rather than in the open.
export const wallHuggers = new Set([
  'Bed', 'Single bed', 'Wardrobe', 'Dresser', 'Bookshelf', 'TV stand',
  'Sideboard', 'Cabinet', 'Fridge', 'Kitchen sink', 'Stove', 'Dishwasher',
  'Vanity', 'Toilet', 'Bathtub', 'Storage cabinet', 'Filing cabinet',
  'Washing machine', 'Desk', 'Sofa', 'Shower tray',
])

// Low pieces never block a window or block a path in a meaningful way.
export const lowPieces = new Set(['Rug'])

// Wall colour palettes per room type, with the reason they fit.
export const palettes = {
  'Living room': {
    note: 'Warm neutrals feel welcoming and go with most furniture.',
    colors: [
      { name: 'Warm greige', hex: '#d9d2c5' },
      { name: 'Soft sand', hex: '#e8dcc7' },
      { name: 'Sage', hex: '#c9d3c0' },
    ],
  },
  Bedroom: {
    note: 'Cool, muted colours are calming and help you sleep.',
    colors: [
      { name: 'Misty blue', hex: '#c9d6df' },
      { name: 'Pale sage', hex: '#d3dccd' },
      { name: 'Lavender grey', hex: '#d9d3e0' },
    ],
  },
  Kitchen: {
    note: 'Bright, clean colours make a kitchen feel fresh and easy to keep clean.',
    colors: [
      { name: 'Warm white', hex: '#f3efe6' },
      { name: 'Pale olive', hex: '#dfe2c8' },
      { name: 'Butter', hex: '#f2e6c2' },
    ],
  },
  Bathroom: {
    note: 'Light colours reflect light and make a small bathroom feel bigger.',
    colors: [
      { name: 'Sea glass', hex: '#cfe3df' },
      { name: 'Cloud white', hex: '#eef1f2' },
      { name: 'Powder blue', hex: '#d3e2ec' },
    ],
  },
  Office: {
    note: 'Light blue-greens help concentration without tiring the eyes.',
    colors: [
      { name: 'Focus blue', hex: '#cfdce6' },
      { name: 'Eucalyptus', hex: '#cfdcd2' },
      { name: 'Light linen', hex: '#ece6da' },
    ],
  },
}

// Rough prices in Egyptian pounds for mid-range pieces, used to estimate
// the cost of a makeover. These are planning estimates, not quotes.
export const roughPrices = {
  Sofa: 18000, Armchair: 7000, 'Coffee table': 3500, 'Side table': 1800,
  'TV stand': 4500, Sideboard: 8000, Bookshelf: 4000, Ottoman: 2500,
  'Floor lamp': 1800, Plant: 600, Rug: 3000, Bed: 15000, 'Single bed': 8000,
  Nightstand: 2000, Wardrobe: 14000, Dresser: 7000, Desk: 5000,
  'Office chair': 4500, Bench: 3000, 'Dining table': 9000,
  'Dining chair': 1800, 'Bar stool': 1500, 'Kitchen island': 15000,
  Cabinet: 6000, 'Kitchen sink': 7000, Stove: 12000, Dishwasher: 16000,
  Fridge: 25000, Vanity: 8000, Toilet: 5000, Bathtub: 12000,
  'Shower tray': 4000, 'Storage cabinet': 3500, 'Washing machine': 18000,
  'Laundry basket': 400, 'Filing cabinet': 3000, Door: 6000, Window: 7000,
  'Large window': 12000, Curtains: 2500, 'Wall shelf': 900, 'Wall TV': 15000,
  'Picture frame': 500, 'Wall clock': 500, 'Wall light': 900, Mirror: 1500,
  'Air conditioner': 25000, 'Ceiling light': 800, Chandelier: 4000,
  'Coat rack': 700, 'Wall cabinet': 3500, 'Towel rack': 600, Whiteboard: 1200,
}

// Repainting cost per square metre of wall, in EGP (paint + labour).
export const paintPricePerM2 = 120
