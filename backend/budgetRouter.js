const express=require('express');
const {rateLimit}=require('express-rate-limit');
const {randomUUID}=require('node:crypto');
const db=require('./database');
const {requireUser,allowedOrigins}=require('./auth');
const {seedCatalog,listCatalog,calculate,tiers,categories,units}=require('./budgetPricing');
const {generateBudget}=require('./budgetAI');
seedCatalog(db);
db.exec(`CREATE TABLE IF NOT EXISTS budget_estimates (
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS budget_estimates_user ON budget_estimates(user_id,updated_at);`);
const router=express.Router();
router.use((req,res,next)=>{
  res.set('Cache-Control','no-store');
  const origin=req.get('Origin');
  if(origin&&!allowedOrigins.includes(origin))return res.status(403).json({error:'Website origin not allowed.'});
  next();
});
const trim=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
function num(v,min,max){
  if(v===''||v==null||typeof v==='boolean'||!['number','string'].includes(typeof v))throw new Error('Enter valid numeric values.');
  const n=Number(v);
  if(!Number.isFinite(n)||n<min||n>max)throw new Error('Enter valid numeric values.');
  return n;
}
function project(raw){
  const room=trim(raw?.room,70), description=trim(raw?.description,1500), quality=raw?.quality;
  if(!room||!description||!tiers.includes(quality))throw new Error('Enter a room, renovation description and material quality.');
  return {room,description,quality,length:num(raw.length,0.1,100),width:num(raw.width,0.1,100),height:num(raw.height,1,10),
    budget:num(raw.budget,0,1e9),includeLabor:raw.includeLabor===true,contingency:num(raw.contingency,0,100)};
}
function savedPayload(raw){
  const p=project(raw.project);
  if(!Array.isArray(raw.items)||!raw.items.length||raw.items.length>100)throw new Error('Add 1–100 expense items.');
  const items=raw.items.map(row=>{
    const name=trim(row.name,120);
    if(!name||!categories.includes(row.category)||!units.includes(row.unit))throw new Error('Review each expense name, category and unit.');
    return {id:trim(row.id,80)||randomUUID(),name,category:row.category,unit:row.unit,quantity:num(row.quantity,0.01,10000),
      unitPrice:row.unitPrice===''||row.unitPrice===null?null:num(row.unitPrice,0,1e7),priceSource:row.priceSource==='demo'?'demo':'user-entered',note:trim(row.note,200)};
  });
  const strs=v=>Array.isArray(v)?v.map(x=>trim(x,300)).filter(Boolean).slice(0,15):[];
  return {project:p,items,source:raw.source==='ai'?'ai':'manual',model:raw.source==='ai'?'Qwen 3.8 27B':null,
    recommendations:strs(raw.recommendations),assumptions:strs(raw.assumptions),missing:strs(raw.missing),totals:calculate(items,p.contingency,p.budget)};
}
router.post('/generate',rateLimit({windowMs:60000,limit:5,standardHeaders:true,legacyHeaders:false,message:{error:'Too many AI requests. Wait a minute.'}}),async(req,res)=>{
  let p;
  try{p=project(req.body);}catch(e){return res.status(400).json({error:e.message});}
  try{
    const catalog=listCatalog(db,p.quality).filter(x=>p.includeLabor||x.category!=='Labour');
    const generated=await generateBudget(p,catalog);
    const items=generated.items;
    return res.json({...generated,items,project:p,totals:calculate(items,p.contingency,p.budget)});
  }catch(e){
    const status=/^Cloudflare HTTP \d{3}$/.test(e.message)?e.message:'';
    console.warn('Budget AI unavailable:',status||e.name);
    return res.status(502).json({error:'AI estimate unavailable'+(status?' ('+status+')':'')+'. Try again later or enter expenses manually.'});
  }
});
router.get('/saved',requireUser,(req,res)=>{
  res.json({estimates:db.prepare('SELECT id,title,created_at AS createdAt,updated_at AS updatedAt FROM budget_estimates WHERE user_id=? ORDER BY updated_at DESC,rowid DESC LIMIT 200').all(req.user.id)});
});
router.get('/saved/:id',requireUser,(req,res)=>{
  const row=db.prepare('SELECT id,title,payload FROM budget_estimates WHERE id=? AND user_id=?').get(req.params.id,req.user.id);
  if(!row)return res.status(404).json({error:'Estimate not found.'});
  res.json({id:row.id,title:row.title,...JSON.parse(row.payload)});
});
router.post('/saved',requireUser,(req,res)=>{
  let payload;try{payload=savedPayload(req.body);}catch(e){return res.status(400).json({error:e.message});}
  const title=trim(req.body.title,100)||payload.project.room+' budget';
  const id=randomUUID();
  db.prepare('INSERT INTO budget_estimates (id,user_id,title,payload) VALUES (?,?,?,?)').run(id,req.user.id,title,JSON.stringify(payload));
  res.status(201).json({id,title,totals:payload.totals});
});
router.put('/saved/:id',requireUser,(req,res)=>{
  let payload;try{payload=savedPayload(req.body);}catch(e){return res.status(400).json({error:e.message});}
  const title=trim(req.body.title,100)||payload.project.room+' budget';
  const change=db.prepare('UPDATE budget_estimates SET title=?,payload=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?').run(title,JSON.stringify(payload),req.params.id,req.user.id);
  if(!change.changes)return res.status(404).json({error:'Estimate not found.'});
  res.json({id:req.params.id,title,totals:payload.totals});
});
router.delete('/saved/:id',requireUser,(req,res)=>{
  const change=db.prepare('DELETE FROM budget_estimates WHERE id=? AND user_id=?').run(req.params.id,req.user.id);
  if(!change.changes)return res.status(404).json({error:'Estimate not found.'});
  res.json({deleted:true});
});
router.patch('/saved/:id',requireUser,(req,res)=>{
  const title=trim(req.body?.title,100);
  if(!title)return res.status(400).json({error:'Enter a valid estimate name.'});
  const change=db.prepare('UPDATE budget_estimates SET title=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?').run(title,req.params.id,req.user.id);
  if(!change.changes)return res.status(404).json({error:'Estimate not found.'});
  res.json({title});
});
module.exports=router;
