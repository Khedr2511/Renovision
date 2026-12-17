// Starter DEMO rates only, not verified Egyptian market prices or supplier quotes.
// Unit prices are stored in EGP. AI never controls the prices or arithmetic.
const seed = [
  ['paint','Wall paint','Materials','litre',100,170,280],
  ['primer','Wall primer','Materials','litre',70,110,180],
  ['filler','Wall filler','Materials','kg',40,65,100],
  ['tile','Floor / wall tiles','Materials','m²',250,400,750],
  ['adhesive','Tile adhesive','Materials','kg',12,20,32],
  ['grout','Tile grout','Materials','kg',35,55,90],
  ['waterproof','Waterproofing materials','Materials','m²',90,150,260],
  ['laminate','Laminate flooring','Materials','m²',350,550,850],
  ['skirting','Skirting','Materials','metre',60,100,180],
  ['light','Light fixture','Materials','item',250,600,1250],
  ['bulb','LED bulb','Materials','item',60,100,180],
  ['switch','Switch / socket','Materials','item',70,130,240],
  ['tap','Faucet','Materials','item',450,900,1800],
  ['sink','Sink / basin','Materials','item',900,1750,3400],
  ['toilet','Toilet','Materials','item',2200,3800,6500],
  ['shower','Shower fixture','Materials','item',500,1100,2200],
  ['pipe','Plumbing pipe and fittings','Materials','metre',90,160,260],
  ['wire','Electrical cable','Materials','metre',35,60,95],
  ['supplies','Protective sheets / consumables','Materials','job',150,300,500],
  ['paint_labor','Painting labor','Labour','m²',40,65,100],
  ['tile_labor','Tiling labor','Labour','m²',100,160,250],
  ['remove_tile','Remove old flooring or tiles','Labour','m²',55,90,140],
  ['waterproof_labor','Waterproofing labor','Labour','m²',60,100,170],
  ['floor_labor','Floor installation labor','Labour','m²',80,130,210],
  ['electrician','Electrician labor','Labour','job',500,900,1500],
  ['plumber','Plumber labor','Labour','job',500,900,1500],
  ['repair','Minor surface repair labor','Labour','m²',50,90,150],
  ['delivery','Delivery allowance','Other','job',250,500,1000],
  ['disposal','Debris removal','Other','job',250,500,900],
];
const tiers = ['Economy', 'Standard', 'Premium'];
const categories = ['Materials','Labour','Other'];
const units = ['item','m²','metre','litre','kg','hour','day','job'];
function seedCatalog(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS budget_price_catalog (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, unit TEXT NOT NULL,
    economy REAL NOT NULL, standard REAL NOT NULL, premium REAL NOT NULL,
    price_source TEXT NOT NULL DEFAULT 'demo'
  )`);
  const insert = db.prepare('INSERT OR IGNORE INTO budget_price_catalog (id,name,category,unit,economy,standard,premium) VALUES (?,?,?,?,?,?,?)');
  db.transaction(() => seed.forEach(row => insert.run(...row)))();
}
function listCatalog(db, quality) {
  if (!tiers.includes(quality)) throw new Error('Invalid quality');
  return db.prepare('SELECT * FROM budget_price_catalog ORDER BY id').all().map(row => ({
    id: row.id, name: row.name, category: row.category, unit: row.unit,
    unitPrice: row[quality.toLowerCase()], priceSource: row.price_source,
  }));
}
function calculate(items, contingency, budget) {
  const breakdown = Object.fromEntries(categories.map(c => [c,0]));
  let unpriced = 0;
  for (const item of items) {
    if (item.unitPrice === null) { unpriced++; continue; }
    breakdown[item.category] += Math.round(item.quantity * Math.round(item.unitPrice * 100));
  }
  const base = Object.values(breakdown).reduce((a,b) => a+b,0);
  const reserve = Math.round(base * contingency / 100);
  const total = base + reserve;
  return { breakdown, base, reserve, total, unpriced, remaining: budget === null ? null : Math.round(budget*100)-total };
}
module.exports = {seedCatalog,listCatalog,calculate,tiers,categories,units,seed};
