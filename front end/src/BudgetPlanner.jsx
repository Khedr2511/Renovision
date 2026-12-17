import { useCallback, useEffect, useState } from 'react'
import { ArrowRight, Calculator, Sparkles, Save, History, Plus, Trash2 } from 'lucide-react'
import './BudgetPlanner.css'

const api = 'http://localhost:5000/api/budget'
const rooms = ['Living room','Bedroom','Kitchen','Bathroom','Office','Other']
const categories = ['Materials','Labour','Other']
const units = ['item','m²','metre','litre','kg','hour','day','job']
const init = {room:'',length:'',width:'',height:'2.7',description:'',quality:'Standard',budget:'',contingency:'10',includeLabor:true}
const cash = new Intl.NumberFormat('en-EG',{minimumFractionDigits:2,maximumFractionDigits:2})
const money = p => cash.format(p/100)+' EGP'
const valid = (v,min,max) => v!=='' && v!=null && Number.isFinite(Number(v)) && Number(v)>=min && Number(v)<=max
const subtotal = item => Math.round(Number(item.quantity)*Math.round(Number(item.unitPrice)*100))
const uid = () => crypto.randomUUID()
const toForm = p => ({...p,length:String(p.length),width:String(p.width),height:String(p.height),budget:p.budget==null?'':String(p.budget),contingency:String(p.contingency)})
async function request(path, options={}) {
  const response=await fetch(api+path,{credentials:'include',...options,headers:{'Content-Type':'application/json',...options.headers}})
  let data
  try { data=await response.json() } catch { throw new Error('Budget endpoint is unavailable. Check the backend is running.') }
  if(!response.ok){const error=new Error(data.error||'Request failed.');error.status=response.status;throw error}
  return data
}

export default function BudgetPlanner() {
  const [project,setProject]=useState(init)
  const [items,setItems]=useState([])
  const [result,setResult]=useState(null)
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [saved,setSaved]=useState([])
  const [signedIn,setSignedIn]=useState(null)
  const [historyOpen,setHistoryOpen]=useState(false)
  const [historyError,setHistoryError]=useState('')
  const [savedId,setSavedId]=useState(null)
  const [title,setTitle]=useState('')
  const [edited,setEdited]=useState(false)
  const [scopeChanged,setScopeChanged]=useState(false)

  const loadHistory=useCallback(async()=>{
    try{
      const data=await request('/saved')
      setSaved(data.estimates);setSignedIn(true);setHistoryError('')
    }catch(e){
      if(e.status===401){setSignedIn(false);setSaved([]);setHistoryError('')}
      else setHistoryError('Could not load saved estimates. Check the backend.')
    }
  },[])
  useEffect(()=>{loadHistory()},[loadHistory])

  const formValid=Boolean(project.room&&project.description.trim()&&valid(project.length,0.1,100)&&valid(project.width,0.1,100)&&valid(project.height,1,10)&&valid(project.contingency,0,100)&&valid(project.budget,0,1e9))
  const rowsValid=items.every(i=>i.name.trim()&&valid(i.quantity,0.01,10000)&&(i.unitPrice===''||valid(i.unitPrice,0,1e7)))
  const calcValid=rowsValid&&valid(project.contingency,0,100)&&valid(project.budget,0,1e9)
  const unpriced=items.filter(i=>i.unitPrice==='').length
  const breakdown=categories.map(category=>({category,total:items.filter(i=>i.category===category&&i.unitPrice!==''&&valid(i.quantity,0.01,10000)&&valid(i.unitPrice,0,1e7)).reduce((s,i)=>s+subtotal(i),0)}))
  const base=breakdown.reduce((s,g)=>s+g.total,0)
  const reserve=Math.round(base*Number(project.contingency)/100)
  const total=base+reserve
  const remaining=project.budget===''?null:Math.round(Number(project.budget)*100)-total
  const partial=unpriced>0||Boolean(result?.missing?.length)
  function changeProject(key,value){
    setProject(p=>({...p,[key]:value}));setEdited(true);setNotice('')
    if(result&&key!=='contingency'&&key!=='budget')setScopeChanged(true)
  }
  function changeItem(id,key,value){
    setItems(rows=>rows.map(i=>i.id===id?{...i,[key]:value,...(key==='unitPrice'||key==='unit'?{priceSource:'user-entered'}:{})}:i))
    setEdited(true);setNotice('')
  }
  function addItem(){
    if(items.length>=100)return
    setItems(rows=>[...rows,{id:uid(),name:'',quantity:'1',unit:'item',category:'Materials',unitPrice:'',priceSource:'user-entered',note:''}]);setEdited(true);setNotice('')
  }
  function remove(id){setItems(rows=>rows.filter(i=>i.id!==id));setEdited(true);setNotice('')}
  function reset(){
    if(edited&&items.length&&!window.confirm('Discard unsaved changes and start a new estimate?'))return
    setProject(init);setItems([]);setResult(null);setSavedId(null);setTitle('');setEdited(false);setScopeChanged(false);setError('');setNotice('')
  }
  async function generate(event){
    event.preventDefault()
    if(!formValid||busy)return
    if(items.length&&!window.confirm('Replace the current expense list with a new AI estimate?'))return
    setBusy('generate');setError('');setNotice('')
    try{
      const data=await request('/generate',{method:'POST',body:JSON.stringify(project)})
      setResult(data);setItems(data.items.map(i=>({...i,id:uid(),quantity:String(i.quantity),unitPrice:String(i.unitPrice)})))
      setSavedId(null);setTitle(project.room+' budget');setEdited(true);setScopeChanged(false)
    }catch(e){setError(e.message)}
    finally{setBusy('')}
  }
  async function save(){
    if(!formValid||!rowsValid||!items.length||scopeChanged||busy)return
    setBusy('save');setError('');setNotice('')
    try{
      const payload={title,project,items,source:result?.source||'manual',recommendations:result?.recommendations||[],assumptions:result?.assumptions||[],missing:result?.missing||[]}
      const data=await request('/saved'+(savedId?'/'+encodeURIComponent(savedId):''),{method:savedId?'PUT':'POST',body:JSON.stringify(payload)})
      setSavedId(data.id);setTitle(data.title);setEdited(false);setNotice('Saved to your account.');await loadHistory()
    }catch(e){setError(e.message)}
    finally{setBusy('')}
  }
  async function open(id){
    if(edited&&items.length&&!window.confirm('Discard unsaved changes and open this estimate?'))return
    setBusy('open');setError('');setNotice('')
    try{
      const data=await request('/saved/'+encodeURIComponent(id))
      setProject(toForm(data.project));setResult(data.source==='ai'?data:null)
      setItems(data.items.map(i=>({...i,id:uid(),quantity:String(i.quantity),unitPrice:i.unitPrice==null?'':String(i.unitPrice)})))
      setSavedId(data.id);setTitle(data.title);setEdited(false);setScopeChanged(false);setNotice('Saved estimate opened.')
    }catch(e){setError(e.message)}
    finally{setBusy('')}
  }
  async function renameSaved(id, oldTitle){
    const newTitle=window.prompt('Enter a new estimate name:',oldTitle)
    if(!newTitle||!newTitle.trim())return
    setBusy('rename');setError('')
    try{
      const data=await request('/saved/'+encodeURIComponent(id),{
        method:'PATCH',
        body:JSON.stringify({title:newTitle.trim()})
      })
      if(savedId===id)setTitle(data.title)
      await loadHistory()
    }catch(e){setError(e.message)}
    finally{setBusy('')}
  }
  async function removeSaved(id){
    if(!window.confirm('Delete this saved estimate from your account?'))return
    setBusy('delete');setError('')
    try{await request('/saved/'+encodeURIComponent(id),{method:'DELETE'});if(savedId===id){setSavedId(null);setEdited(true);setNotice('Deleted from history. Current draft is still open.')}await loadHistory()}
    catch(e){setError(e.message)}finally{setBusy('')}
  }
  return (
    <main className="budget-page">
      <a className="budget-back" href="#/">← Back to home</a>
      <header className="budget-heading">
        <h1>Estimate your renovation budget</h1>
        <p>Generate a personalized expense list with AI, then review the quantities and prices in EGP.</p>
      </header>
      <section className="budget-card budget-history">
        <div className="budget-heading-row">
          <div><h2><History size={20}/> My budget estimates</h2><p>{signedIn===true?saved.length+' saved estimate'+(saved.length===1?'':'s'):signedIn===false?'Log in to save and access your estimates.':'Check your saved estimates.'}</p></div>
          <button className="budget-secondary" onClick={()=>{setHistoryOpen(v=>!v);if(!historyOpen)loadHistory()}}>{historyOpen?'Hide estimates':'View history'}</button>
        </div>
        {historyOpen&&<div className="budget-history-list">
          {historyError&&<p className="budget-error">{historyError}</p>}
          {signedIn===true&&!saved.length&&<p className="budget-muted">No saved estimates yet.</p>}
          {saved.map(s=><div className="budget-history-row" key={s.id}><div><strong>{s.title}</strong><small>{s.updatedAt?.slice(0,10)}</small></div><div className="budget-actions"><button disabled={!!busy} className="budget-secondary" onClick={()=>open(s.id)}>Open</button><button disabled={!!busy} className="budget-secondary" onClick={()=>renameSaved(s.id,s.title)}>Rename</button><button disabled={!!busy} className="budget-danger" onClick={()=>removeSaved(s.id)}>Delete</button></div></div>)}
        </div>}
      </section>
      <div className="budget-layout">
        <div className="budget-editor">
          <section className="budget-card">
            <h2>Project details</h2>
            <form onSubmit={generate}>
              <fieldset disabled={!!busy} className="budget-fields">
                <label>Room type<select required value={project.room} onChange={e=>changeProject('room',e.target.value)}><option value="">Choose a room</option>{rooms.map(r=><option key={r}>{r}</option>)}</select></label>
                <div className="budget-grid3">
                  {['length','width','height'].map(k=><label key={k}>{k[0].toUpperCase()+k.slice(1)} (m)<input required type="number" min={k==='height'?1:0.1} max={k==='height'?10:100} step="any" placeholder={k==='length'?'4':'3'} value={project[k]} onChange={e=>changeProject(k,e.target.value)}/></label>)}
                </div>
                {valid(project.length,0.1,100)&&valid(project.width,0.1,100)&&<p className="budget-muted budget-area">Floor area: {(Number(project.length)*Number(project.width)).toFixed(2).replace(/\.00$/,'')} m²</p>}
                <label>What do you want to renovate?<textarea required rows="4" maxLength="1500" placeholder="Replace bathroom floor tiles, repaint the walls and install a new ceiling light." value={project.description} onChange={e=>changeProject('description',e.target.value)}/></label>
                <label>Material quality<select value={project.quality} onChange={e=>changeProject('quality',e.target.value)}>{['Economy','Standard','Premium'].map(q=><option key={q}>{q}</option>)}</select></label>
                <div className="budget-grid2">
                  <label>Available budget (EGP)<input required type="number" min="0" max="1000000000" step="0.01" placeholder="25000" value={project.budget} onChange={e=>changeProject('budget',e.target.value)}/></label>
                  <label>Contingency (%)<input required type="number" min="0" max="100" step="any" value={project.contingency} onChange={e=>changeProject('contingency',e.target.value)}/></label>
                </div>
                <label className="budget-check"><input type="checkbox" checked={project.includeLabor} onChange={e=>changeProject('includeLabor',e.target.checked)}/> Include professional labor</label>
                <button className="budget-primary" disabled={!formValid||!!busy} type="submit"><Sparkles size={19}/>{busy==='generate'?'Generating your AI estimate…':'Generate AI budget estimate'}<ArrowRight size={18}/></button>
              </fieldset>
            </form>
            <p className="budget-hint">AI suggests quantities. Unit costs come from an editable starter catalog of demo rates, not live supplier prices.</p>
            {scopeChanged&&<p className="budget-warning">Project details changed. Regenerate the AI estimate before saving, or switch to manual mode.</p>}
            {scopeChanged&&<button className="budget-secondary" onClick={()=>{setResult(null);setScopeChanged(false)}} disabled={!!busy}>Keep items as manual estimate</button>}
          </section>
          <section className="budget-card">
            <div className="budget-heading-row"><h2>Expense breakdown</h2><button className="budget-secondary" onClick={addItem} disabled={!!busy||items.length>=100}><Plus size={17}/> Add expense</button></div>
            {!items.length?<div className="budget-empty"><Calculator size={32}/><p>Generate an AI estimate or add your own materials and labor expenses.</p></div>:<div className="budget-expenses">
              {items.map((item,index)=><fieldset className="budget-item" key={item.id} disabled={!!busy}>
                <legend>{item.name||'Expense '+(index+1)}</legend>
                <label>Expense name<input value={item.name} maxLength={120} onChange={e=>changeItem(item.id,'name',e.target.value)}/></label>
                <div className="budget-grid2">
                  <label>Category<select value={item.category} onChange={e=>changeItem(item.id,'category',e.target.value)}>{categories.map(c=><option key={c}>{c}</option>)}</select></label>
                  <label>Unit<select value={item.unit} onChange={e=>changeItem(item.id,'unit',e.target.value)}>{units.map(u=><option key={u}>{u}</option>)}</select></label>
                  <label>Quantity<input type="number" min="0.01" max="10000" step="any" value={item.quantity} onChange={e=>changeItem(item.id,'quantity',e.target.value)}/></label>
                  <label>Unit price (EGP)<input type="number" min="0" max="10000000" step="0.01" placeholder="Add quote" value={item.unitPrice} onChange={e=>changeItem(item.id,'unitPrice',e.target.value)}/></label>
                </div>
                <div className="budget-item-footer"><span className={item.priceSource==='demo'?'budget-demo':'budget-muted'}>{item.priceSource==='demo'?'Demo rate':item.unitPrice===''?'Price needed':'Your price'}</span><strong>{item.unitPrice!==''&&valid(item.quantity,0.01,10000)&&valid(item.unitPrice,0,1e7)?money(subtotal(item)):'Unpriced'}</strong><button className="budget-danger" onClick={()=>remove(item.id)} type="button" aria-label={'Remove '+item.name}><Trash2 size={16}/> Remove</button></div>
                {item.note&&<p className="budget-hint">{item.note}</p>}
              </fieldset>)}
            </div>}
          </section>
        </div>
        <aside className="budget-card budget-summary" aria-live="polite">
          <div className="budget-heading-row"><h2>Your budget estimate</h2>{items.length>0&&<button className="budget-secondary" disabled={!!busy} onClick={reset}>New</button>}</div>
          {result?.source==='ai'&&<div className="budget-ai"><Sparkles size={17}/> AI-generated · {result.model}</div>}
          {!calcValid?<p className="budget-error">Review all expense names and numerical values.</p>:<>
            <div className="budget-total-box"><span>{partial?'Known-cost estimate':'Estimated total'}</span><strong>{money(total)}</strong>{items.some(i=>i.priceSource==='demo')&&<small>Includes illustrative demo prices</small>}</div>
            <dl className="budget-totals">{breakdown.map(g=><div key={g.category}><dt>{g.category}</dt><dd>{money(g.total)}</dd></div>)}<div className="budget-line"><dt>Subtotal</dt><dd>{money(base)}</dd></div><div><dt>Contingency ({project.contingency}%)</dt><dd>{money(reserve)}</dd></div></dl>
            {base>0&&<><div className="budget-chart" aria-label="Cost distribution">{breakdown.map((g,i)=><span key={g.category} style={{width:(g.total/base*100)+'%',background:['#274d70','#7197b8','#a3b7ca'][i]}}/>)}</div><div className="budget-chart-legend">{breakdown.map((g,i)=><span key={g.category}><i style={{background:['#274d70','#7197b8','#a3b7ca'][i]}}/>{g.category}</span>)}</div></>}
            {remaining!==null&&items.length>0&&<div className={'budget-comparison '+(remaining<0?'budget-over':partial?'budget-partial':'budget-within')}><span>{remaining<0?'Over budget':partial?'Remaining before unpriced costs':'Remaining budget'}</span><strong>{money(Math.abs(remaining))}</strong></div>}
            {partial&&<p className="budget-warning">{unpriced?unpriced+' expense(s) without prices. ':''}This estimate is incomplete until unpriced work has been reviewed.</p>}
          </>}
          {result?.recommendations?.length>0&&<div className="budget-advice"><h3>AI cost-saving recommendations</h3><ul>{result.recommendations.map((s,i)=><li key={i}>{s}</li>)}</ul></div>}
          {result?.assumptions?.length>0&&<div className="budget-advice"><h3>Quantity assumptions</h3><ul>{result.assumptions.map((s,i)=><li key={i}>{s}</li>)}</ul></div>}
          {result?.missing?.length>0&&<div className="budget-advice"><h3>Additional expenses to review</h3><ul>{result.missing.map((s,i)=><li key={i}>{s}</li>)}</ul><button className="budget-secondary" disabled={!!busy} onClick={()=>{if(window.confirm('Have you reviewed these expenses and added any required lines?')){setResult(r=>({...r,missing:[]}));setEdited(true);setNotice('')}}}>Mark reviewed</button></div>}
          <p className="budget-hint">Review exact measurements, supplier quotations, transport and taxes before purchasing. This is planning guidance, not a contractor quote.</p>
          {error&&<p className="budget-error" role="alert">{error}</p>}
          {notice&&<p className="budget-success" role="status">{notice}</p>}
          {items.length>0&&<div className="budget-save">
            <label>Estimate name<input maxLength={100} value={title} onChange={e=>{setTitle(e.target.value);setEdited(true);setNotice('')}} placeholder={project.room+' budget'}/></label>
            {signedIn===false?<p className="budget-muted">Log in to save this estimate to your account.</p>:<button className="budget-primary" onClick={save} disabled={!!busy||!formValid||!rowsValid||scopeChanged||signedIn!==true}><Save size={18}/>{busy==='save'?'Saving…':savedId?'Update saved estimate':'Save budget estimate'}</button>}
          </div>}
        </aside>
      </div>
    </main>
  )
}
