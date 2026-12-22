import { useEffect,useState } from 'react'
import { Link } from 'react-router-dom'
import { Tv } from 'lucide-react'
import { api } from '../services/api'
import { Button,useFeedback } from './ui'
import { getErrorMessage } from '../services/errors'

interface Display {id:string;name:string;online:boolean;last_seen?:string;revoked_at?:string}
export function LaboratoryDisplayManager(){
  const [open,setOpen]=useState(false)
  const [devices,setDevices]=useState<Display[]>([])
  const [code,setCode]=useState('')
  const [name,setName]=useState('TV do laboratório')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const {notify,confirm}=useFeedback()
  async function refresh(){try{setDevices((await api.get('/laboratory-displays')).data)}catch(e){setError(getErrorMessage(e,'Não foi possível consultar as TVs'))}}
  useEffect(()=>{if(open){void refresh();const timer=setInterval(refresh,5000);return()=>clearInterval(timer)}},[open])
  async function pair(){
    setBusy(true);setError('')
    try{await api.post('/laboratory-displays/approve',{code,name});setCode('');notify('TV autorizada','success');await refresh()}catch(e){setError(getErrorMessage(e,'Falha ao parear a TV'))}finally{setBusy(false)}
  }
  return <section className="card space-y-3">
    <button className="flex gap-2 items-center font-semibold" onClick={()=>setOpen(x=>!x)} aria-expanded={open}><Tv size={18}/> Configurar Painel TV</button>
    {open&&<>
      <p className="text-sm text-slate-500">Abra o painel na televisão, selecione Parear esta TV e informe o código exibido abaixo.</p>
      <Link to="/laboratorio/tv" className="text-primary-600 underline text-sm" target="_blank" rel="noreferrer">Abrir página de pareamento da TV</Link>
      <div className="flex flex-wrap gap-3 items-end">
        <label className="text-sm">Nome da TV<input className="input" value={name} onChange={e=>setName(e.target.value)} maxLength={100}/></label>
        <label className="text-sm">Código de ativação<input className="input uppercase" placeholder="Ex: ABCDE-12345" value={code} onChange={e=>setCode(e.target.value.toUpperCase())} maxLength={12}/></label>
        <Button loading={busy} onClick={pair}>Autorizar TV</Button>
      </div>
      {error&&<p role="alert" className="text-red-600 text-sm">{error}</p>}
      <h3 className="font-medium text-sm">TVs autorizadas</h3>
      {!devices.length&&<p className="text-sm text-slate-500">Nenhuma TV pareada.</p>}
      {devices.map(d=><div key={d.id} className="flex justify-between gap-3 border-t pt-2 text-sm">
        <div><p className="font-medium">{d.name}</p><p>{d.revoked_at?'Revogada':d.online?'Online':'Offline'}{d.last_seen&&' · '+new Date(d.last_seen).toLocaleString('pt-BR')}</p></div>
        {!d.revoked_at&&<Button size="sm" variant="secondary" onClick={async()=>{
          if(!await confirm({title:'Revogar acesso da TV',message:'O painel deixará de exibir as ordens nesta TV.',confirmLabel:'Revogar'}))return
          try{await api.post('/laboratory-displays/'+d.id+'/revoke');await refresh()}catch(e){notify(getErrorMessage(e,'Falha ao revogar TV'),'error')}
        }}>Revogar</Button>}
      </div>)}
    </>}
  </section>
}
