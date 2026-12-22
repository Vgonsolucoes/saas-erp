import { createWorker, OEM, PSM } from 'tesseract.js'
import { parseEquipmentLabel } from './equipmentLabel'

export async function readLabel(file: File, signal: AbortSignal, status: (message: string) => void) {
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(2, 2200 / Math.max(image.width, image.height))
    canvas.width = Math.round(image.width * scale)
    canvas.height = Math.round(image.height * scale)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.filter = 'grayscale(1) contrast(125%)'
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  } finally { image.close() }
  signal.throwIfAborted()
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/tesseract-core-lstm.wasm.js',
    langPath: '/ocr', workerBlobURL: false, cacheMethod: 'none',
    errorHandler: () => {},
    logger: event => {
      if (!signal.aborted && event.status === 'recognizing text') status('Lendo etiqueta · ' + Math.round(event.progress * 100) + '%')
    },
  })
  const stop = () => { void worker.terminate() }
  signal.addEventListener('abort',stop)
  try {
    signal.throwIfAborted()
    await worker.setParameters({tessedit_pageseg_mode: PSM.SPARSE_TEXT})
    const result = await worker.recognize(canvas)
    return { fields: parseEquipmentLabel(result.data.text), text: result.data.text, confidence: result.data.confidence }
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}
