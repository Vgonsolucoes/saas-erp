import {useEffect,useState} from 'react'
import {Printer} from 'lucide-react'
import {api} from '../services/api'
import {Button,PageHeader,useFeedback} from '../components/ui'
import {getErrorMessage} from '../services/errors'
interface Agent {id:string;name:string;printer?:string;online:boolean;active:boolean;automatic:boolean;simulation:boolean;last_seen?:string}
interface Job {id:string;order_id:string;number:string;agent?:string;kind:string;status:string;created_at:string;error?:string}
const labels:Record<string,string>={pending:'Pendente',claimed:'Processando',simulated:'Simulada',spooled:'Enviada à impressora',error:'Erro',uncertain:'Resultado incerto'}
export default function PrintAgents(){
  const {notify,confirm}=useFeedback()
  const [agents,setAgents]=useState<Agent[]>([])
  const [jobs,setJobs]=useState<Job[]>([])
  const [name,setName]=useState('Servidor VGON')
  const [code,setCode]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState(false)
  async function refresh(){try{const {data}=await api.get('/print-agents');setAgents(data.agents);setJobs(data.jobs);setError(false)}catch{setError(true)}}
  useEffect(()=>{void refresh();const timer=setInterval(refresh,5000);return()=>clearInterval(timer)},[])
  async function create(){setBusy(true);try{const {data}=await api.post('/print-agents',{name});setCode(data.code);await refresh()}catch(e){notify(getErrorMessage(e,'Falha ao criar agente'),'error')}finally{setBusy(false)}}
  return <div className="space-y-5">
    <PageHeader title="Impressoras e agentes" description="Impressão automática de identificação de equipamentos em A4." leading={<Printer className="h-6 w-6"/>}/>
    {error&&<p role="alert">Não foi possível consultar os agentes. Tentando novamente.</p>}
    <section className="card space-y-3"><h2 className="font-semibold">Adicionar agente Windows</h2>
      <div className="flex flex-wrap gap-2"><input className="input sm:max-w-sm" aria-label="Nome do agente" value={name} onChange={e=>setName(e.target.value)}/><Button loading={busy} onClick={create}>Gerar código de ativação</Button></div>
      {code&&<div className="space-y-2 rounded bg-slate-100 p-3 dark:bg-slate-800"><p className="text-sm">Código de uso único, válido por 10 minutos.</p><code className="block break-all">{code}</code><Button variant="secondary" size="sm" onClick={async()=>{await navigator.clipboard.writeText(code);notify('Código copiado','success')}}>Copiar código</Button></div>}
      <p className="text-sm text-gray-500">Instale o VGON Print Agent no servidor Windows com o driver da Samsung M4070FR. Use o nome da impressora como aparece no Windows.</p>
    </section>
    <section className="card space-y-3"><h2 className="font-semibold">Agentes cadastrados</h2>
      {agents.some(a=>a.active&&a.automatic&&a.simulation)&&<div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">O agente padrão está em simulação. As ordens serão registradas sem impressão física. No servidor Windows, execute o instalador atualizado, desmarque a opção de simulação e clique em Atualizar impressora e modo.</div>}
      {!agents.some(a=>a.active&&a.automatic)&&<p role="alert" className="text-sm text-amber-600">Nenhum agente padrão ativo. Defina o agente do escritório como padrão para receber as impressões.</p>}
      {!agents.length&&<p className="text-sm">Nenhum agente cadastrado. As novas OS permanecerão na fila até um agente padrão se conectar.</p>}
      {agents.map(agent=><article className="flex flex-wrap items-center justify-between gap-3 border-b py-3" key={agent.id}>
        <div><p className="font-medium">{agent.name} {agent.automatic&&'· Padrão'}</p><p className="text-sm">{agent.active?(agent.online?'🟢 Online':'⚪ Offline'):'Desativado'} · {agent.printer||'Sem impressora'} {agent.simulation&&'· Simulação (sem impressão física)'}</p></div>
        {agent.active&&<div className="flex flex-wrap gap-2">{!agent.automatic&&<Button size="sm" variant="secondary" onClick={async()=>{await api.post('/print-agents/'+agent.id+'/default');await refresh()}}>Definir padrão</Button>}<Button variant="secondary" size="sm" onClick={async()=>{if(await confirm({title:'Desativar agente',message:'O agente perderá acesso à fila de impressão.',confirmLabel:'Desativar'})){await api.post('/print-agents/'+agent.id+'/disable');await refresh()}}}>Desativar</Button></div>}
      </article>)}
    </section>
    <section className="card space-y-3"><h2 className="font-semibold">Fila de impressão</h2>
      <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">OS</th><th>Origem</th><th>Agente</th><th>Resultado</th><th>Data</th></tr></thead><tbody>
        {jobs.map(job=><tr key={job.id} className="border-t"><td className="p-2"><a className="text-primary-600 underline" href={'/service-orders/'+job.order_id}>#{job.number}</a></td><td>{job.kind==='automatic'?'Automática':'Reimpressão'}</td><td>{job.agent||'Aguardando'}</td><td>{labels[job.status]||job.status}{job.error&&<p className="text-xs text-red-600">{job.error}</p>}</td><td>{new Date(job.created_at).toLocaleString('pt-BR')}</td></tr>)}
      </tbody></table></div>{!jobs.length&&<p className="text-sm">Nenhuma impressão na fila.</p>}
    </section>
  </div>
}
