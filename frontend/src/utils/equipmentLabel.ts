const brands = [
  'Dell', 'Lenovo', 'HP', 'Acer', 'ASUS', 'Samsung', 'Apple', 'Positivo', 'Epson',
  'Brother', 'Canon', 'Lexmark', 'Xerox', 'LG', 'Sony', 'Toshiba', 'MSI', 'Gigabyte',
  'Microsoft', 'Intel', 'Huawei', 'Motorola', 'Xiaomi', 'Philco', 'Multilaser', 'Vaio',
  'Itautec', 'Kyocera', 'Ricoh', 'Zebra', 'Elgin', 'TP-Link', 'AOC', 'JBL',
]
const serial = /\b(?:service\s*tag|s\s*\/?\s*n|serial(?:\s*(?:number|no|n[oº°]?))?|(?:n[uú]mero\s+de\s+)?s[eé]rie)\b[.°º#:\s=-]*/i
const model = /\b(?:model[o0]?(?:\s*(?:number|no|name|n[oº°]?))?|mod|product\s*name|produto)\b[.°º#:\s=-]*/i
const nextField = /\s+(?:p\/n|part\s*n|product\s*(?:id|no|number)|sku|type|mtm|input|rev|made in|fabricado|express service|mfg|mac|voltage|anatel|fcc|date|rating)\b/i
const family = /\b(?:Latitude|OptiPlex|Inspiron|Vostro|Precision|ThinkPad|ThinkCentre|IdeaPad|Yoga|EliteBook|ProBook|Pavilion|LaserJet|DeskJet|Aspire|VivoBook|MacBook|EcoTank)\s+[\w-]+(?:\s+(?:Gen\s*\d+|G\d+|Pro|Air))?/i

export function parseEquipmentLabel(text: string) {
  const lines = text.replace(/[–—]/g, '-').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const normalized = text.replace(/Hewlett[\s-]+Packard/ig, 'HP')
  const brand = brands.find(b => new RegExp('\\b' + b + '\\b', 'i').test(normalized))
    || text.match(/(?:marca|brand|fabricante)\s*[:=-]\s*([a-z0-9-]{2,30})/i)?.[1] || ''
  let serialNumber = ''
  let modelName = ''
  for (const [index, line] of lines.entries()) {
    function value(key: RegExp) {
      const hit = key.exec(line)
      if (!hit) return ''
      const raw = line.slice(hit.index + hit[0].length).trim() || lines[index+1] || ''
      return raw.split(serial)[0].split(model)[0].split(nextField)[0].trim()
    }
    const code = value(serial).match(/^[a-z0-9][a-z0-9./_-]{3,39}(?=\s|$|[|,;])/i)?.[0]
    if (!serialNumber && code && /\d/.test(code)) serialNumber = code.toUpperCase()
    const candidate = value(model).replace(/[|,;]+$/, '').trim()
    if (!modelName && candidate.length >= 2 && candidate.length <= 80 && /[a-z0-9]/i.test(candidate)) modelName = candidate
  }
  return { brand, model: modelName || text.match(family)?.[0] || '', serialNumber }
}
export type EquipmentLabel = ReturnType<typeof parseEquipmentLabel>

