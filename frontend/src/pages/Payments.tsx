import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import {
  Download, Search, RefreshCw, CreditCard, XCircle, Trash2, CheckCircle, Undo2, CalendarClock,
  ChevronDown, ChevronLeft, ChevronRight, Plus, Check, X, AlertTriangle, DollarSign, Clock, Edit2, Receipt, Users,
  TrendingUp, Ban, ArrowDownCircle, ArrowUpCircle, FileDown, FileCode, Mail, MessageCircle,
} from 'lucide-react'
import { ActionMenu, Button, Modal, useFeedback } from '../components/ui'
import { useActionToast } from '../components/ActionToast'
import { getErrorMessage } from '../services/errors'
import { formatPaymentDueDate, showPaymentInLedger } from '../services/payment-display'

type DocumentTarget = { saleId: string; channel: 'email' | 'whatsapp' }

interface Payment {
  id: string
  saleId: string
  customerId: string
  type: string
  codigoSolicitacao: string
  status: string
  value: number
  receivedValue?: number | string | null
  customerName: string
  customerDoc: string
  dueDate: string
  createdAt: string
  linhaDigitavel?: string
  pixCopiaECola?: string
  origem?: string
  contractTitle?: string
  invoiceNumber?: string | number
  settledManually?: boolean
  paymentNote?: string
  installmentId?: string
  invoiceId?: string
  invoiceType?: string
  invoiceSeries?: number
  invoiceStatus?: string
  invoiceAccessKey?: string
  superseded?: boolean
}

interface Supplier {
  id: string; name: string; cpfCnpj: string; phone: string;
  email: string; address: string; city: string; uf: string;
  cep: string; contactPerson: string; observations: string; active: boolean;
}

interface Customer {
  id: string; name: string; cpfCnpj?: string;
}

interface Bill {
  id: string; type: string; supplierId: string; customerId?: string; description: string; value: number;
  paidValue: number; dueDate: string; paidAt: string; status: string;
  category: string; paymentMethod: string; installments: number;
  installmentNumber: number; recurringGroupId: string; documentNumber: string;
  barcode: string; observations: string; createdAt: string;
  isFixedCost?: boolean;
  supplier: Supplier | null;
  customer?: Customer | null;
}

interface Installment {
  id: string; number: number; value: number; paidValue: number;
  dueDate: string; paidAt: string | null; status: string; paymentMethod: string;
  customer?: { id?: string; name: string };
  account?: { saleId?: string };
  invoice?: { id: string; number: number } | null;
  overdueBoleto?: { id: string; value: number } | null;
}

type ReissueTarget = Pick<Payment, 'id' | 'value' | 'customerName'>

interface ReportRow {
  supplierId: string; supplierName: string; totalBills: string;
  totalValue: string; totalPaid: string; totalPending: string;
}

type Tab = 'lancamentos' | 'inadimplentes' | 'fornecedores' | 'relatorio'
type LedgerRow = { kind: 'credito'; source: 'inter'; data: Payment } | { kind: 'credito'; source: 'manual'; data: Bill } | { kind: 'debito'; source: 'manual'; data: Bill }

const receivableStatusLabels: Record<string, string> = { pendente: 'Pendente', pago: 'Pago', vencido: 'Vencido', cancelado: 'Cancelado', a_receber: 'A Receber' }
const receivableStatusColors: Record<string, string> = { pendente: 'bg-yellow-100 text-yellow-700', pago: 'bg-green-100 text-green-700', vencido: 'bg-red-100 text-red-700', cancelado: 'bg-gray-100 text-gray-700', a_receber: 'bg-blue-100 text-blue-700' }
const billStatusLabels: Record<string, string> = { pendente: 'Pendente', pago: 'Pago', parcial: 'Parcial', vencido: 'Vencido', cancelado: 'Cancelado' }
const billStatusColors: Record<string, string> = { pendente: 'bg-yellow-100 text-yellow-700', pago: 'bg-green-100 text-green-700', parcial: 'bg-blue-100 text-blue-700', vencido: 'bg-red-100 text-red-700', cancelado: 'bg-gray-100 text-gray-700' }
const statusLabels: Record<string, string> = { ...billStatusLabels, ...receivableStatusLabels }
const categories = [
  'Aluguel', 'Energia', 'Internet', 'Telefone', 'Água',
  'Material', 'Serviço', 'Impostos', 'Salários', 'Software',
  'Equipamentos', 'Manutenção', 'Marketing', 'Outros'
]
const monthNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const LEDGER_PAGE_SIZE = 10

function todayForPayment() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date())
}

function currentMonth() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number)
  return `${monthNames[m - 1]} de ${y}`
}
function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number)
  const start = `${y}-${String(m).padStart(2, '0')}-01`
  const lastDay = new Date(y, m, 0).getDate()
  const end = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  return { start, end }
}
function formatCurrency(v: number) {
  return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function formatDate(d: string) {
  return formatPaymentDueDate(d)
}

export function Payments() {
  const { isAdmin, isFinanceiro } = useAuth()
  const [documentTarget, setDocumentTarget] = useState<DocumentTarget | null>(null)
  const { confirm: confirmAction, runOperation, notify } = useFeedback()
  const { trackAction } = useActionToast()
  const initialParams = new URLSearchParams(window.location.search)
  const [activeTab, setActiveTab] = useState<Tab>(initialParams.get('tab') === 'inadimplentes' ? 'inadimplentes' : 'lancamentos')
  const [overdueCustomerFilter, setOverdueCustomerFilter] = useState<{ id: string; name: string } | null>(() => {
    const id = initialParams.get('customerId')
    const name = initialParams.get('customerName')
    return id ? { id, name: name || '' } : null
  })
  const [month, setMonth] = useState(currentMonth())
  const [payments, setPayments] = useState<Payment[]>([])
  const [bills, setBills] = useState<Bill[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [alerts, setAlerts] = useState<{ overdue: Bill[]; upcoming: Bill[] }>({ overdue: [], upcoming: [] })
  const [report, setReport] = useState<ReportRow[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState<'' | 'credito' | 'debito'>('')
  const [statusFilter, setStatusFilter] = useState('')
  const [error, setError] = useState('')
  const [reconciling, setReconciling] = useState(false)
  const [reissuingPayment, setReissuingPayment] = useState<ReissueTarget | null>(null)
  const [reissueDueDate, setReissueDueDate] = useState('')
  const [reissueValue, setReissueValue] = useState('')
  const [reissuing, setReissuing] = useState(false)
  // Correção do valor recebido de um pagamento já baixado (multa e juros)
  const [adjustingPayment, setAdjustingPayment] = useState<Payment | null>(null)
  const [adjustValue, setAdjustValue] = useState('')
  const [adjustNote, setAdjustNote] = useState('')
  const [adjusting, setAdjusting] = useState(false)
  const [reportMenuOpen, setReportMenuOpen] = useState(false)
  const [reviewSaleId, setReviewSaleId] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(LEDGER_PAGE_SIZE)
  const loadMoreRef = useRef<HTMLDivElement | null>(null)

  // Bill Modal
  const [showBillModal, setShowBillModal] = useState(false)
  const [editingBill, setEditingBill] = useState<Bill | null>(null)
  const [saving, setSaving] = useState(false)
  const [billForm, setBillForm] = useState({
    type: '' as '' | 'pagar' | 'receber', supplierId: '', customerId: '', description: '', value: '', dueDate: '',
    category: '', installments: '1', barcode: '', documentNumber: '',
    paymentMethod: '', observations: '', isFixedCost: false, recurringMonths: '12'
  })

  // Pay Modal
  const [showPayModal, setShowPayModal] = useState(false)
  const [payingBill, setPayingBill] = useState<Bill | null>(null)
  const [payRequestKey, setPayRequestKey] = useState('')
  const [payMethod, setPayMethod] = useState('pix')
  const [payValue, setPayValue] = useState('')

  // Supplier Modal
  const [showSupplierModal, setShowSupplierModal] = useState(false)
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null)
  const [supplierForm, setSupplierForm] = useState({
    name: '', cpfCnpj: '', phone: '', email: '', address: '',
    city: '', uf: '', cep: '', contactPerson: '', observations: ''
  })

  // Inadimplentes
  const [overdueInstallments, setOverdueInstallments] = useState<Installment[]>([])
  const [loadingOverdue, setLoadingOverdue] = useState(false)
  const [payingInstallment, setPayingInstallment] = useState<Installment | null>(null)
  const [payInstallmentValue, setPayInstallmentValue] = useState('')
  const [payInstallmentMethod, setPayInstallmentMethod] = useState('pix')
  const [payingInstallmentSaving, setPayingInstallmentSaving] = useState(false)

  useEffect(() => { load() }, [month])
  useEffect(() => {
    const refresh = () => {
      load()
      if (activeTab === 'inadimplentes') loadOverdue()
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [month, activeTab])
  useEffect(() => { loadSuppliersAndAlerts() }, [])
  useEffect(() => { if (activeTab === 'relatorio') loadReport() }, [activeTab, month])
  useEffect(() => { if (activeTab === 'inadimplentes') loadOverdue() }, [activeTab])

  async function load() {
    setLoading(true)
    try {
      const { start, end } = monthBounds(month)
      const [pRes, bRes] = await Promise.all([
        api.get('/inter/payments', { params: { page: 1, limit: 100, month } }),
        api.get('/bills', { params: { startDate: start, endDate: end } }),
      ])
      setPayments(pRes.data.data || pRes.data)
      setBills(bRes.data)
    } catch { setPayments([]); setBills([]) }
    finally { setLoading(false) }
  }

  async function loadSuppliersAndAlerts() {
    try {
      const [sRes, cRes, alertRes] = await Promise.all([
        api.get('/suppliers'),
        api.get('/customers'),
        api.get('/bills/alerts'),
      ])
      setSuppliers(sRes.data)
      setCustomers(cRes.data)
      setAlerts(alertRes.data)
    } catch { /* ignora - não bloqueia a tela de lançamentos */ }
  }

  async function loadReport() {
    try {
      const { start, end } = monthBounds(month)
      const res = await api.get('/bills/report', { params: { startDate: start, endDate: end } })
      setReport(res.data)
    } catch { setError('Erro ao carregar relatório') }
  }

  // ==================== INADIMPLENTES ====================
  async function loadOverdue() {
    setLoadingOverdue(true)
    try {
      const res = await api.get('/financial/overdue')
      setOverdueInstallments(res.data)
    } catch { setError('Erro ao carregar inadimplentes') }
    finally { setLoadingOverdue(false) }
  }

  function openPayInstallment(inst: Installment) {
    setPayingInstallment(inst)
    setPayInstallmentValue(String(Number(inst.value) - Number(inst.paidValue || 0)))
    setPayInstallmentMethod('pix')
  }

  async function confirmPayInstallment() {
    if (!payingInstallment || !payInstallmentValue || Number(payInstallmentValue) <= 0) return
    setPayingInstallmentSaving(true)
    try {
      await api.post(`/financial/pay/${payingInstallment.id}`, { value: Number(payInstallmentValue), paymentMethod: payInstallmentMethod })
      setPayingInstallment(null)
      loadOverdue()
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao pagar') }
    finally { setPayingInstallmentSaving(false) }
  }

  // ==================== RECEBIMENTOS (créditos) ====================
  async function downloadPdf(codigoSolicitacao: string) {
    setError('')
    try {
      const res = await api.get(`/inter/pdf/${encodeURIComponent(codigoSolicitacao)}`, { responseType: 'blob', timeout: 60000 })
      saveBlob(res.data, `boleto-${codigoSolicitacao.substring(0, 8)}.pdf`)
    } catch (err: unknown) {
      let message = getErrorMessage(err, 'Erro ao baixar PDF do boleto')
      const data = (err as { response?: { data?: unknown } }).response?.data
      if (data instanceof Blob) {
        try {
          const response = JSON.parse(await data.text())
          message = Array.isArray(response.message) ? response.message.join(', ') : response.message || response.error || message
        } catch { /* Mantém a mensagem de rede quando a resposta não é JSON. */ }
      }
      setError(message)
      notify(message, 'error')
    }
  }

  function saveBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function downloadCashFlowReport(type: 'all' | 'credits' | 'debits' = 'all') {
    setReportMenuOpen(false)
    try {
      const { start, end } = monthBounds(month)
      const res = await api.get('/financial/cash-flow-report/pdf', { params: { startDate: start, endDate: end, type }, responseType: 'blob' })
      const suffix = type === 'credits' ? '-creditos' : type === 'debits' ? '-debitos' : ''
      saveBlob(res.data, `fluxo-de-caixa${suffix}-${start}-a-${end}.pdf`)
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao gerar o relatório de fluxo de caixa') }
  }

  async function downloadInvoicePdf(p: Payment) {
    if (!p.invoiceId) return
    try {
      if (p.invoiceType === 'nfe') {
        const res = await api.get(`/fiscal/nfe/danfe-pdf/${p.invoiceId}`, { responseType: 'blob' })
        saveBlob(res.data, `DANFE_${p.invoiceNumber || 'nota'}_serie${p.invoiceSeries || 1}.pdf`)
      } else {
        const res = await api.get(`/fiscal/nfse/pdf/${p.invoiceId}`, { responseType: 'blob' })
        saveBlob(res.data, `NFSe_${p.invoiceNumber || 'nota'}_serie${p.invoiceSeries || 1}.pdf`)
      }
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao baixar a nota fiscal') }
  }

  async function downloadInvoiceXml(p: Payment) {
    if (!p.invoiceId) return
    try {
      const path = p.invoiceType === 'nfe'
        ? `/fiscal/nfe/download-xml/${p.invoiceId}`
        : p.invoiceStatus === 'autorizada' && p.invoiceAccessKey
          ? `/fiscal/nfse/xml-oficial/${p.invoiceId}`
          : `/fiscal/invoices/${p.invoiceId}/download-xml`
      const filename = p.invoiceType === 'nfe'
        ? `NFe_${p.invoiceNumber || 'nota'}_serie${p.invoiceSeries || 1}.xml`
        : `NFSe_${p.invoiceNumber || 'nota'}_serie${p.invoiceSeries || 1}.xml`
      const res = await api.get(path, { responseType: 'blob' })
      saveBlob(res.data, filename)
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao baixar o XML') }
  }

  async function checkStatus(codigoSolicitacao: string) {
    try {
      await trackAction('Consultando status...', api.get(`/inter/status/${codigoSolicitacao}`), 'Status atualizado!')
      load()
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao consultar') }
  }

  async function cancelPayment(payment: Payment) {
    if (!await confirmAction({ title: 'Cancelar boleto', message: 'O cancelamento será solicitado diretamente ao banco que emitiu o boleto. Deseja continuar?', confirmLabel: 'Cancelar boleto', danger: true })) return
    try {
      await runOperation(
        () => api.post('/inter/cancel-batch', { codigoSolicitacoes: [payment.codigoSolicitacao], reason: 'ACERTOS' }),
        { title: 'Cancelando boleto', processingMessage: 'Enviando a solicitação e aguardando a confirmação do banco.', successMessage: 'Boleto cancelado e confirmado pelo banco.', errorMessage: (error: any) => error.response?.data?.message || 'O banco não confirmou o cancelamento.' },
      )
      await load()
    } catch (error: any) {
      setError(error.response?.data?.message || 'Erro ao cancelar boleto')
    }
  }
  async function deletePayment(payment: Payment) {
    if (!await confirmAction({ title: 'Excluir da lista', message: 'Remove este pagamento cancelado da tela. Isso não afeta nenhum registro financeiro real, apenas limpa a lista.', confirmLabel: 'Excluir', danger: true })) return
    try {
      await runOperation(
        () => api.delete(`/inter/payments/${payment.id}`),
        { title: 'Excluindo', processingMessage: 'Removendo pagamento cancelado.', successMessage: 'Removido da lista.', errorMessage: (error: any) => error.response?.data?.message || 'Erro ao excluir' },
      )
      await load()
    } catch (error: any) {
      setError(error.response?.data?.message || 'Erro ao excluir')
    }
  }
  async function markAsReceived(payment: Payment) {
    const note = window.prompt('Como foi recebido esse pagamento? (ex: dinheiro, transferência, outro banco) - opcional')
    if (note === null) return
    const receivedInput = window.prompt(`Valor efetivamente recebido (R$)? Deixe em branco se foi o valor original de R$ ${Number(payment.value).toFixed(2)}; preencha se o cliente pagou com multa e juros.`)
    if (receivedInput === null) return
    const receivedValue = receivedInput.trim() ? Number(receivedInput.replace(/\./g, '').replace(',', '.')) : undefined
    if (receivedValue !== undefined && (!Number.isFinite(receivedValue) || receivedValue <= 0)) { setError('Valor recebido inválido.'); return }
    if (!await confirmAction({ title: 'Marcar como recebido', message: `Confirma que o pagamento de ${payment.customerName} (R$ ${Number(payment.value).toFixed(2)}) foi recebido por fora do Inter?`, confirmLabel: 'Marcar como recebido' })) return
    try {
      await runOperation(
        () => api.post(`/inter/payments/${payment.id}/mark-received`, { note: note.trim() || undefined, receivedValue }),
        { title: 'Marcando como recebido', processingMessage: 'Atualizando venda/parcela e financeiro.', successMessage: 'Pagamento marcado como recebido.', errorMessage: (error: any) => error.response?.data?.message || 'Erro ao marcar como recebido' },
      )
      await load()
    } catch (error: any) {
      setError(error.response?.data?.message || 'Erro ao marcar como recebido')
    }
  }

  async function revertToReceivable(payment: Payment) {
    const reason = window.prompt('Motivo da reversão (obrigatório) - ex: pago apenas o boleto 1 de 3, os outros ainda não foram pagos')
    if (reason === null) return
    if (!reason.trim()) { setError('Informe o motivo da reversão'); return }
    if (!await confirmAction({ title: 'Reverter para A Receber', message: `Isso desfaz o pagamento de ${payment.customerName} (R$ ${Number(payment.value).toFixed(2)}) e volta a parcela para "a receber". Use apenas quando o pagamento foi marcado errado.`, confirmLabel: 'Reverter', danger: true })) return
    try {
      await runOperation(
        () => api.post(`/inter/payments/${payment.id}/revert-to-receivable`, { reason: reason.trim() }),
        { title: 'Revertendo pagamento', processingMessage: 'Corrigindo parcela, venda e boleto.', successMessage: 'Pagamento revertido para A Receber.', errorMessage: (error: any) => error.response?.data?.message || 'Erro ao reverter pagamento' },
      )
      await load()
    } catch (error: any) {
      setError(error.response?.data?.message || 'Erro ao reverter pagamento')
    }
  }

  function openReissueModal(payment: ReissueTarget) {
    setReissuingPayment(payment)
    setReissueDueDate('')
    setReissueValue(String(payment.value))
    setError('')
  }

  async function confirmReissue() {
    if (!reissuingPayment || reissuing) return
    if (!reissueDueDate || reissueDueDate < todayForPayment()) {
      setError('Escolha uma nova data de vencimento a partir de hoje')
      return
    }
    setReissuing(true)
    setError('')
    try {
      const value = parseFloat(reissueValue)
      const res = await api.post(`/inter/payments/${reissuingPayment.id}/reissue`, {
        dueDate: reissueDueDate,
        value: Number.isFinite(value) && value > 0 ? value : undefined,
      })
      notify('Boleto reemitido com sucesso.', 'success')
      setReviewSaleId(res.data.saleId)
      setReissuingPayment(null)
      await Promise.all([load(), activeTab === 'inadimplentes' ? loadOverdue() : Promise.resolve()])
    } catch (error: any) {
      setError(error.response?.data?.message || 'Erro ao reemitir boleto')
    } finally {
      setReissuing(false)
    }
  }

  function documentActions(saleId?: string) {
    if (!saleId || (!isAdmin && !isFinanceiro)) return []
    return [
      { label: 'Enviar docs por e-mail', icon: <Mail className="w-4 h-4 text-cyan-600" />, onClick: () => setDocumentTarget({ saleId, channel: 'email' }) },
      { label: 'Enviar docs por WhatsApp', icon: <MessageCircle className="w-4 h-4 text-green-600" />, onClick: () => setDocumentTarget({ saleId, channel: 'whatsapp' }) },
    ]
  }

  function openAdjustModal(payment: Payment) {
    setAdjustingPayment(payment)
    setAdjustValue(Number(payment.receivedValue || payment.value).toFixed(2))
    setAdjustNote('')
  }

  async function confirmAdjust() {
    if (!adjustingPayment) return
    const value = Number(String(adjustValue).replace(',', '.'))
    if (!Number.isFinite(value) || value <= 0) { setError('Informe um valor recebido válido'); return }
    setAdjusting(true)
    setError('')
    try {
      // Só corrige o valor registrado NO SISTEMA - nada é enviado ao Banco Inter.
      await runOperation(
        () => api.patch(`/inter/payments/${adjustingPayment.id}/received-value`, { receivedValue: value, note: adjustNote.trim() || undefined }),
        { title: 'Corrigindo valor recebido', processingMessage: 'Atualizando o financeiro.', successMessage: 'Valor recebido corrigido. O financeiro já reflete a multa e os juros.', errorMessage: (error: any) => error.response?.data?.message || 'Erro ao corrigir o valor recebido' },
      )
      setAdjustingPayment(null)
      await load()
    } catch (e: any) {
      setError(e.response?.data?.message || 'Erro ao corrigir o valor recebido')
    } finally {
      setAdjusting(false)
    }
  }

  async function reconcileInter() {
    setReconciling(true)
    setError('')
    try {
      await trackAction('Conciliando pagamentos...', api.post('/inter/reconcile'), 'Conciliação concluída!')
      load()
    } catch (e: any) {
      setError(e.response?.data?.message || 'Erro ao conciliar pagamentos')
    } finally {
      setReconciling(false)
    }
  }

  async function clearCancelled() {
    const cancelledCount = payments.filter(p => p.status === 'cancelado').length
    if (cancelledCount === 0) return
    if (!await confirmAction({ title: 'Limpar cancelados', message: `Remove ${cancelledCount} pagamento(s) cancelado(s) da tela. Isso não afeta nenhum registro financeiro real, apenas limpa a lista.`, confirmLabel: 'Limpar', danger: true })) return
    try {
      await runOperation(
        () => api.delete('/inter/payments/cancelled'),
        { title: 'Limpando cancelados', processingMessage: 'Removendo pagamentos cancelados.', successMessage: (response: any) => `${response.data.deleted} pagamento(s) removido(s).`, errorMessage: (error: any) => error.response?.data?.message || 'Erro ao limpar' },
      )
      await load()
    } catch (error: any) {
      setError(error.response?.data?.message || 'Erro ao limpar cancelados')
    }
  }

  // ==================== CONTAS A PAGAR (débitos) ====================
  function openNewBill() {
    setEditingBill(null)
    setBillForm({ type: '', supplierId: '', customerId: '', description: '', value: '', dueDate: '', category: '', installments: '1', barcode: '', documentNumber: '', paymentMethod: '', observations: '', isFixedCost: false, recurringMonths: '12' })
    setError(''); setShowBillModal(true)
  }

  function openEditBill(b: Bill) {
    setEditingBill(b)
    setBillForm({
      type: (b.type as 'pagar' | 'receber') || 'pagar', supplierId: b.supplierId || '', customerId: b.customerId || '', description: b.description,
      value: String(b.value), dueDate: b.dueDate,
      category: b.category || '', installments: String(b.installments),
      barcode: b.barcode || '', documentNumber: b.documentNumber || '',
      paymentMethod: b.paymentMethod || '', observations: b.observations || '',
      isFixedCost: b.isFixedCost || false, recurringMonths: '12'
    })
    setError(''); setShowBillModal(true)
  }

  async function saveBill() {
    if (!billForm.type) { setError('Escolha se é uma conta a pagar ou a receber'); return }
    if (!billForm.description || !billForm.value || !billForm.dueDate) {
      setError('Descrição, valor e vencimento são obrigatórios'); return
    }
    setSaving(true)
    try {
      const payload: any = {
        type: billForm.type,
        supplierId: (billForm.type === 'pagar' && billForm.supplierId) || null,
        customerId: (billForm.type === 'receber' && billForm.customerId) || null,
        description: billForm.description.trim(),
        value: parseFloat(billForm.value),
        dueDate: billForm.dueDate,
        category: billForm.category || null,
        installments: parseInt(billForm.installments) || 1,
        barcode: billForm.barcode || null,
        documentNumber: billForm.documentNumber || null,
        paymentMethod: billForm.paymentMethod || null,
        observations: billForm.observations || null,
      }
      if (!editingBill && billForm.isFixedCost) {
        payload.isFixedCost = true
        payload.recurringMonths = parseInt(billForm.recurringMonths) || 12
      }
      if (editingBill) {
        await api.patch('/bills/' + editingBill.id, payload)
      } else {
        await api.post('/bills', payload)
      }
      setShowBillModal(false); load()
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao salvar') }
    finally { setSaving(false) }
  }

  function openPay(b: Bill) {
    setPayingBill(b)
    setPayRequestKey(crypto.randomUUID())
    setPayValue(String(b.value))
    setPayMethod(b.paymentMethod || 'pix')
    setShowPayModal(true)
  }

  async function confirmPay() {
    if (!payingBill) return
    try {
      await api.patch('/bills/' + payingBill.id + '/pay', {
        paymentMethod: payMethod,
        paidValue: parseFloat(payValue) || Number(payingBill.value),
      }, { headers: { 'Idempotency-Key': payRequestKey || crypto.randomUUID() } })
      setShowPayModal(false); load()
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao pagar') }
  }

  async function cancelBill(id: string) {
    if (!await confirmAction({ title: 'Cancelar conta', message: 'Cancelar esta conta a pagar?', confirmLabel: 'Cancelar conta', danger: true })) return
    try { await trackAction('Cancelando conta...', api.patch('/bills/' + id + '/cancel'), 'Conta cancelada!'); load() }
    catch (e: any) { setError(e.response?.data?.message || 'Erro ao cancelar') }
  }

  async function revertBillPayment(bill: Bill) {
    const reason = window.prompt('Motivo da reversão (obrigatório) - ex: valor lançado errado, paguei com juros')
    if (reason === null) return
    if (!reason.trim()) { setError('Informe o motivo da reversão'); return }
    if (!await confirmAction({ title: 'Reverter pagamento', message: `Isso desfaz a última baixa de "${bill.description}" e volta a conta para pendente/parcial, pra você poder pagar de novo com o valor certo.`, confirmLabel: 'Reverter', danger: true })) return
    try {
      await trackAction('Revertendo pagamento...', api.patch(`/bills/${bill.id}/revert-payment`, { reason: reason.trim() }), 'Pagamento revertido.')
      load()
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao reverter pagamento') }
  }

  async function removeBill(id: string) {
    if (!await confirmAction({ title: 'Excluir conta', message: 'Excluir esta conta permanentemente?', confirmLabel: 'Excluir', danger: true })) return
    try { await trackAction('Excluindo conta...', api.delete('/bills/' + id), 'Conta excluída!'); load() }
    catch (e: any) { setError(e.response?.data?.message || 'Erro ao excluir') }
  }

  // ==================== FORNECEDORES ====================
  function openNewSupplier() {
    setEditingSupplier(null)
    setSupplierForm({ name: '', cpfCnpj: '', phone: '', email: '', address: '', city: '', uf: '', cep: '', contactPerson: '', observations: '' })
    setError(''); setShowSupplierModal(true)
  }

  function openEditSupplier(s: Supplier) {
    setEditingSupplier(s)
    setSupplierForm({
      name: s.name, cpfCnpj: s.cpfCnpj || '', phone: s.phone || '',
      email: s.email || '', address: s.address || '', city: s.city || '',
      uf: s.uf || '', cep: s.cep || '', contactPerson: s.contactPerson || '',
      observations: s.observations || ''
    })
    setError(''); setShowSupplierModal(true)
  }

  async function saveSupplier() {
    if (!supplierForm.name.trim()) { setError('Nome do fornecedor é obrigatório'); return }
    setSaving(true)
    try {
      if (editingSupplier) {
        await api.patch('/suppliers/' + editingSupplier.id, supplierForm)
      } else {
        await api.post('/suppliers', supplierForm)
      }
      setShowSupplierModal(false); loadSuppliersAndAlerts()
    } catch (e: any) { setError(e.response?.data?.message || 'Erro ao salvar fornecedor') }
    finally { setSaving(false) }
  }

  async function removeSupplier(id: string) {
    if (!await confirmAction({ title: 'Excluir fornecedor', message: 'Excluir este fornecedor?', confirmLabel: 'Excluir', danger: true })) return
    try { await trackAction('Excluindo fornecedor...', api.delete('/suppliers/' + id), 'Fornecedor excluído!'); loadSuppliersAndAlerts() }
    catch (e: any) { setError(e.response?.data?.message || 'Erro ao excluir') }
  }

  // ==================== LANÇAMENTOS (unificado) ====================
  const billsPagar = useMemo(() => bills.filter(b => b.type !== 'receber'), [bills])
  const billsReceber = useMemo(() => bills.filter(b => b.type === 'receber'), [bills])

  const ledgerRows: LedgerRow[] = useMemo(() => [
    ...payments.map(p => ({ kind: 'credito' as const, source: 'inter' as const, data: p })),
    ...billsReceber.map(b => ({ kind: 'credito' as const, source: 'manual' as const, data: b })),
    ...billsPagar.map(b => ({ kind: 'debito' as const, source: 'manual' as const, data: b })),
  ].sort((a, b) => (a.data.dueDate || '').localeCompare(b.data.dueDate || '')), [payments, billsReceber, billsPagar])

  const filteredRows = ledgerRows.filter(row => {
    if (row.source === 'inter' && !showPaymentInLedger(row.data, statusFilter)) return false
    if (typeFilter && row.kind !== typeFilter) return false
    if (statusFilter && row.data.status !== statusFilter) return false
    if (!search) return true
    const s = search.toLowerCase()
    if (row.source === 'inter') {
      const p = row.data
      return (p.customerName || '').toLowerCase().includes(s) ||
        (p.codigoSolicitacao || '').includes(s) ||
        (p.customerDoc || '').includes(s) ||
        String(p.invoiceNumber || '').toLowerCase().includes(s)
    }
    const b = row.data
    return (b.description || '').toLowerCase().includes(s) ||
      (b.supplier?.name || '').toLowerCase().includes(s) ||
      (b.customer?.name || '').toLowerCase().includes(s) ||
      (b.documentNumber || '').toLowerCase().includes(s)
  })

  // Volta pra primeira leva de 10 sempre que o filtro/mes muda o resultado, senao a rolagem
  // infinita ficaria "adiantada" mostrando linhas de mais que nao batem com o novo filtro.
  useEffect(() => { setVisibleCount(LEDGER_PAGE_SIZE) }, [month, search, typeFilter, statusFilter])

  useEffect(() => {
    const el = loadMoreRef.current
    if (!el) return
    const observer = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting) {
        setVisibleCount(c => Math.min(c + LEDGER_PAGE_SIZE, filteredRows.length))
      }
    }, { rootMargin: '200px' })
    observer.observe(el)
    return () => observer.disconnect()
  }, [filteredRows.length])

  const visibleRows = filteredRows.slice(0, visibleCount)

  const paymentAmount = (p: Payment) => (p.status === 'pago' && p.receivedValue ? Number(p.receivedValue) : Number(p.value))
  const totalRecebido = payments.filter(p => p.status === 'pago').reduce((s, p) => s + paymentAmount(p), 0)
    + billsReceber.filter(b => ['pago', 'parcial'].includes(b.status)).reduce((s, b) => s + Number(b.paidValue || (b.status === 'pago' ? b.value : 0)), 0)
  const totalAReceber = payments.filter(p => ['pendente', 'a_receber', 'vencido'].includes(p.status)).reduce((s, p) => s + Number(p.value), 0)
    + billsReceber.filter(b => ['pendente', 'vencido', 'parcial'].includes(b.status)).reduce((s, b) => s + (Number(b.value) - Number(b.paidValue || 0)), 0)
  const totalPago = billsPagar.filter(b => ['pago', 'parcial'].includes(b.status)).reduce((s, b) => s + Number(b.paidValue || (b.status === 'pago' ? b.value : 0)), 0)
  const totalAPagar = billsPagar.filter(b => ['pendente', 'vencido', 'parcial'].includes(b.status)).reduce((s, b) => s + (Number(b.value) - Number(b.paidValue || 0)), 0)
  // Total de créditos/débitos do mês = só o que já foi efetivamente recebido/pago, igual ao
  // "Recebido"/"Pago" da linha de baixo - antes somava também o que ainda estava pendente/a
  // vencer, o que fazia o card de cima mostrar um valor maior que o que realmente entrou/saiu.
  const totalCreditos = totalRecebido
  const totalDebitos = totalPago
  // Caixa líquido = só o que já entrou e já saiu de fato (recebido - pago), não projeção do que falta.
  const saldo = totalRecebido - totalPago

  const tabItems: { key: Tab; label: string; icon: any }[] = [
    { key: 'lancamentos', label: 'Lançamentos', icon: Receipt },
    { key: 'inadimplentes', label: 'Inadimplentes', icon: AlertTriangle },
    { key: 'fornecedores', label: 'Fornecedores', icon: Users },
    { key: 'relatorio', label: 'Relatório', icon: TrendingUp },
  ]

  return (
    <div>
      <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Contas a Pagar e Receber</h1>
          <p className="text-sm text-gray-500 mt-1">Boletos, PIX e contas de fornecedores em um só lugar</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {activeTab === 'lancamentos' && (
            <>
              {payments.some(p => p.status === 'cancelado') && (
                <button onClick={clearCancelled} className="btn btn-secondary flex items-center gap-2 text-red-600" title="Remove os pagamentos cancelados da tela">
                  <Trash2 className="w-4 h-4" /> Limpar Cancelados
                </button>
              )}
              <button onClick={reconcileInter} disabled={reconciling} className="btn btn-secondary flex items-center gap-2">
                <RefreshCw className={'w-4 h-4 ' + (reconciling ? 'animate-spin' : '')} /> Conciliar Inter
              </button>
              <button onClick={openNewBill} className="btn btn-primary flex items-center gap-2">
                <Plus className="w-4 h-4" /> Nova Conta
              </button>
              <button onClick={load} className="btn btn-secondary flex items-center gap-2"><RefreshCw className="w-4 h-4" /> Atualizar</button>
            </>
          )}
          {activeTab === 'fornecedores' && (
            <button onClick={openNewSupplier} className="btn btn-primary flex items-center gap-2">
              <Plus className="w-4 h-4" /> Novo Fornecedor
            </button>
          )}
        </div>
      </div>

      {/* Navegador de mês */}
      <div className="card mb-6 flex items-center justify-center gap-4 py-3">
        <button onClick={() => setMonth(m => shiftMonth(m, -1))} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700" title="Mês anterior">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <span className="text-base font-semibold text-gray-900 dark:text-white capitalize min-w-48 text-center">{monthLabel(month)}</span>
        <button onClick={() => setMonth(m => shiftMonth(m, 1))} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700" title="Próximo mês">
          <ChevronRight className="w-5 h-5" />
        </button>
        {month !== currentMonth() && (
          <button onClick={() => setMonth(currentMonth())} className="text-xs text-primary-600 hover:underline ml-2">voltar para o mês atual</button>
        )}
      </div>

      {/* Resumo do mês */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
        <div className="card flex items-center gap-3 py-4 border-l-4 border-l-green-500">
          <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center"><ArrowDownCircle className="w-5 h-5 text-green-600" /></div>
          <div>
            <p className="text-xs text-gray-500">Total de Créditos (mês)</p>
            <p className="text-xl font-bold text-green-600">{formatCurrency(totalCreditos)}</p>
          </div>
        </div>
        <div className="card flex items-center gap-3 py-4 border-l-4 border-l-red-500">
          <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center"><ArrowUpCircle className="w-5 h-5 text-red-600" /></div>
          <div>
            <p className="text-xs text-gray-500">Total de Débitos (mês)</p>
            <p className="text-xl font-bold text-red-600">{formatCurrency(totalDebitos)}</p>
          </div>
        </div>
        <div className={'card flex items-center gap-3 py-4 border-l-4 ' + (saldo >= 0 ? 'border-l-green-500' : 'border-l-red-500')}>
          <div className={'w-10 h-10 rounded-lg flex items-center justify-center ' + (saldo >= 0 ? 'bg-green-100' : 'bg-red-100')}><DollarSign className={'w-5 h-5 ' + (saldo >= 0 ? 'text-green-600' : 'text-red-600')} /></div>
          <div>
            <p className="text-xs text-gray-500">Valor Líquido em Caixa</p>
            <p className={'text-xl font-bold ' + (saldo >= 0 ? 'text-green-600' : 'text-red-600')}>{formatCurrency(saldo)}</p>
          </div>
        </div>
      </div>

      {/* KPI Cards - detalhamento */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="card flex items-center gap-3 py-3">
          <div className="w-9 h-9 bg-green-100 rounded-lg flex items-center justify-center"><ArrowDownCircle className="w-4 h-4 text-green-600" /></div>
          <div>
            <p className="text-xs text-gray-500">Recebido</p>
            <p className="text-lg font-bold text-green-600">{formatCurrency(totalRecebido)}</p>
          </div>
        </div>
        <div className="card flex items-center gap-3 py-3">
          <div className="w-9 h-9 bg-blue-100 rounded-lg flex items-center justify-center"><Clock className="w-4 h-4 text-blue-600" /></div>
          <div>
            <p className="text-xs text-gray-500">A Receber</p>
            <p className="text-lg font-bold text-blue-600">{formatCurrency(totalAReceber)}</p>
          </div>
        </div>
        <div className="card flex items-center gap-3 py-3">
          <div className="w-9 h-9 bg-red-100 rounded-lg flex items-center justify-center"><ArrowUpCircle className="w-4 h-4 text-red-600" /></div>
          <div>
            <p className="text-xs text-gray-500">Pago</p>
            <p className="text-lg font-bold text-red-600">{formatCurrency(totalPago)}</p>
          </div>
        </div>
        <div className="card flex items-center gap-3 py-3">
          <div className="w-9 h-9 bg-yellow-100 rounded-lg flex items-center justify-center"><AlertTriangle className="w-4 h-4 text-yellow-600" /></div>
          <div>
            <p className="text-xs text-gray-500">A Pagar</p>
            <p className="text-lg font-bold text-yellow-600">{formatCurrency(totalAPagar)}</p>
          </div>
        </div>
      </div>

      {/* Alerts */}
      {activeTab === 'lancamentos' && (alerts.overdue.length > 0 || alerts.upcoming.length > 0) && (
        <div className="card mb-6 border-l-4 border-l-orange-400">
          <h3 className="font-semibold text-gray-900 dark:text-white mb-3 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-orange-500" /> Alertas de contas a pagar
          </h3>
          <div className="space-y-2">
            {alerts.overdue.length > 0 && (
              <div className="p-3 bg-red-50 rounded-lg">
                <p className="text-sm font-medium text-red-700">
                  {alerts.overdue.length} conta(s) vencida(s) — Total: {formatCurrency(alerts.overdue.reduce((s, b) => s + Number(b.value), 0))}
                </p>
                <div className="mt-1 text-xs text-red-600 space-y-0.5">
                  {alerts.overdue.slice(0, 5).map(b => (
                    <p key={b.id}>{b.supplier?.name} — {b.description} — {formatCurrency(Number(b.value))} (venc. {formatDate(b.dueDate)})</p>
                  ))}
                  {alerts.overdue.length > 5 && <p>... e mais {alerts.overdue.length - 5}</p>}
                </div>
              </div>
            )}
            {alerts.upcoming.length > 0 && (
              <div className="p-3 bg-yellow-50 rounded-lg">
                <p className="text-sm font-medium text-yellow-700">
                  {alerts.upcoming.length} conta(s) vencendo em breve — Total: {formatCurrency(alerts.upcoming.reduce((s, b) => s + Number(b.value), 0))}
                </p>
                <div className="mt-1 text-xs text-yellow-600 space-y-0.5">
                  {alerts.upcoming.slice(0, 5).map(b => (
                    <p key={b.id}>{b.supplier?.name} — {b.description} — {formatCurrency(Number(b.value))} (venc. {formatDate(b.dueDate)})</p>
                  ))}
                  {alerts.upcoming.length > 5 && <p>... e mais {alerts.upcoming.length - 5}</p>}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 mb-6 overflow-x-auto border-b border-gray-200 dark:border-gray-700">
        {tabItems.map(tab => {
          const Icon = tab.icon
          return (
            <button key={tab.key} onClick={() => setActiveTab(tab.key)}
              className={'px-4 py-2 text-sm font-medium whitespace-nowrap border-b-2 transition-colors flex items-center gap-2 ' +
                (activeTab === tab.key ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500 hover:text-gray-700')}>
              <Icon className="w-4 h-4" /> {tab.label}
            </button>
          )
        })}
      </div>

      {error && <div className="mb-4 p-3 bg-red-50 text-red-700 rounded-lg text-sm">{error} <button onClick={() => setError('')} className="ml-2 underline">fechar</button></div>}

      {/* ==================== TAB: LANÇAMENTOS ==================== */}
      {activeTab === 'lancamentos' && (
        <>
          <div className="card mb-6">
            <div className="flex gap-4 flex-wrap items-end">
              <div className="relative flex-1 min-w-48">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input className="input pl-10" placeholder="Buscar por cliente, fornecedor, código, nota fiscal..." value={search} onChange={e => setSearch(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Tipo</label>
                <select className="input w-36" value={typeFilter} onChange={e => setTypeFilter(e.target.value as any)}>
                  <option value="">Todos</option>
                  <option value="credito">Créditos (recebido)</option>
                  <option value="debito">Débitos (pago)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Status</label>
                <select className="input w-40" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                  <option value="">Todos</option>
                  {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="card overflow-hidden p-0">
            {loading ? (
              <div className="flex justify-center p-8"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" /></div>
            ) : (
              <table className="table">
                <thead className="table-header">
                  <tr>
                    <th className="table-cell font-semibold text-gray-700">Tipo</th>
                    <th className="table-cell font-semibold text-gray-700">Cliente/Fornecedor</th>
                    <th className="table-cell font-semibold text-gray-700">Valor</th>
                    <th className="table-cell font-semibold text-gray-700">Vencimento</th>
                    <th className="table-cell font-semibold text-gray-700">Status</th>
                    <th className="table-cell font-semibold text-gray-700">Documento/NF</th>
                    <th className="table-cell font-semibold text-gray-700">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {filteredRows.length === 0 ? (
                    <tr><td colSpan={7} className="table-cell text-center text-gray-500 py-8">Nenhum lançamento neste mês</td></tr>
                  ) : visibleRows.map(row => row.source === 'inter' ? (
                    <tr key={'c-' + row.data.id} className="hover:bg-gray-50 border-l-2 border-l-green-400">
                      <td className="table-cell">
                        <span className="px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-700">Crédito</span>
                        <p className="text-[10px] text-gray-400 mt-0.5">{row.data.type === 'pix' ? 'PIX' : 'Boleto'} · {row.data.origem === 'contrato' ? 'Contrato' : row.data.origem === 'venda' ? 'Venda' : 'Outro'}</p>
                      </td>
                      <td className="table-cell text-sm font-medium">{row.data.customerName}</td>
                      <td className="table-cell font-semibold text-green-600">+ {formatCurrency(paymentAmount(row.data))}{row.data.status === 'pago' && row.data.receivedValue && Math.abs(Number(row.data.receivedValue) - Number(row.data.value)) > 0.009 && <p className="text-[10px] font-normal text-gray-500">Original {formatCurrency(Number(row.data.value))} + multa/juros {formatCurrency(Number(row.data.receivedValue) - Number(row.data.value))}</p>}</td>
                      <td className="table-cell text-sm">{formatDate(row.data.dueDate)}</td>
                      <td className="table-cell">
                        <span className={'px-2 py-0.5 rounded-full text-xs font-medium ' + (receivableStatusColors[row.data.status] || 'bg-blue-100 text-blue-700')}>{receivableStatusLabels[row.data.status] || row.data.status}</span>
                        {row.data.settledManually && <p className="text-xs text-gray-500 mt-0.5" title={row.data.paymentNote || ''}>Recebido manualmente{row.data.paymentNote ? ` (${row.data.paymentNote})` : ''}</p>}
                        {row.data.superseded && <p className="text-xs text-gray-500 mt-0.5">Substituído por novo boleto</p>}
                      </td>
                      <td className="table-cell text-sm">{row.data.invoiceNumber || '-'}</td>
                      <td className="table-cell">
                        <ActionMenu items={[
                          // Ordem pensada pro fluxo de uso: confirmar que pagou, baixar os documentos
                          // (boleto/NF/XML), e só então as ações que alteram o boleto. Consultar status,
                          // reverter e excluir ficam no fim por serem ações de exceção/correção.
                          { label: 'Confirmar pagamento', icon: <CheckCircle className="w-4 h-4 text-emerald-600" />, onClick: () => markAsReceived(row.data), hidden: ['pago', 'cancelado'].includes(row.data.status) },
                          { label: 'Baixar boleto', icon: <Download className="w-4 h-4 text-orange-600" />, onClick: () => downloadPdf(row.data.codigoSolicitacao), hidden: row.data.type !== 'boleto' || row.data.status === 'cancelado' || !row.data.codigoSolicitacao },
                          { label: 'Baixar nota fiscal', icon: <FileDown className="w-4 h-4 text-indigo-600" />, onClick: () => downloadInvoicePdf(row.data), hidden: !row.data.invoiceId },
                          { label: 'Baixar XML', icon: <FileCode className="w-4 h-4 text-teal-600" />, onClick: () => downloadInvoiceXml(row.data), hidden: !row.data.invoiceId },
                          ...documentActions(row.data.status === 'cancelado' ? undefined : row.data.saleId),
                          { label: 'Reemitir boleto', icon: <CalendarClock className="w-4 h-4 text-purple-600" />, onClick: () => openReissueModal(row.data), hidden: !row.data.saleId || row.data.type !== 'boleto' || row.data.status !== 'vencido' || !row.data.dueDate || row.data.dueDate.slice(0, 10) >= todayForPayment() },
                          { label: 'Cancelar', icon: <XCircle className="w-4 h-4" />, danger: true, onClick: () => cancelPayment(row.data), hidden: !(row.data.type === 'boleto' && !['cancelado', 'pago'].includes(row.data.status)) },
                          { label: 'Consultar status', icon: <RefreshCw className="w-4 h-4 text-green-600" />, onClick: () => checkStatus(row.data.codigoSolicitacao) },
                          { label: 'Corrigir valor recebido', icon: <Edit2 className="w-4 h-4 text-sky-600" />, onClick: () => openAdjustModal(row.data), hidden: row.data.status !== 'pago' },
                          { label: 'Reverter para A Receber', icon: <Undo2 className="w-4 h-4 text-amber-600" />, onClick: () => revertToReceivable(row.data), hidden: !(row.data.status === 'pago' && row.data.origem === 'venda') },
                          { label: 'Excluir da lista', icon: <Trash2 className="w-4 h-4" />, danger: true, onClick: () => deletePayment(row.data), hidden: row.data.status !== 'cancelado' },
                        ]} />
                      </td>
                    </tr>
                  ) : row.kind === 'credito' ? (
                    <tr key={'m-' + row.data.id} className="hover:bg-gray-50 border-l-2 border-l-green-400">
                      <td className="table-cell">
                        <span className="px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-700">Crédito</span>
                        {row.data.category && <p className="text-[10px] text-gray-400 mt-0.5">{row.data.category}</p>}
                      </td>
                      <td className="table-cell text-sm font-medium">
                        {row.data.customer?.name || '-'}
                        <p className="text-xs text-gray-500 truncate max-w-[180px]" title={row.data.description}>{row.data.description}</p>
                      </td>
                      <td className="table-cell font-semibold text-green-600">+ {formatCurrency(Number(row.data.value))}</td>
                      <td className="table-cell text-sm">{formatDate(row.data.dueDate)}</td>
                      <td className="table-cell">
                        <span className={'px-2 py-0.5 rounded-full text-xs font-medium ' + (billStatusColors[row.data.status] || '')}>{billStatusLabels[row.data.status] || row.data.status}</span>
                        {row.data.installments > 1 && <p className="text-xs text-gray-500 mt-0.5">{row.data.installmentNumber}/{row.data.installments}</p>}
                      </td>
                      <td className="table-cell text-sm">{row.data.documentNumber || '-'}</td>
                      <td className="table-cell">
                        <ActionMenu items={[
                          { label: 'Confirmar recebimento', icon: <DollarSign className="w-4 h-4 text-green-600" />, onClick: () => openPay(row.data), hidden: !['pendente', 'vencido', 'parcial'].includes(row.data.status) },
                          { label: 'Editar', icon: <Edit2 className="w-4 h-4 text-blue-600" />, onClick: () => openEditBill(row.data), hidden: !['pendente', 'vencido'].includes(row.data.status) },
                          { label: 'Cancelar', icon: <Ban className="w-4 h-4 text-orange-600" />, onClick: () => cancelBill(row.data.id), hidden: !['pendente', 'vencido'].includes(row.data.status) },
                          { label: 'Reverter pagamento', icon: <Undo2 className="w-4 h-4 text-amber-600" />, onClick: () => revertBillPayment(row.data), hidden: !['pago', 'parcial'].includes(row.data.status) },
                          { label: 'Excluir', icon: <Trash2 className="w-4 h-4" />, danger: true, onClick: () => removeBill(row.data.id), hidden: !isAdmin },
                        ]} />
                      </td>
                    </tr>
                  ) : (
                    <tr key={'d-' + row.data.id} className="hover:bg-gray-50 border-l-2 border-l-red-400">
                      <td className="table-cell">
                        <span className="px-2 py-0.5 rounded text-xs font-medium bg-red-100 text-red-700">Débito</span>
                        {row.data.category && <p className="text-[10px] text-gray-400 mt-0.5">{row.data.category}</p>}
                      </td>
                      <td className="table-cell text-sm font-medium">
                        {row.data.supplier?.name || '-'}
                        <p className="text-xs text-gray-500 truncate max-w-[180px]" title={row.data.description}>{row.data.description}{row.data.isFixedCost && <span className="ml-1 px-1.5 py-0.5 rounded text-[9px] font-semibold bg-purple-100 text-purple-700 align-middle">FIXO</span>}</p>
                      </td>
                      <td className="table-cell font-semibold text-red-600">- {formatCurrency(Number(row.data.value))}</td>
                      <td className="table-cell text-sm">{formatDate(row.data.dueDate)}</td>
                      <td className="table-cell">
                        <span className={'px-2 py-0.5 rounded-full text-xs font-medium ' + (billStatusColors[row.data.status] || '')}>{billStatusLabels[row.data.status] || row.data.status}</span>
                        {row.data.installments > 1 && <p className="text-xs text-gray-500 mt-0.5">{row.data.installmentNumber}/{row.data.installments}</p>}
                      </td>
                      <td className="table-cell text-sm">{row.data.documentNumber || '-'}</td>
                      <td className="table-cell">
                        <ActionMenu items={[
                          { label: 'Pagar', icon: <DollarSign className="w-4 h-4 text-green-600" />, onClick: () => openPay(row.data), hidden: !['pendente', 'vencido', 'parcial'].includes(row.data.status) },
                          { label: 'Editar', icon: <Edit2 className="w-4 h-4 text-blue-600" />, onClick: () => openEditBill(row.data), hidden: !['pendente', 'vencido', 'pago', 'parcial'].includes(row.data.status) },
                          { label: 'Cancelar', icon: <Ban className="w-4 h-4 text-orange-600" />, onClick: () => cancelBill(row.data.id), hidden: !['pendente', 'vencido'].includes(row.data.status) },
                          { label: 'Reverter pagamento', icon: <Undo2 className="w-4 h-4 text-amber-600" />, onClick: () => revertBillPayment(row.data), hidden: !['pago', 'parcial'].includes(row.data.status) },
                          { label: 'Excluir', icon: <Trash2 className="w-4 h-4" />, danger: true, onClick: () => removeBill(row.data.id), hidden: !isAdmin },
                        ]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!loading && visibleCount < filteredRows.length && (
              <div ref={loadMoreRef} className="flex justify-center p-4">
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-primary-600" />
              </div>
            )}
          </div>
        </>
      )}

      {/* ==================== TAB: INADIMPLENTES ==================== */}
      {activeTab === 'inadimplentes' && (
        <div className="card overflow-hidden p-0">
          <div className="flex items-center justify-between gap-2 p-4 pb-2 flex-wrap">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-600" />
              <h3 className="text-sm font-semibold text-red-700">Inadimplentes ({(overdueCustomerFilter ? overdueInstallments.filter(i => i.customer?.id === overdueCustomerFilter.id) : overdueInstallments).length})</h3>
            </div>
            {overdueCustomerFilter && (
              <button onClick={() => setOverdueCustomerFilter(null)} className="text-xs px-2 py-1 bg-red-100 text-red-700 rounded-md hover:bg-red-200 font-medium flex items-center gap-1">
                Filtrado por: {overdueCustomerFilter.name || 'cliente'} <XCircle className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {loadingOverdue ? (
            <div className="flex justify-center p-8"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" /></div>
          ) : (
            <table className="table">
              <thead className="table-header">
                <tr>
                  <th className="table-cell font-semibold text-gray-700">Cliente</th>
                  <th className="table-cell font-semibold text-gray-700">Parcela</th>
                  <th className="table-cell font-semibold text-gray-700">Nota Fiscal</th>
                  <th className="table-cell font-semibold text-gray-700">Valor</th>
                  <th className="table-cell font-semibold text-gray-700">Vencimento</th>
                  <th className="table-cell font-semibold text-gray-700">Dias Atraso</th>
                  <th className="table-cell font-semibold text-gray-700">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {(overdueCustomerFilter ? overdueInstallments.filter(i => i.customer?.id === overdueCustomerFilter.id) : overdueInstallments).length === 0 ? (
                  <tr><td colSpan={7} className="table-cell text-center text-gray-500 py-8">Nenhum inadimplente</td></tr>
                ) : (overdueCustomerFilter ? overdueInstallments.filter(i => i.customer?.id === overdueCustomerFilter.id) : overdueInstallments).map(inst => {
                  const daysOverdue = Math.floor((new Date().getTime() - new Date(inst.dueDate).getTime()) / (1000 * 60 * 60 * 24))
                  const boleto = inst.overdueBoleto
                  return (
                    <tr key={inst.id} className="bg-red-50/50 hover:bg-red-50">
                      <td className="table-cell font-medium text-sm">
                        {inst.account?.saleId ? (
                          <Link to={`/sales?highlight=${inst.account.saleId}`} className="hover:text-primary-600 hover:underline" title="Ver a venda na lista">{inst.customer?.name || '-'}</Link>
                        ) : (inst.customer?.name || '-')}
                      </td>
                      <td className="table-cell text-sm">#{inst.number}</td>
                      <td className="table-cell text-sm">
                        {inst.invoice ? (
                          <Link to={`/fiscal?view=${inst.invoice.id}`} className="text-primary-600 hover:underline font-medium">#{inst.invoice.number}</Link>
                        ) : '-'}
                      </td>
                      <td className="table-cell font-semibold text-red-600">{formatCurrency(Number(inst.value) - Number(inst.paidValue || 0))}</td>
                      <td className="table-cell text-sm text-red-600">{formatDate(inst.dueDate)}</td>
                      <td className="table-cell"><span className="px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-700">{daysOverdue} dias</span></td>
                      <td className="table-cell">
                        <div className="flex items-center gap-2">
                          <button onClick={() => openPayInstallment(inst)} className="btn btn-primary px-3 py-1 text-xs flex items-center gap-1"><DollarSign className="w-3 h-3" /> Pagar</button>
                          {boleto && (isAdmin || isFinanceiro) && (
                            <Button size="sm" variant="secondary" onClick={() => openReissueModal({ ...boleto, customerName: inst.customer?.name || 'Cliente' })}>
                              Reemitir boleto
                            </Button>
                          )}
                          <ActionMenu items={documentActions(inst.account?.saleId)} />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* ==================== TAB: FORNECEDORES ==================== */}
      {activeTab === 'fornecedores' && (
        <div className="card">
          <h3 className="font-semibold text-gray-900 dark:text-white mb-4">Fornecedores Cadastrados ({suppliers.length})</h3>
          {suppliers.length === 0 ? (
            <p className="text-gray-500 text-center py-4">Nenhum fornecedor cadastrado.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead className="table-header">
                  <tr>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Nome</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">CPF/CNPJ</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Telefone</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Email</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Cidade/UF</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Contato</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {suppliers.map(s => (
                    <tr key={s.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                      <td className="table-cell font-medium text-gray-900 dark:text-white">{s.name}</td>
                      <td className="table-cell text-sm text-gray-600">{s.cpfCnpj || '-'}</td>
                      <td className="table-cell text-sm text-gray-600">{s.phone || '-'}</td>
                      <td className="table-cell text-sm text-gray-600">{s.email || '-'}</td>
                      <td className="table-cell text-sm text-gray-600">{s.city ? `${s.city}/${s.uf}` : '-'}</td>
                      <td className="table-cell text-sm text-gray-600">{s.contactPerson || '-'}</td>
                      <td className="table-cell">
                        <div className="flex gap-1">
                          <button onClick={() => openEditSupplier(s)} className="p-1 text-blue-600 hover:bg-blue-50 rounded" title="Editar">
                            <Edit2 className="w-4 h-4" />
                          </button>
                          {isAdmin && (
                            <button onClick={() => removeSupplier(s.id)} className="p-1 text-red-600 hover:bg-red-50 rounded" title="Excluir">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB: RELATÓRIO ==================== */}
      {activeTab === 'relatorio' && (
        <div className="card">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold text-gray-900 dark:text-white">Relatório por Fornecedor</h3>
            <div className="flex items-center gap-3">
              <span className="text-sm text-gray-500 capitalize">{monthLabel(month)}</span>
              <div className="relative">
                <button onClick={() => setReportMenuOpen(open => !open)} className="btn btn-secondary flex items-center gap-2 text-sm" aria-haspopup="menu" aria-expanded={reportMenuOpen} title="Gerar PDF dos lançamentos do período">
                  <FileDown className="w-4 h-4" /> Gerar relatório <ChevronDown className="w-4 h-4" />
                </button>
                {reportMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-10" onClick={() => setReportMenuOpen(false)} />
                    <div role="menu" className="absolute right-0 z-20 mt-2 w-60 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
                      <button role="menuitem" onClick={() => downloadCashFlowReport('all')} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50">
                        <FileDown className="w-4 h-4 text-gray-500" /> Relatório completo
                      </button>
                      <button role="menuitem" onClick={() => downloadCashFlowReport('credits')} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50">
                        <ArrowDownCircle className="w-4 h-4 text-green-600" /> Somente créditos
                      </button>
                      <button role="menuitem" onClick={() => downloadCashFlowReport('debits')} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50">
                        <ArrowUpCircle className="w-4 h-4 text-red-600" /> Somente débitos
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
          {report.length === 0 ? (
            <p className="text-gray-500 text-center py-4">Nenhum dado disponível.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead className="table-header">
                  <tr>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Fornecedor</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Qtd Contas</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Total</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Pago</th>
                    <th className="table-cell font-semibold text-gray-700 dark:text-gray-300">Pendente</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {report.map(r => (
                    <tr key={r.supplierId} className="hover:bg-gray-50 dark:hover:bg-gray-700/50">
                      <td className="table-cell font-medium text-gray-900 dark:text-white">{r.supplierName || 'Sem fornecedor'}</td>
                      <td className="table-cell text-gray-600">{r.totalBills}</td>
                      <td className="table-cell font-semibold">{formatCurrency(Number(r.totalValue))}</td>
                      <td className="table-cell text-green-600 font-medium">{formatCurrency(Number(r.totalPaid))}</td>
                      <td className="table-cell text-red-600 font-medium">{formatCurrency(Number(r.totalPending))}</td>
                    </tr>
                  ))}
                  <tr className="bg-gray-50 dark:bg-gray-700 font-semibold">
                    <td className="table-cell">TOTAL</td>
                    <td className="table-cell">{report.reduce((s, r) => s + Number(r.totalBills), 0)}</td>
                    <td className="table-cell">{formatCurrency(report.reduce((s, r) => s + Number(r.totalValue), 0))}</td>
                    <td className="table-cell text-green-600">{formatCurrency(report.reduce((s, r) => s + Number(r.totalPaid), 0))}</td>
                    <td className="table-cell text-red-600">{formatCurrency(report.reduce((s, r) => s + Number(r.totalPending), 0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== MODAL: CORRIGIR VALOR RECEBIDO ==================== */}
      {adjustingPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md mx-4">
            <div className="flex items-center justify-between p-6 border-b border-gray-100">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Corrigir valor recebido</h2>
                <p className="text-sm text-gray-500 mt-0.5">{adjustingPayment.customerName}</p>
              </div>
              <button onClick={() => setAdjustingPayment(null)} className="text-gray-400 hover:text-gray-600"><XCircle className="w-5 h-5" /></button>
            </div>
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-500">Valor original</p><p className="font-semibold text-gray-900">{formatCurrency(Number(adjustingPayment.value))}</p></div>
                <div className="rounded-lg bg-gray-50 p-3"><p className="text-xs text-gray-500">Recebido (registrado)</p><p className="font-semibold text-gray-900">{formatCurrency(Number(adjustingPayment.receivedValue || adjustingPayment.value))}</p></div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Valor realmente recebido (R$)</label>
                <input type="number" step="0.01" min="0" className="input" value={adjustValue} onChange={e => setAdjustValue(e.target.value)} />
                {Number(adjustValue) > Number(adjustingPayment.value) + 0.009 && (
                  <p className="mt-1 text-xs text-gray-500">Multa e juros: {formatCurrency(Number(adjustValue) - Number(adjustingPayment.value))}</p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Observação (opcional)</label>
                <input className="input" value={adjustNote} onChange={e => setAdjustNote(e.target.value)} placeholder="Ex.: pago com 5 dias de atraso" />
              </div>
              <p className="text-xs text-gray-500">Corrige apenas o valor registrado no sistema, para o financeiro (caixa, DRE e relatórios) bater com o que entrou. Nada é alterado no banco. O valor não pode ser menor que o original.</p>
            </div>
            <div className="flex justify-end gap-3 p-6 border-t border-gray-100">
              <button onClick={() => setAdjustingPayment(null)} className="btn btn-secondary">Cancelar</button>
              <button onClick={confirmAdjust} disabled={adjusting} className="btn btn-primary flex items-center gap-2">
                {adjusting ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <Check className="w-4 h-4" />}
                {adjusting ? 'Salvando...' : 'Salvar valor'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: REEMITIR BOLETO ==================== */}
      {reissuingPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md mx-4">
            <div className="flex items-center justify-between p-6 border-b border-gray-100">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Reemitir boleto</h2>
                <p className="text-sm text-gray-500 mt-0.5">{reissuingPayment.customerName} - R$ {Number(reissuingPayment.value).toFixed(2)}</p>
              </div>
              <button disabled={reissuing} aria-label="Fechar reemissão" onClick={() => setReissuingPayment(null)} className="text-gray-400 hover:text-gray-600"><XCircle className="w-5 h-5" /></button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-gray-600 bg-purple-50 p-3 rounded-lg">O boleto atual será cancelado automaticamente e um novo será gerado com a data (e valor, se alterado) abaixo.</p>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Nova data de vencimento *</label>
                <input type="date" className="input" min={todayForPayment()} value={reissueDueDate} onChange={e => setReissueDueDate(e.target.value)} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Valor (opcional - deixe igual para manter)</label>
                <input type="number" step="0.01" min="0" className="input" value={reissueValue} onChange={e => setReissueValue(e.target.value)} />
              </div>
              {error && <p className="text-sm text-red-600">{error}</p>}
            </div>
            <div className="flex justify-end gap-3 p-6 border-t border-gray-100">
              <button disabled={reissuing} onClick={() => setReissuingPayment(null)} className="btn btn-secondary">Cancelar</button>
              <button onClick={confirmReissue} disabled={reissuing} className="btn btn-primary flex items-center gap-2">
                {reissuing ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <CalendarClock className="w-4 h-4" />}
                {reissuing ? 'Reemitindo...' : 'Reemitir boleto'}
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewSaleId && <ReviewSaleModal saleId={reviewSaleId} onClose={() => setReviewSaleId(null)} />}
      {documentTarget && <PaymentDocumentsModal target={documentTarget} onClose={() => setDocumentTarget(null)} />}

      {/* ==================== MODAL: NOVA/EDITAR CONTA ==================== */}
      {showBillModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                {editingBill ? 'Editar Conta' : 'Nova Conta'}
              </h2>
              <button onClick={() => setShowBillModal(false)}><X className="w-5 h-5 text-gray-500" /></button>
            </div>
            <div className="p-6 space-y-4">
              {error && <div className="p-3 bg-red-50 text-red-700 rounded-lg text-sm">{error}</div>}

              {editingBill && ['pago', 'parcial'].includes(editingBill.status) && (
                <div className="p-3 bg-amber-50 text-amber-800 rounded-lg text-sm">
                  {editingBill.status === 'pago'
                    ? 'Esta conta já está paga. Se você alterar o valor, o pagamento anterior será estornado no caixa e um novo pagamento será lançado com o valor corrigido (ambos com a data de hoje).'
                    : 'Esta conta tem pagamento parcial. O valor pode ser alterado, mas não pode ficar menor que o já pago; o que já foi pago no caixa não muda.'}
                  {' '}Descrição e categoria alteradas valem para a conta; lançamentos de caixa já registrados mantêm os dados antigos.
                </div>
              )}

              {!editingBill && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Essa conta é... *</label>
                  <div className="grid grid-cols-2 gap-3">
                    <button type="button" onClick={() => setBillForm({ ...billForm, type: 'pagar', customerId: '' })}
                      className={'p-3 rounded-lg border-2 text-sm font-medium flex items-center justify-center gap-2 ' + (billForm.type === 'pagar' ? 'border-red-500 bg-red-50 text-red-700' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                      <ArrowUpCircle className="w-4 h-4" /> A Pagar (fornecedor)
                    </button>
                    <button type="button" onClick={() => setBillForm({ ...billForm, type: 'receber', supplierId: '' })}
                      className={'p-3 rounded-lg border-2 text-sm font-medium flex items-center justify-center gap-2 ' + (billForm.type === 'receber' ? 'border-green-500 bg-green-50 text-green-700' : 'border-gray-200 text-gray-600 hover:border-gray-300')}>
                      <ArrowDownCircle className="w-4 h-4" /> A Receber (cliente)
                    </button>
                  </div>
                </div>
              )}

              {billForm.type === 'pagar' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Fornecedor (opcional, deixe em branco para uma despesa avulsa)</label>
                  <select className="input" value={billForm.supplierId} onChange={e => setBillForm({ ...billForm, supplierId: e.target.value })}>
                    <option value="">Sem fornecedor (despesa avulsa)</option>
                    {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              )}
              {billForm.type === 'receber' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Cliente (opcional, deixe em branco para uma receita avulsa)</label>
                  <select className="input" value={billForm.customerId} onChange={e => setBillForm({ ...billForm, customerId: e.target.value })}>
                    <option value="">Sem cliente (receita avulsa)</option>
                    {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Descrição *</label>
                <input className="input" value={billForm.description} onChange={e => setBillForm({ ...billForm, description: e.target.value })} placeholder="Ex: Conta de energia elétrica" />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Valor (R$) *</label>
                  <input className="input" type="number" step="0.01" min="0" value={billForm.value} onChange={e => setBillForm({ ...billForm, value: e.target.value })} placeholder="0.00" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Vencimento *</label>
                  <input className="input" type="date" value={billForm.dueDate} onChange={e => setBillForm({ ...billForm, dueDate: e.target.value })} />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {billForm.type !== 'receber' && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Categoria</label>
                    <select className="input" value={billForm.category} onChange={e => setBillForm({ ...billForm, category: e.target.value })}>
                      <option value="">Selecione...</option>
                      {categories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Parcelas</label>
                  <input className="input" type="number" min="1" max="48" value={billForm.installments} onChange={e => setBillForm({ ...billForm, installments: e.target.value })} disabled={!!editingBill || billForm.isFixedCost} />
                  {!editingBill && !billForm.isFixedCost && parseInt(billForm.installments) > 1 && (
                    <p className="text-xs text-gray-500 mt-1">Valor por parcela: {formatCurrency(parseFloat(billForm.value || '0') / parseInt(billForm.installments || '1'))}</p>
                  )}
                </div>
              </div>

              {!editingBill && billForm.type === 'pagar' && (
                <div className="p-3 bg-gray-50 dark:bg-gray-700/40 rounded-lg space-y-2">
                  <label className="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300">
                    <input type="checkbox" checked={billForm.isFixedCost} onChange={e => setBillForm({ ...billForm, isFixedCost: e.target.checked, installments: '1' })} />
                    Custo fixo (repete todo mês, ex: aluguel, internet)
                  </label>
                  {billForm.isFixedCost && (
                    <div>
                      <label className="block text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">Gerar por quantos meses</label>
                      <input className="input w-32" type="number" min="1" max="60" value={billForm.recurringMonths} onChange={e => setBillForm({ ...billForm, recurringMonths: e.target.value })} />
                      <p className="text-xs text-gray-500 mt-1">Cria {billForm.recurringMonths || 12} contas de {formatCurrency(parseFloat(billForm.value || '0'))} cada, uma por mês a partir do vencimento informado.</p>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Nº Documento</label>
                  <input className="input" value={billForm.documentNumber} onChange={e => setBillForm({ ...billForm, documentNumber: e.target.value })} placeholder="Nota fiscal, boleto..." />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Forma de Pagamento</label>
                  <select className="input" value={billForm.paymentMethod} onChange={e => setBillForm({ ...billForm, paymentMethod: e.target.value })}>
                    <option value="">Selecione...</option>
                    <option value="pix">PIX</option>
                    <option value="boleto">Boleto</option>
                    <option value="transferencia">Transferência</option>
                    <option value="cartao_credito">Cartão Crédito</option>
                    <option value="debito_auto">Débito Automático</option>
                    <option value="dinheiro">Dinheiro</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Código de Barras</label>
                <input className="input" value={billForm.barcode} onChange={e => setBillForm({ ...billForm, barcode: e.target.value })} placeholder="Linha digitável do boleto" />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Observações</label>
                <textarea className="input" rows={2} value={billForm.observations} onChange={e => setBillForm({ ...billForm, observations: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-3 p-6 border-t border-gray-200 dark:border-gray-700">
              <button onClick={() => setShowBillModal(false)} className="btn btn-secondary">Cancelar</button>
              <button onClick={saveBill} disabled={saving} className="btn btn-primary flex items-center gap-2">
                {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <Check className="w-4 h-4" />}
                {editingBill ? 'Salvar' : 'Cadastrar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: PAGAR CONTA ==================== */}
      {showPayModal && payingBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-md mx-4">
            <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{payingBill.type === 'receber' ? 'Confirmar Recebimento' : 'Confirmar Pagamento'}</h2>
              <button onClick={() => setShowPayModal(false)}><X className="w-5 h-5 text-gray-500" /></button>
            </div>
            <div className="p-6 space-y-4">
              <div className="p-3 bg-gray-50 dark:bg-gray-700 rounded-lg">
                <p className="text-sm text-gray-600 dark:text-gray-400">{payingBill.type === 'receber' ? 'Cliente' : 'Fornecedor'}: <strong>{payingBill.type === 'receber' ? payingBill.customer?.name : payingBill.supplier?.name}</strong></p>
                <p className="text-sm text-gray-600 dark:text-gray-400">Descrição: <strong>{payingBill.description}</strong></p>
                <p className="text-sm text-gray-600 dark:text-gray-400">Valor: <strong>{formatCurrency(Number(payingBill.value))}</strong></p>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Valor Pago (R$)</label>
                <input className="input" type="number" step="0.01" min="0" value={payValue} onChange={e => setPayValue(e.target.value)} />
                {parseFloat(payValue) < Number(payingBill.value) && (
                  <p className="text-xs text-yellow-600 mt-1">Pagamento parcial — restante: {formatCurrency(Number(payingBill.value) - parseFloat(payValue || '0'))}</p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Forma de Pagamento</label>
                <select className="input" value={payMethod} onChange={e => setPayMethod(e.target.value)}>
                  <option value="pix">PIX</option>
                  <option value="boleto">Boleto</option>
                  <option value="transferencia">Transferência</option>
                  <option value="cartao_credito">Cartão Crédito</option>
                  <option value="debito_auto">Débito Automático</option>
                  <option value="dinheiro">Dinheiro</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-3 p-6 border-t border-gray-200 dark:border-gray-700">
              <button onClick={() => setShowPayModal(false)} className="btn btn-secondary">Cancelar</button>
              <button onClick={confirmPay} className="btn btn-primary flex items-center gap-2">
                <CreditCard className="w-4 h-4" /> {payingBill.type === 'receber' ? 'Confirmar Recebimento' : 'Confirmar Pagamento'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: PAGAR PARCELA INADIMPLENTE ==================== */}
      {payingInstallment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-md mx-4">
            <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Registrar Pagamento</h2>
              <button onClick={() => setPayingInstallment(null)}><X className="w-5 h-5 text-gray-500" /></button>
            </div>
            <div className="p-6 space-y-4">
              <div className="p-3 bg-gray-50 dark:bg-gray-700/30 rounded-lg">
                <p className="text-sm text-gray-500">Parcela #{payingInstallment.number} - {payingInstallment.customer?.name}</p>
                <p className="text-lg font-bold text-gray-900 dark:text-white">{formatCurrency(Number(payingInstallment.value))}</p>
                {Number(payingInstallment.paidValue) > 0 && <p className="text-xs text-green-600">Já pago: {formatCurrency(Number(payingInstallment.paidValue))}</p>}
                <p className="text-xs text-gray-500">Restante: {formatCurrency(Number(payingInstallment.value) - Number(payingInstallment.paidValue || 0))}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Valor do Pagamento (R$)</label>
                <input className="input" type="number" step="0.01" min="0.01" value={payInstallmentValue} onChange={e => setPayInstallmentValue(e.target.value)} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Forma de Pagamento</label>
                <select className="input" value={payInstallmentMethod} onChange={e => setPayInstallmentMethod(e.target.value)}>
                  <option value="pix">PIX</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao_credito">Cartão Crédito</option>
                  <option value="cartao_debito">Cartão Débito</option>
                  <option value="boleto">Boleto</option>
                  <option value="transferencia">Transferência</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-3 p-6 border-t border-gray-200 dark:border-gray-700">
              <button onClick={() => setPayingInstallment(null)} className="btn btn-secondary">Cancelar</button>
              <button onClick={confirmPayInstallment} disabled={payingInstallmentSaving || !payInstallmentValue || Number(payInstallmentValue) <= 0} className="btn btn-primary flex items-center gap-2 disabled:opacity-50">
                {payingInstallmentSaving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <Check className="w-4 h-4" />} Confirmar Pagamento
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: FORNECEDOR ==================== */}
      {showSupplierModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-xl w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-6 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                {editingSupplier ? 'Editar Fornecedor' : 'Novo Fornecedor'}
              </h2>
              <button onClick={() => setShowSupplierModal(false)}><X className="w-5 h-5 text-gray-500" /></button>
            </div>
            <div className="p-6 space-y-4">
              {error && <div className="p-3 bg-red-50 text-red-700 rounded-lg text-sm">{error}</div>}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Nome *</label>
                  <input className="input" value={supplierForm.name} onChange={e => setSupplierForm({ ...supplierForm, name: e.target.value })} placeholder="Razão social ou nome" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">CPF/CNPJ</label>
                  <input className="input" value={supplierForm.cpfCnpj} onChange={e => setSupplierForm({ ...supplierForm, cpfCnpj: e.target.value })} placeholder="00.000.000/0000-00" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Telefone</label>
                  <input className="input" value={supplierForm.phone} onChange={e => setSupplierForm({ ...supplierForm, phone: e.target.value })} placeholder="(00) 00000-0000" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Email</label>
                  <input className="input" type="email" value={supplierForm.email} onChange={e => setSupplierForm({ ...supplierForm, email: e.target.value })} placeholder="email@fornecedor.com" />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Endereço</label>
                <input className="input" value={supplierForm.address} onChange={e => setSupplierForm({ ...supplierForm, address: e.target.value })} placeholder="Rua, número, bairro" />
              </div>

              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Cidade</label>
                  <input className="input" value={supplierForm.city} onChange={e => setSupplierForm({ ...supplierForm, city: e.target.value })} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">UF</label>
                  <input className="input" maxLength={2} value={supplierForm.uf} onChange={e => setSupplierForm({ ...supplierForm, uf: e.target.value.toUpperCase() })} placeholder="SP" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">CEP</label>
                  <input className="input" value={supplierForm.cep} onChange={e => setSupplierForm({ ...supplierForm, cep: e.target.value })} placeholder="00000-000" />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Pessoa de Contato</label>
                <input className="input" value={supplierForm.contactPerson} onChange={e => setSupplierForm({ ...supplierForm, contactPerson: e.target.value })} />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Observações</label>
                <textarea className="input" rows={2} value={supplierForm.observations} onChange={e => setSupplierForm({ ...supplierForm, observations: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-3 p-6 border-t border-gray-200 dark:border-gray-700">
              <button onClick={() => setShowSupplierModal(false)} className="btn btn-secondary">Cancelar</button>
              <button onClick={saveSupplier} disabled={saving} className="btn btn-primary flex items-center gap-2">
                {saving ? <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" /> : <Check className="w-4 h-4" />}
                {editingSupplier ? 'Salvar' : 'Cadastrar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function PaymentDocumentsModal({ target, onClose }: { target: DocumentTarget; onClose: () => void }) {
  const { notify } = useFeedback()
  const [recipient, setRecipient] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)
  const email = target.channel === 'email'
  const channel = email ? 'e-mail' : 'WhatsApp'

  useEffect(() => {
    let active = true
    api.get(`/sales/${target.saleId}`).then(({ data }) => {
      if (!active) return
      if (data.status === 'cancelado') {
        setLoadFailed(true)
        setError('A venda está cancelada.')
        return
      }
      setRecipient((email ? data.customer?.email : data.customer?.phone) || '')
      const observations = data.observations?.trim()
      setMessage(`Olá ${data.customer?.name || ''},\n\nSeguem em anexo os documentos referentes à sua venda.${observations ? '\n\n' + observations : ''}\n\nAtenciosamente,\nEquipe VGON`)
    }).catch((err: unknown) => {
      if (!active) return
      setLoadFailed(true)
      setError(getErrorMessage(err, 'Erro ao carregar dados da venda'))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [target.saleId, email])

  async function send() {
    if (sending || loading || loadFailed) return
    setSending(true)
    setError('')
    try {
      const endpoint = email ? 'send-documents' : 'send-whatsapp'
      const { data } = await api.post(`/sales/${target.saleId}/${endpoint}`, email ? { body: message } : { phone: recipient.trim() })
      notify(`Envio por ${channel} concluído com ${data.attachments?.length || 0} anexo(s).${data.warning ? ' ' + data.warning : ''}`, data.warning ? 'info' : 'success')
      onClose()
    } catch (err: unknown) {
      setError(getErrorMessage(err, `Erro ao enviar documentos por ${channel}`))
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal open title={`Enviar documentos por ${channel}`} description="Envia os boletos e as notas fiscais disponíveis da venda." onClose={() => { if (!sending) onClose() }}
      footer={<><Button variant="secondary" disabled={sending} onClick={onClose}>Cancelar</Button><Button loading={sending} disabled={loading || loadFailed || (!email && !recipient.trim())} onClick={send}>Enviar</Button></>}>
      {loading && <p className="text-sm text-gray-500">Carregando dados da venda...</p>}
      {!loading && !loadFailed && (email ? (
        <div className="space-y-3">
          <p className="text-sm text-gray-600">E-mail principal do cliente: {recipient || 'Não cadastrado'}</p>
          <label className="block text-sm">Mensagem<textarea className="input mt-1" rows={6} value={message} onChange={e => setMessage(e.target.value)} disabled={sending} /></label>
        </div>
      ) : (
        <label className="block text-sm">Número com DDD<input type="tel" className="input mt-1" value={recipient} onChange={e => setRecipient(e.target.value)} disabled={sending} /></label>
      ))}
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
    </Modal>
  )
}

function ReviewSaleModal({ saleId, onClose }: { saleId: string; onClose: () => void }) {
  const [sale, setSale] = useState<any>(null)
  const [installments, setInstallments] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get('/sales/' + saleId),
      api.get('/financial/accounts/by-sale/' + saleId).catch(() => ({ data: {} })),
    ]).then(([saleRes, accRes]) => {
      setSale(saleRes.data)
      setInstallments(accRes.data?.installmentsList || [])
    }).finally(() => setLoading(false))
  }, [saleId])

  const statusColors: Record<string, string> = { pendente: 'bg-yellow-100 text-yellow-700', pago: 'bg-green-100 text-green-700', parcial: 'bg-blue-100 text-blue-700', vencido: 'bg-red-100 text-red-700', cancelado: 'bg-gray-100 text-gray-700' }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-6 border-b border-gray-100">
          <h2 className="text-lg font-semibold text-gray-900">Revisar venda após reemissão</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><XCircle className="w-5 h-5" /></button>
        </div>
        {loading ? (
          <div className="flex justify-center p-8"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600" /></div>
        ) : !sale ? (
          <p className="p-6 text-sm text-gray-500">Não foi possível carregar a venda.</p>
        ) : (
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div><span className="text-gray-500">Cliente:</span> <strong>{sale.customer?.name}</strong></div>
              <div><span className="text-gray-500">Técnico:</span> <strong>{sale.technician?.name}</strong></div>
              <div><span className="text-gray-500">Total:</span> <strong className="text-green-600">R$ {Number(sale.totalAmount).toFixed(2)}</strong></div>
              <div><span className="text-gray-500">Status:</span> <strong>{sale.status}</strong></div>
            </div>
            {installments.length > 0 && (
              <div>
                <h3 className="text-sm font-semibold text-gray-700 mb-2">Parcelas ({installments.length}x)</h3>
                <table className="table">
                  <thead className="table-header">
                    <tr>
                      <th className="table-cell font-semibold text-gray-700">Parcela</th>
                      <th className="table-cell font-semibold text-gray-700">Valor</th>
                      <th className="table-cell font-semibold text-gray-700">Vencimento</th>
                      <th className="table-cell font-semibold text-gray-700">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {installments.map((inst: any) => (
                      <tr key={inst.id}>
                        <td className="table-cell text-sm">{inst.number}ª parcela</td>
                        <td className="table-cell text-sm">R$ {Number(inst.value).toFixed(2)}</td>
                        <td className="table-cell text-sm">{inst.dueDate ? new Date(inst.dueDate + 'T12:00:00').toLocaleDateString('pt-BR') : '-'}</td>
                        <td className="table-cell"><span className={'px-2 py-0.5 rounded-full text-xs font-medium ' + (statusColors[inst.status] || '')}>{inst.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        <div className="flex justify-end gap-3 p-6 border-t border-gray-100">
          <a href={`/sales/new?edit=${saleId}`} className="btn btn-secondary">Editar venda</a>
          <button onClick={onClose} className="btn btn-primary">Fechar</button>
        </div>
      </div>
    </div>
  )
}
