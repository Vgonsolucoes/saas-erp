import { useEffect, useState } from 'react'
import { api } from '../services/api'
import { Button, useFeedback } from './ui'

interface Links { internal:string; customer:string; internalQr:string; customerQr:string }
export function ServiceOrderTracking({id}:{id:string}) {
  const [links,setLinks]=useState<Links>()
  const [error,setError]=useState(false)
  const [busy,setBusy]=useState(false)
  const {confirm,notify}=useFeedback()
  const load=async()=>{try {setLinks((await api.get('/service-order-tracking/'+id)).data);setError(false)}catch{setError(true)}}
  useEffect(()=>{setLinks(undefined);void load()},[id])
  return <section className="card space-y-3">
    <h2 className="font-semibold">QR Codes de acompanhamento</h2>
    {error && <Button onClick={load}>Tentar novamente</Button>}
    {links && <div className="grid gap-4 sm:grid-cols-2">
      {([{title:'Equipe técnica',url:links.internal,qr:links.internalQr},{title:'Cliente',url:links.customer,qr:links.customerQr}]).map(item=>
        <div key={item.title} className="flex items-center gap-4 rounded border p-3">
          <img src={item.qr} alt={'QR Code '+item.title} className="h-28 w-28 bg-white p-1"/>
          <div className="space-y-2"><h3 className="font-medium">{item.title}</h3>
          <a className="block text-primary-600 underline" href={item.url} target="_blank" rel="noreferrer">Abrir acompanhamento</a>
          <Button size="sm" variant="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(item.url);notify('Link copiado','success')}catch{notify('Não foi possível copiar','error')}}}>Copiar link</Button></div>
        </div>)}
    </div>}
    {links && <Button variant="secondary" loading={busy} onClick={async()=>{
      if (!await confirm({title:'Gerar novo link do cliente',message:'O QR Code anterior deixará de funcionar. Deseja continuar?',confirmLabel:'Gerar novo link'})) return
      setBusy(true)
      try{setLinks((await api.post('/service-order-tracking/'+id+'/rotate')).data);notify('Novo link gerado','success')}catch{notify('Falha ao gerar link','error')}finally{setBusy(false)}
    }}>Revogar e gerar novo link do cliente</Button>}
  </section>
}
