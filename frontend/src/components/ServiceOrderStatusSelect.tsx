import { useState } from 'react'
import { api } from '../services/api'
import { getErrorMessage } from '../services/errors'
import { useFeedback } from './ui'

export interface ServiceOrderStatusOption { id: string; key: string; label: string; color: string; sortOrder: number; isFinal: boolean; active: boolean }

interface Props {
  order: { id: string; number: number; statusKey: string }
  statuses: ServiceOrderStatusOption[]
  // Concluir exige descrição, valores e foto do depois: quem usa o seletor abre o formulário de conclusão.
  onConclude: () => void
  onChanged: () => void
  className?: string
  id?: string
}

export function ServiceOrderStatusSelect({ order, statuses, onConclude, onChanged, className = '', id }: Props) {
  const { notify, confirm } = useFeedback()
  const [saving, setSaving] = useState(false)
  const current = statuses.find(s => s.key === order.statusKey)
  // O status atual entra mesmo se estiver inativo, senão o seletor exibiria outro no lugar dele.
  const options = statuses
    .filter(s => s.active || s.key === order.statusKey)
    .sort((a, b) => a.sortOrder - b.sortOrder)

  async function change(statusKey: string) {
    const target = statuses.find(s => s.key === statusKey)
    if (!target || statusKey === order.statusKey) return
    if (target.key === 'concluida') { onConclude(); return }

    const number = String(order.number).padStart(5, '0')
    if (target.isFinal) {
      const ok = await confirm({ title: `Mudar para "${target.label}"`, message: `Este status encerra a OS #${number}. Deseja continuar?`, confirmLabel: 'Encerrar OS', danger: true })
      if (!ok) return
    } else if (current?.isFinal) {
      const ok = await confirm({ title: 'Reabrir ordem de serviço', message: `A OS #${number} está encerrada e voltará para "${target.label}". Deseja continuar?`, confirmLabel: 'Reabrir OS' })
      if (!ok) return
    }

    setSaving(true)
    try {
      await api.patch(`/service-orders/${order.id}`, { statusKey })
      notify(`Status alterado para "${target.label}"`, 'success')
      onChanged()
    } catch (e: any) {
      notify(getErrorMessage(e, 'Erro ao atualizar status'), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <select
      id={id}
      className={`input ${className}`}
      aria-label={`Alterar status da OS ${order.number}`}
      value={order.statusKey}
      disabled={saving}
      onChange={e => change(e.target.value)}
    >
      {!current && <option value={order.statusKey}>{order.statusKey}</option>}
      {options.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
    </select>
  )
}
