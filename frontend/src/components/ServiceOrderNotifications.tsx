import {useEffect,useState} from 'react'
import {api} from '../services/api'
import {Button,useFeedback} from './ui'
import {getErrorMessage} from '../services/errors'
interface Job {id:string;stage:string;version:number;phone:string;message:string;filename?:string;status:string;error?:string;created_at:string}
const stageLabels:Record<string,string>={entrada:'Comprovante de entrada',orcamento:'Orçamento',conclusao:'Conclusão',aprovacao:'Aprovação'}
const statuses:Record<string,string>={pending:'Pendente',processing:'Processando',simulated:'Envio simulado',sent:'Enviado',disabled:'WhatsApp desativado',not_authorized:'Sem autorização',uncertain:'Resultado incerto — confira o WhatsApp antes de reenviar'}
export function ServiceOrderNotifications({id,status,quoteVersion}:{id:string;status:string;quoteVersion?:number}){
  const [jobs,setJobs]=useState<Job[]>([])
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const {notify}=useFeedback()
  async function load(){try{setJobs((await api.get('/service-orders/'+id+'/notifications')).data);setFailed(false)}catch{setFailed(true)}}
  useEffect(()=>{void load();const timer=setInterval(load,5000);return()=>clearInterval(timer)},[id])
  async function prepare(stage:string){setBusy(true);try{await api.post('/service-orders/'+id+'/notifications/'+stage);await load()}catch(e){notify(getErrorMessage(e,'Falha ao preparar notificação'),'error')}finally{setBusy(false)}}
  return <section className="card space-y-3">
    <h2 className="font-semibold">Comunicação pelo WhatsApp</h2>
    {failed&&<p role="alert">Falha ao consultar o histórico. Tentando novamente.</p>}
    {!jobs.length&&!failed&&<p className="text-sm text-gray-500">Nenhuma notificação preparada.</p>}
    <div className="flex flex-wrap gap-2">
      {status==='iniciando'&&!jobs.some(j=>j.stage==='entrada')&&<Button variant="secondary" loading={busy} onClick={()=>prepare('entry')}>Preparar comprovante de entrada</Button>}
      {quoteVersion&&!jobs.some(j=>j.stage==='orcamento'&&j.version===quoteVersion)&&<Button variant="secondary" loading={busy} onClick={()=>prepare('quote')}>Preparar PDF do orçamento</Button>}
      {status==='concluida'&&!jobs.some(j=>j.stage==='conclusao')&&<Button variant="secondary" loading={busy} onClick={()=>prepare('completion')}>Preparar relatório final</Button>}
    </div>
    {jobs.map(job=><details key={job.id} className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">{stageLabels[job.stage]||job.stage} {job.stage==='orcamento'&&'· versão '+job.version} — {statuses[job.status]||job.status}</summary>
      <p className="mt-2 text-xs text-gray-500">{new Date(job.created_at).toLocaleString('pt-BR')} · {job.phone||'Sem telefone'}</p>
      <p className="whitespace-pre-wrap my-2">{job.message}</p>
      {job.filename&&<a className="text-primary-600 underline" target="_blank" rel="noreferrer" href={'/api/service-orders/'+id+'/notifications/'+job.id+'/pdf'}>Abrir PDF</a>}
      {['pending','disabled'].includes(job.status)&&<Button variant="secondary" size="sm" onClick={async()=>{try{await api.post('/service-orders/'+id+'/notifications/'+job.id+'/retry');await load()}catch(e){notify(getErrorMessage(e,'Falha no envio'),'error')}}}>Tentar envio</Button>}
      {job.error&&<p className="mt-2 text-red-600">{statuses[job.status]}</p>}
    </details>)}
  </section>
}
