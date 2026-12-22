import {useEffect,useState} from 'react'
import {Link,useNavigate} from 'react-router-dom'
import {ShoppingCart} from 'lucide-react'
import {api} from '../services/api'
import {Button,useFeedback} from './ui'
import {getErrorMessage} from '../services/errors'
import {QuoteSummary,type Quote} from './ServiceOrderQuote'
import {localToday} from '../utils/format'

interface CatalogItem {id:string;name:string;active?:boolean;quantity?:number}
export function ServiceOrderSale({id,quote,linkedSaleId,status,onConverted}:{id:string;quote?:Quote|null;linkedSaleId?:string;status:string;onConverted:()=>void}){
  const {notify,confirm}=useFeedback()
  const navigate=useNavigate()
  const [open,setOpen]=useState(false)
  const [saving,setSaving]=useState(false)
  const [products,setProducts]=useState<CatalogItem[]>([])
  const [services,setServices]=useState<CatalogItem[]>([])
  const [mapping,setMapping]=useState<Record<number,string>>({})
  const [method,setMethod]=useState('pix')
  const [dueDate,setDueDate]=useState(localToday)
  const [commission,setCommission]=useState(10)
  const [error,setError]=useState('')
  useEffect(()=>{
    if(!open)return
    let active=true
    Promise.all([api.get('/products'),api.get('/services')]).then(([p,s])=>{
      if(active){setProducts(p.data.filter((x:CatalogItem)=>x.active!==false));setServices(s.data.filter((x:CatalogItem)=>x.active!==false))}
    }).catch(()=>{if(active)setError('Falha ao carregar cadastro de produtos e serviços')})
    return()=>{active=false}
  },[open])
  if(linkedSaleId)return <section className="card space-y-2"><h2 className="font-semibold">Venda vinculada</h2><p className="text-sm">Esta OS já foi convertida em venda.</p><Link className="btn btn-primary inline-flex items-center gap-2" to={'/sales?highlight='+linkedSaleId}><ShoppingCart size={16}/>Visualizar venda</Link></section>
  if(status!=='concluida'||quote?.status!=='approved')return null
  const approved=quote
  async function convert(){
    if(approved.items.some((item,i)=>!item.catalogId&&!mapping[i])){setError('Vincule todos os itens ao catálogo comercial.');return}
    if(!await confirm({title:'Converter OS em venda',message:'A venda será criada como pendente, com os valores aprovados, baixa de estoque das peças e registro financeiro. Confirma?',confirmLabel:'Criar venda'}))return
    setSaving(true);setError('')
    try{
      const result=await api.post('/sales/from-service-order/'+id,{catalogIds:mapping,paymentMethod:method,dueDate:method==='boleto'?dueDate:undefined,commissionPercentage:commission})
      notify('Venda criada com sucesso','success');onConverted();navigate('/sales?highlight='+result.data.id)
    }catch(e){setError(getErrorMessage(e,'Não foi possível converter a OS'))}finally{setSaving(false)}
  }
  return <section className="card space-y-3">
    <h2 className="font-semibold">Conversão em venda</h2>
    {!open?<Button onClick={()=>setOpen(true)}><ShoppingCart className="h-4 w-4"/>Converter em venda</Button>:<>
      <QuoteSummary quote={approved}/>
      <p className="text-sm text-gray-500">Associe os itens avulsos ao cadastro comercial. Quantidades e valores seguem o orçamento aprovado.</p>
      <div className="space-y-2">
        {approved.items.map((item,index)=>{
          const catalog=item.kind==='product'?products:services
          return <div className="rounded border p-3" key={index}>
            <p className="font-medium text-sm">{item.quantity} × {item.name}</p>
            <label className="text-sm block mt-2">{item.kind==='product'?'Produto':'Serviço'} no catálogo
              <select className="input mt-1" value={item.catalogId||mapping[index]||''} disabled={!!item.catalogId} onChange={e=>setMapping(prev=>({...prev,[index]:e.target.value}))}>
                <option value="">Selecione o cadastro</option>{item.catalogId&&!catalog.some(c=>c.id===item.catalogId)&&<option value={item.catalogId}>{item.name} (cadastro vinculado)</option>}
                {catalog.map(c=><option key={c.id} value={c.id}>{c.name}{item.kind==='product'?' · estoque '+(c.quantity??0):''}</option>)}
              </select>
            </label>
          </div>
        })}
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="text-sm">Forma de pagamento prevista<select className="input" value={method} onChange={e=>setMethod(e.target.value)}><option value="pix">PIX</option><option value="transferencia">Transferência</option><option value="boleto">Boleto</option><option value="cartao_credito">Cartão de crédito</option></select></label>
        <label className="text-sm">Comissão (%)<input type="number" min="0" max="100" step=".01" className="input" value={commission} onChange={e=>setCommission(Number(e.target.value))}/></label>
        {method==='boleto'&&<label className="text-sm">Vencimento<input type="date" className="input" min={localToday()} value={dueDate} onChange={e=>setDueDate(e.target.value)}/></label>}
      </div>
      {error&&<p role="alert" className="text-red-600 text-sm">{error}</p>}
      <div className="flex gap-2"><Button variant="secondary" disabled={saving} onClick={()=>setOpen(false)}>Cancelar</Button><Button loading={saving} onClick={convert}>Confirmar venda</Button></div>
    </>}
  </section>
}

