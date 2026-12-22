import { LaboratoryDisplayManager } from '../components/LaboratoryDisplayManager'
import { useAuth } from '../contexts/AuthContext'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Clock, Maximize, Plus, Tv, Wrench } from 'lucide-react'
import { api } from '../services/api'
import { ServiceOrderStatusSelect, type ServiceOrderStatusOption } from '../components/ServiceOrderStatusSelect'
import { useNavigate } from 'react-router-dom'

interface Order {
  id: string; number: number; equipment?: string; brand?: string; model?: string; serialNumber?: string
  customer?: { name: string }; technician?: { id: string; name: string }
  serviceType?: string; customerReport?: string; statusKey: string; urgent: boolean
  openedAt: string; stageAt?: string; deadline?: string
}
export interface Board { orders: Order[]; statuses: ServiceOrderStatusOption[] }

function elapsed(date: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(date)) / 60000))
  return minutes < 60 ? minutes + ' min' : minutes < 1440 ? Math.floor(minutes / 60) + ' h' : Math.floor(minutes / 1440) + ' d'
}

export default function Laboratory({ tv = false, externalBoard, externalFailed=false, onExit }: { tv?: boolean; externalBoard?:Board; externalFailed?:boolean; onExit?:()=>void }) {
  const {isAdmin}=useAuth()
  const navigate = useNavigate()
  const [loadedBoard, setBoard] = useState<Board>()
  const board=externalBoard||loadedBoard
  const [loadFailed, setFailed] = useState(false)
  const failed=externalBoard?externalFailed:loadFailed
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [tech, setTech] = useState('')
  const [now, setNow] = useState(Date.now)
  const [refresh, setRefresh] = useState(0)
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(() => [innerWidth, innerHeight])
  useEffect(() => {
    if(externalBoard)return
    let alive = true
    let timer: number
    async function load() {
      try {
        const { data } = await api.get<Board>('/service-orders/laboratory', { params: { tv }, timeout: 12000 })
        if (alive) { setBoard(data); setFailed(false) }
      } catch { if (alive) setFailed(true) }
      finally { if (alive) timer = window.setTimeout(load, 15000) }
    }
    load()
    return () => { alive = false; clearTimeout(timer) }
  }, [tv, refresh, Boolean(externalBoard)])
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), tv ? 1000 : 15000)
    const rotate = setInterval(() => setPage(p => p + 1), 12000)
    const resize = () => setSize([innerWidth, innerHeight])
    window.addEventListener('resize', resize)
    return () => { clearInterval(clock); clearInterval(rotate); window.removeEventListener('resize', resize) }
  }, [tv])
  const orders = board?.orders || []
  const overdue = (o: Order) => o.statusKey !== 'concluida' && !!o.deadline && Date.parse(o.deadline) < now
  const technicians = new Map(orders.flatMap(o => o.technician ? [[o.technician.id, o.technician.name] as const] : []))
  const shown = orders.filter(o =>
    (!tech || (o.technician?.id || 'none') === tech) &&
    [o.number, o.customer?.name, o.serialNumber, o.brand, o.model, o.equipment, o.customerReport, o.serviceType].join(' ').toLowerCase().includes(query.trim().toLowerCase()) &&
    (!filter || (filter === 'late' ? overdue(o) : filter === 'urgent' ? o.urgent : o.statusKey === filter)))
  const stages = (board?.statuses || []).filter(s => s.key !== 'cancelada' && (!s.isFinal || s.key === 'concluida') && (s.active || orders.some(o => o.statusKey === s.key)))
    .sort((a,b) => {
      const priority:Record<string,number>={iniciando:1,cotando_pecas:2,aguardando_cliente:3,em_manutencao:4,concluida:5}
      return (priority[a.key]??a.sortOrder)-(priority[b.key]??b.sortOrder)
    })
  const metrics = [
    ['', 'No laboratório', orders.length], ['urgent', 'Prioridade alta', orders.filter(o => o.urgent).length],
    ['late', 'Em atraso', orders.filter(overdue).length], ['concluida', 'Para retirada', orders.filter(o => o.statusKey === 'concluida').length],
  ] as const
  const cols = Math.max(1, Math.floor((size[0] - 32) / 245))
  const rows = Math.max(1, Math.floor((size[1] - 240) / 148))
  const groups = stages.map(s => ({ s, items: shown.filter(o => o.statusKey === s.key) }))
  const screens = Array.from({ length: Math.ceil(groups.length / cols) }, (_, i) => {
    const slice = groups.slice(i * cols, (i + 1) * cols)
    return Array.from({ length: Math.max(1, ...slice.map(g => Math.ceil(g.items.length / rows))) }, (_, row) =>
      slice.map(g => ({ ...g, offset: row * rows % (Math.max(1, Math.ceil(g.items.length / rows)) * rows) })))
  }).flat()
  const visible = tv ? screens[page % screens.length] || [] : groups.map(g => ({ ...g, offset: 0 }))
  return <div className={tv ? 'dark min-h-screen bg-slate-950 p-4 text-white space-y-4' : 'space-y-5 text-slate-900 dark:text-white'}>
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-widest text-teal-600 dark:text-teal-400">Manutenção</p>
        <h1 className="text-2xl font-bold">{tv ? 'Laboratório' : 'Dashboard do Laboratório'}</h1></div>
      <div className="flex items-center gap-3 text-sm font-medium">
        {tv ? <>
          <span>{screens.length > 1 && (page % screens.length + 1) + ' / ' + screens.length}</span>
          <time className="text-xl tabular-nums">{new Date(now).toLocaleString('pt-BR')}</time>
          <button aria-label="Tela cheia" onClick={() => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()}><Maximize /></button>
          {onExit ? <button onClick={onExit}>Desconectar TV</button> : <Link to="/laboratorio">Sair</Link>}
        </> : <>
          <Link to="/laboratorio/tv" className="flex gap-2 items-center"><Tv size={18}/>Painel TV</Link>
          <Link to="/service-orders/new" className="btn btn-primary flex gap-2 items-center"><Plus size={16}/>Nova OS</Link>
        </>}
      </div>
    </header>
    {!tv&&isAdmin&&<LaboratoryDisplayManager/>}
    {failed && <p role="alert" className="rounded-lg bg-amber-100 p-2 text-amber-900">Falha ao atualizar. Os dados podem estar desatualizados. Tentando novamente…</p>}
    {!board ? !failed && <p>Carregando ordens…</p> : <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {metrics.map(([key,title,count]) => <button key={title} disabled={tv} aria-pressed={filter === key}
          onClick={() => { setFilter(key === filter ? '' : key); setQuery(''); setTech('') }}
          className={'flex items-center justify-between rounded-xl bg-white dark:bg-slate-800 px-4 py-3 text-left shadow-sm ' + (!tv && filter === key ? 'ring-2 ring-teal-500' : '')}>
          <span className="text-sm font-medium">{title}</span>
          <strong className={'text-2xl ' + (key === 'late' && count ? 'text-red-500' : '')}>{count}</strong>
        </button>)}
      </div>
      {!tv && <div className="flex flex-wrap items-center gap-3">
        <input aria-label="Buscar OS" className="input sm:max-w-sm" placeholder="OS, cliente, equipamento ou série" value={query} onChange={e => setQuery(e.target.value)} />
        <select aria-label="Técnico" className="input sm:max-w-xs" value={tech} onChange={e => setTech(e.target.value)}>
          <option value="">Todos os técnicos</option><option value="none">Sem responsável</option>
          {[...technicians].map(([id,name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        <span className="text-xs text-slate-500">{shown.length} OS · Atualização a cada 15 s</span>
      </div>}
      {!shown.length&&<p className="text-sm text-slate-500">Nenhum equipamento pendente para os filtros selecionados.</p>}
      <div className="grid gap-3" style={{ gridTemplateColumns: tv ? 'repeat('+Math.max(1,visible.length)+', minmax(0,1fr))' : 'repeat(auto-fit,minmax(min(100%,212px),1fr))' }}>
        {visible.map(({ s,items,offset }) => <section key={s.key} className="min-w-0 rounded-xl bg-slate-100 p-2 dark:bg-slate-900 border-t-4" style={{borderColor:s.color}}>
          <h2 className="flex items-center justify-between gap-1 px-1 py-2 text-sm font-bold">{s.key === 'concluida' ? 'Para retirada' : s.label}
            <span className="rounded-full bg-white px-2 dark:bg-slate-700">{items.length}</span></h2>
          {!items.length && <p className="py-6 text-center text-sm text-slate-500">Sem ordens</p>}
          {items.slice(offset, tv ? offset + rows : undefined).map(o => {
            const path = '/service-orders/' + o.id
            const body = <>
              <div className="flex items-center gap-2 text-xs font-bold"><span>#{String(o.number).padStart(5,'0')}</span>
                {o.urgent && <span className="text-purple-500 dark:text-purple-300">Urgente</span>}
                {overdue(o) && <span className="text-red-500 dark:text-red-300">Atrasada</span>}</div>
              <h3 className="mt-2 truncate font-bold">{[o.equipment,o.brand,o.model].filter(Boolean).join(' ') || o.serviceType || 'Equipamento'}</h3>
              {!tv && <><p className="truncate text-sm">{o.customer?.name}</p>
                <p className="my-2 line-clamp-2 break-words text-xs text-slate-500 dark:text-slate-300">{o.customerReport}</p>
                <p className="flex gap-1 items-center text-xs"><Wrench size={13}/>{o.technician?.name || 'Sem responsável'}</p></>}
              <p className="mt-2 flex items-center gap-1 text-xs"><Clock size={13}/>{elapsed(o.openedAt,now)} na oficina {o.stageAt && ' · '+elapsed(o.stageAt,now)+' na etapa'}</p>
              {o.deadline && <p className="mt-1 text-xs">Prazo {new Date(o.deadline).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</p>}
            </>
            return <article key={o.id} className="mb-2 rounded-lg bg-white p-3 shadow-sm dark:bg-slate-800">
              {tv ? body : <><Link to={path} className="block mb-3 hover:text-teal-600">{body}</Link>
                {s.key === 'concluida' ? <Link to={path} className="text-sm font-semibold text-teal-600">Registrar entrega →</Link> :
                  <ServiceOrderStatusSelect order={o} statuses={board.statuses} onChanged={() => setRefresh(n => n+1)} onConclude={() => navigate(path+'?concluir=1')} />}</>}
            </article>
          })}
        </section>)}
      </div>
    </>}
  </div>
}
