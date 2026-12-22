import { useEffect,useState } from 'react'
import { Tv } from 'lucide-react'
import Laboratory,{type Board} from './Laboratory'
const storageKey='vgon-laboratory-tv-token'
interface Pairing {code:string;token:string;expiresAt:string}
export default function LaboratoryTV(){
  const [token,setToken]=useState(()=>localStorage.getItem(storageKey)||'')
  const [pairing,setPairing]=useState<Pairing>()
  const [board,setBoard]=useState<Board>()
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(false)
  const [failed,setFailed]=useState(false)
  function reset(message=''){
    localStorage.removeItem(storageKey);setToken('');setPairing(undefined);setBoard(undefined);setError(message);setFailed(false)
  }
  async function pair(){
    setLoading(true);setError('')
    try{
      const response=await fetch('/api/laboratory-displays/request',{method:'POST',credentials:'omit'})
      if(!response.ok)throw Error('Não foi possível gerar o código.')
      const result:Pairing=await response.json()
      localStorage.setItem(storageKey,result.token);setPairing(result);setToken(result.token)
    }catch(e){setError(e instanceof Error?e.message:'Falha de conexão')}finally{setLoading(false)}
  }
  useEffect(()=>{
    if(!token)return
    let active=true,timer:number
    async function load(){
      try{
        const response=await fetch('/api/laboratory-displays/board',{headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store'})
        if(!active)return
        if(response.status===401){reset('A autorização expirou ou foi revogada. Pareie novamente.');return}
        if(!response.ok)throw Error('Falha na conexão')
        const result=await response.json()
        if(!active)return
        if(result.state==='active'){setBoard(result.board);setPairing(undefined);setFailed(false)}
      }catch{if(active)setFailed(true)}
      finally{if(active)timer=window.setTimeout(load,5000)}
    }
    void load()
    return()=>{active=false;clearTimeout(timer)}
  },[token])
  if(board)return <Laboratory tv externalBoard={board} externalFailed={failed} onExit={()=>reset()}/>
  return <main className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
    <div className="max-w-2xl text-center space-y-6"><Tv size={52} className="mx-auto text-teal-300"/>
      <h1 className="text-3xl font-bold">Painel TV do Laboratório</h1>
      {pairing?<><p className="text-slate-300">Informe este código no ERP, em Manutenção → Dashboard do Laboratório → Configurar Painel TV.</p>
        <p className="font-mono text-5xl sm:text-7xl tracking-widest text-teal-300">{pairing.code.slice(0,5)}-{pairing.code.slice(5)}</p>
        <p className="text-sm text-slate-400">Código válido por 10 minutos · aguardando autorização</p></>:token?<p>Aguardando autorização da TV.</p>:<p className="text-slate-300">Autorize esta televisão para exibir somente as ordens de manutenção da empresa.</p>}
      {error&&<p role="alert" className="text-amber-300">{error}</p>}
      {failed&&<p role="alert" className="text-amber-300">Sem conexão. Tentando novamente…</p>}
      {!token?<button className="btn btn-primary text-lg" disabled={loading} onClick={pair}>{loading?'Gerando código…':'Parear esta TV'}</button>:<button className="rounded-lg border border-slate-500 px-4 py-2" onClick={()=>reset()}>Gerar outro código</button>}
    </div>
  </main>
}
