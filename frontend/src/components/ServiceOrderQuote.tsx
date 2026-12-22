import { useEffect,useState } from 'react'
import { api } from '../services/api'
import { Button,useFeedback } from './ui'
import { getErrorMessage } from '../services/errors'
export interface QuoteItem {name:string;kind:'product'|'service';quantity:number;price:number;catalogId?:string}
export interface Quote {version:number;status:string;diagnosis:string;items:QuoteItem[];discount:number;total:number;term:string;warranty:string;validUntil:string}
const currency=(n:number)=>n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const blank=():QuoteItem=>({name:'',kind:'product',quantity:1,price:0})
export function QuoteSummary({quote}:{quote:Quote}) {
  return <div className="space-y-2 text-sm">
    <p className="whitespace-pre-wrap">{quote.diagnosis}</p>
    {quote.items.map((item,i)=><div key={i} className="flex justify-between gap-3 border-b py-2"><span>{item.quantity} × {item.name}</span><span>{currency(item.price*item.quantity)}</span></div>)}
    <p>Desconto {currency(quote.discount)}</p><p className="font-bold text-lg">Total {currency(quote.total)}</p>
    <p>Validade {quote.validUntil.split('-').reverse().join('/')}</p>{quote.term&&<p>Prazo {quote.term}</p>}{quote.warranty&&<p>Garantia {quote.warranty}</p>}
    <p className="font-semibold">{({pending:'Aguardando aprovação',approved:'Aprovado',rejected:'Recusado'} as Record<string,string>)[quote.status]}</p>
  </div>
}
export function ServiceOrderQuote({id,quote,initialDiagnosis,closed,onSaved}:{id:string;quote?:Quote|null;initialDiagnosis?:string|null;closed:boolean;onSaved:()=>void}) {
  const {notify,confirm}=useFeedback()
  const [editing,setEditing]=useState(false)
  const [busy,setBusy]=useState(false)
  const [diagnosis,setDiagnosis]=useState('')
  const [items,setItems]=useState<QuoteItem[]>([blank()])
  const [discount,setDiscount]=useState(0)
  const [term,setTerm]=useState('')
  const [warranty,setWarranty]=useState('')
  const [validUntil,setValidUntil]=useState('')
  const [catalog,setCatalog]=useState<QuoteItem[]>([])
  useEffect(()=>{
    Promise.allSettled([api.get('/products'),api.get('/services')]).then(results=>{
      const entries:QuoteItem[]=results.flatMap((result,index)=>{
        if(result.status!=='fulfilled'||!Array.isArray(result.value.data))return []
        return result.value.data.map((p:any)=>({name:p.name,kind:index===0?'product':'service',quantity:1,price:Number(p.salePrice??p.price??0),catalogId:p.id}))
      })
      setCatalog(entries)
    })
  },[])
  const edit=()=>{
    setDiagnosis(quote?.diagnosis||initialDiagnosis||'')
    setItems(quote?.items||[blank()]);setDiscount(quote?.discount||0)
    setTerm(quote?.term||'');setWarranty(quote?.warranty||'')
    const date=new Date();date.setDate(date.getDate()+7);setValidUntil(date.toISOString().slice(0,10));setEditing(true)
  }
  const change=(i:number,values:Partial<QuoteItem>)=>setItems(prev=>prev.map((item,index)=>index===i?{...item,...values}:item))
  const total=items.reduce((acc,item)=>acc+item.quantity*Math.round(item.price*100)/100,0)-discount
  async function save(){
    if(!await confirm({title:'Disponibilizar orçamento',message:'A OS ficará aguardando cliente. O orçamento estará disponível no link de acompanhamento.',confirmLabel:'Disponibilizar'}))return
    setBusy(true)
    try{await api.post('/service-order-tracking/'+id+'/quote',{diagnosis,items,discount,term,warranty,validUntil});setEditing(false);onSaved();notify('Orçamento disponibilizado','success')}catch(e){notify(getErrorMessage(e,'Falha ao salvar orçamento'),'error')}finally{setBusy(false)}
  }
  return <section className="card space-y-4">
    <h2 className="font-semibold">Diagnóstico e orçamento {quote&&' · Versão '+quote.version}</h2>
    {quote&&!editing&&<QuoteSummary quote={quote}/>}
    {!editing&&!closed&&quote?.status!=='approved'&&<Button onClick={edit}>{quote?'Revisar orçamento':'Elaborar orçamento'}</Button>}
    {editing&&<div className="space-y-3">
      <label className="block text-sm">Diagnóstico técnico<textarea className="input mt-1" rows={3} value={diagnosis} onChange={e=>setDiagnosis(e.target.value)}/></label>
      {!!catalog.length&&<select className="input" aria-label="Adicionar item do cadastro" value="" onChange={e=>{const item=catalog.find(x=>x.catalogId===e.target.value);if(item)setItems(prev=>prev.length===1&&!prev[0].name?[item]:[...prev,item])}}><option value="">Adicionar produto ou serviço cadastrado</option>{catalog.map(item=><option key={item.catalogId} value={item.catalogId}>{item.name} · {currency(item.price)}</option>)}</select>}
      {items.map((item,i)=><div key={i} className="grid gap-2 rounded border p-2 sm:grid-cols-5">
        <input aria-label="Descrição do item" className="input sm:col-span-2" value={item.name} onChange={e=>change(i,{name:e.target.value,catalogId:undefined})} placeholder="Peça ou serviço"/>
        <select aria-label="Tipo" className="input" value={item.kind} onChange={e=>change(i,{kind:e.target.value as QuoteItem['kind']})}><option value="product">Peça</option><option value="service">Serviço</option></select>
        <input aria-label="Quantidade" className="input" type="number" min="1" value={item.quantity} onChange={e=>change(i,{quantity:Number(e.target.value)})}/>
        <input aria-label="Valor unitário" className="input" type="number" min="0" step=".01" value={item.price} onChange={e=>change(i,{price:Number(e.target.value)})}/>
        <button type="button" className="text-sm text-red-600 text-left" onClick={()=>setItems(prev=>prev.filter((_,j)=>i!==j))}>Remover</button>
      </div>)}
      <Button variant="secondary" onClick={()=>setItems(prev=>[...prev,blank()])}>Adicionar item manual</Button>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Desconto (R$)<input type="number" min="0" step=".01" className="input" value={discount} onChange={e=>setDiscount(Number(e.target.value))}/></label>
        <label>Validade<input type="date" className="input" value={validUntil} onChange={e=>setValidUntil(e.target.value)}/></label>
        <label>Prazo previsto<input className="input" value={term} onChange={e=>setTerm(e.target.value)}/></label>
        <label>Garantia<input className="input" value={warranty} onChange={e=>setWarranty(e.target.value)}/></label>
      </div>
      <p className="text-lg font-bold">Total {currency(total)}</p>
      <div className="flex gap-2"><Button variant="secondary" onClick={()=>setEditing(false)}>Cancelar</Button><Button loading={busy} onClick={save}>Enviar para aprovação</Button></div>
    </div>}
  </section>
}
