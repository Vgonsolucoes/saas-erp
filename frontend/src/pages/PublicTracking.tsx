import { QuoteSummary, type Quote } from '../components/ServiceOrderQuote'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { CheckCircle2, Wrench } from 'lucide-react'

interface Tracking { quote?:Quote; number:number; equipment:string; openedAt:string; status:string; deadline?:string; history:{date:string;label:string}[] }
export default function PublicTracking(){
  const {token}=useParams()
  const [data,setData]=useState<Tracking>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [decisionError,setDecisionError]=useState('')
  async function decide(decision:string){
    if(!data?.quote||!window.confirm(decision==='approved'?'Confirma a aprovação deste orçamento?':'Confirma a recusa deste orçamento?'))return
    setBusy(true);setDecisionError('')
    try{const response=await fetch('/api/service-order-tracking/public/'+encodeURIComponent(token||'')+'/decision',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:data.quote.version,decision})});if(!response.ok)throw Error('Não foi possível registrar. Atualize o acompanhamento.');const quote=await response.json();setData(prev=>prev?{...prev,quote,status:decision==='approved'?'Realizando manutenção':prev.status}:prev)}catch(e){setDecisionError(e instanceof Error?e.message:'Falha ao registrar')}finally{setBusy(false)}
  }
  useEffect(()=>{
    let active=true
    let timer:number
    const update=async()=>{
      try{
        const response=await fetch('/api/service-order-tracking/public/'+encodeURIComponent(token||''),{cache:'no-store',credentials:'omit'})
        if(!response.ok)throw Error(response.status===404?'Link inválido ou substituído. Solicite um novo link à assistência.':'Não foi possível atualizar o acompanhamento.')
        const result=await response.json()
        if(active){setData(result);setError('')}
      }catch(e){if(active){setData(undefined);setError(e instanceof Error?e.message:'Falha de conexão')}}
      finally{if(active)timer=window.setTimeout(update,15000)}
    }
    void update()
    return()=>{active=false;clearTimeout(timer)}
  },[token])
  return <main className="min-h-screen bg-slate-100 px-4 py-10 text-slate-900">
    <div className="mx-auto max-w-lg space-y-5">
      <header className="flex gap-3 items-center"><Wrench className="text-violet-600"/><div><p className="font-bold">Acompanhamento da manutenção</p><p className="text-sm text-slate-600">Ordem de Serviço</p></div></header>
      {error?<p role="alert" className="rounded-xl bg-white p-6">{error}</p>:!data?<p role="status">Carregando acompanhamento…</p>:<>
        <section className="rounded-xl bg-white p-6 shadow-sm space-y-3">
          <h1 className="text-2xl font-bold">OS # {String(data.number).padStart(5,'0')}</h1>
          <p>{data.equipment||'Equipamento'}</p>
          <p className="font-semibold rounded-lg bg-violet-100 text-violet-900 p-3">{data.status}</p>
          <p className="text-sm">Entrada em {new Date(data.openedAt).toLocaleString('pt-BR')}</p>
          {data.deadline&&<p className="text-sm">Previsão {new Date(data.deadline).toLocaleString('pt-BR')}</p>}
        </section>
        {data.quote&&<section className="rounded-xl bg-white p-6 shadow-sm space-y-3"><h2 className="font-bold">Orçamento · Versão {data.quote.version}</h2><QuoteSummary quote={data.quote}/>{data.quote.status==='pending'&&<div className="flex gap-2"><button disabled={busy} className="btn btn-primary" onClick={()=>decide('approved')}>Aprovar orçamento</button><button disabled={busy} className="btn border" onClick={()=>decide('rejected')}>Recusar</button></div>}{decisionError&&<p role="alert">{decisionError}</p>}</section>}
        <section className="rounded-xl bg-white p-6 shadow-sm"><h2 className="font-bold mb-4">Histórico</h2>
          {data.history.map((event,i)=><div key={i} className="flex gap-3 border-l-2 border-violet-200 pb-5 pl-3"><CheckCircle2 className="text-violet-600" size={20}/><div><p className="font-medium">{event.label}</p><time className="text-sm text-slate-500">{new Date(event.date).toLocaleString('pt-BR')}</time></div></div>)}
          <small className="text-slate-500">Atualização automática a cada 15 segundos.</small>
        </section>
      </>}
    </div>
  </main>
}
