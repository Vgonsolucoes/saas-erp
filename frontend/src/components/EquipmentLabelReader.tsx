import { useEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, ScanLine } from 'lucide-react'
import type { EquipmentLabel } from '../utils/equipmentLabel'

interface Props {
  files: File[]
  current: EquipmentLabel
  onApply: (fields: EquipmentLabel) => void
  onFiles: (files: File[]) => void
}
const labels = { brand: 'Marca', model: 'Modelo', serialNumber: 'Número de série' }
const keys = Object.keys(labels) as (keyof EquipmentLabel)[]

export function EquipmentLabelReader({ files, current, onApply, onFiles }: Props) {
  const task = useRef<AbortController>()
  const [selected, setSelected] = useState<File>()
  const [preview, setPreview] = useState('')
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [review, setReview] = useState<{fields:EquipmentLabel; confidence:number; text:string}>()
  const [applied, setApplied] = useState(false)

  useEffect(() => () => task.current?.abort(), [])
  useEffect(() => {
    if (!selected) return
    const url = URL.createObjectURL(selected)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [selected])

  function cancel() {
    task.current?.abort()
    setProgress('')
    setReview(undefined)
    setApplied(false)
    setError('')
  }

  async function scan(file: File) {
    cancel()
    setSelected(file)
    const controller = new AbortController()
    task.current = controller
    const timeout = window.setTimeout(() => {
      if (controller.signal.aborted) return
      controller.abort()
      setProgress('')
      setError('Leitura demorada. Tente novamente com uma foto menor ou preencha manualmente.')
    }, 60000)
    controller.signal.addEventListener('abort', () => clearTimeout(timeout), {once:true})
    setProgress('Preparando a leitura…')
    try {
      const { readLabel } = await import('../utils/readLabel')
      if (controller.signal.aborted) return
      const result = await readLabel(file, controller.signal, setProgress)
      if (!controller.signal.aborted) setReview(result)
    } catch {
      if (!controller.signal.aborted) setError('Não foi possível ler a imagem. Tente uma foto JPG ou PNG bem iluminada ou preencha manualmente.')
    } finally {
      clearTimeout(timeout)
      if (!controller.signal.aborted) setProgress('')
    }
  }

  function add(file?: File) {
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > 20*1024*1024 || files.length >= 10) {
      setError('Escolha uma imagem de até 20 MB. Limite de 10 etiquetas.')
      return
    }
    const existing = files.find(f => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)
    if (!existing) onFiles([...files, file])
    void scan(existing || file)
  }

  return <section className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/60 p-4 text-sm dark:border-violet-900 dark:bg-slate-900">
    <h3 className="flex items-center gap-2 font-semibold"><ScanLine size={19}/>Ler etiqueta com IA</h3>
    <p>Enquadre a etiqueta de frente, sem reflexos. A leitura é local e gratuita. Ao salvar a OS, a foto ficará anexada.</p>
    <div className="flex flex-wrap gap-2">
      {[true,false].map(camera => <label key={String(camera)} className={'btn flex cursor-pointer items-center gap-2 focus-within:ring-2 ' + (camera ? 'btn-primary' : 'bg-white text-slate-800 border')}>
        {camera ? <Camera size={16}/> : <ImagePlus size={16}/>}
        {camera ? 'Tirar foto' : 'Escolher imagem'}
        <input type="file" accept="image/*" capture={camera ? 'environment' : undefined} className="sr-only"
          onChange={e => {add(e.target.files?.[0]); e.target.value = ''}} />
      </label>)}
    </div>
    {files.map((file,i) => <div key={i} className="flex items-center gap-3">
      <span className="min-w-0 flex-1 truncate">{file.name}</span>
      <button type="button" className="font-medium underline" onClick={() => scan(file)}>Reler</button>
      <button type="button" className="text-red-600" onClick={() => {
        if (selected === file) {cancel();setSelected(undefined)}
        onFiles(files.filter(f => f !== file))
      }}>Remover</button>
    </div>)}
    {selected && preview && <img className="max-h-56 w-full rounded-lg bg-slate-100 object-contain" src={preview} alt="Etiqueta selecionada" />}
    {progress && <div role="status" className="flex justify-between">{progress}<button type="button" onClick={cancel}>Cancelar leitura</button></div>}
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {review && <>
      <p role="status" className="font-medium">{!Object.values(review.fields).some(Boolean) ? 'Nenhum campo identificado. Tente outra foto ou digite os dados.' :
        review.confidence < 75 ? 'Leitura com baixa confiança. Confira os caracteres na foto.' : 'Confira os dados antes de aplicar, especialmente 0/O e 1/I.'}</p>
      <div className="grid gap-3 sm:grid-cols-3">{keys.map(key => <label key={key}>{labels[key]}
        <input className="input mt-1" maxLength={80} value={review.fields[key]} placeholder="Não identificado"
          onChange={e => setReview({...review,fields:{...review.fields,[key]:e.target.value}})} />
        {current[key] && review.fields[key].trim() && current[key] !== review.fields[key].trim() && <span className="break-words text-amber-700">Substitui {current[key]}</span>}
      </label>)}</div>
      {review.text && <details><summary className="cursor-pointer">Texto reconhecido</summary><pre className="whitespace-pre-wrap break-words text-xs">{review.text}</pre></details>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" disabled={!keys.some(k => review.fields[k].trim())} onClick={() => {
          const next = {...current}
          for (const k of keys) if (review.fields[k].trim()) next[k] = review.fields[k].trim()
          onApply(next)
          setApplied(true)
          setReview(undefined)
        }}>Aplicar à OS</button>
        <button type="button" onClick={cancel}>Ignorar leitura</button>
      </div>
    </>}
    {applied && <p role="status">Dados aplicados. Você pode editar os campos abaixo.</p>}
  </section>
}
