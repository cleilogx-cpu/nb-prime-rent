// Baixa TODOS os arquivos do bucket privado "documents" do Supabase Storage
// (contratos, assinaturas, documentos dos locatários, relatórios de vistoria)
// para uma pasta local, mantendo os caminhos. Usado pelo backup semanal
// (.github/workflows/backup.yml). Sem dependências: só Node 18+ (fetch).
//
// Uso: node scripts/backup-storage.mjs <pasta-de-saida>
// Variáveis: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (segredos do GitHub).
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const BUCKET = 'documents'
const baseUrl = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '')
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
const outDir = process.argv[2]

if (!baseUrl || !key || !outDir) {
  console.error('Uso: SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY definidos; node scripts/backup-storage.mjs <pasta>')
  process.exit(2)
}

const headers = { Authorization: `Bearer ${key}`, apikey: key }

/** Lista uma "pasta" do bucket (pagina de 1000 em 1000). */
async function list(prefix) {
  const items = []
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(`${baseUrl}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    })
    if (!response.ok) throw new Error(`Falha ao listar "${prefix}": HTTP ${response.status}`)
    const page = await response.json()
    items.push(...page)
    if (page.length < 1000) return items
  }
}

/** Todos os arquivos (recursivo). Pasta = item sem id. */
async function walk(prefix = '') {
  const files = []
  for (const item of await list(prefix)) {
    const full = prefix ? `${prefix}/${item.name}` : item.name
    if (item.id === null || item.id === undefined) files.push(...(await walk(full)))
    else files.push(full)
  }
  return files
}

const files = await walk()
let bytes = 0
const failed = []
for (const file of files) {
  try {
    const response = await fetch(`${baseUrl}/storage/v1/object/authenticated/${BUCKET}/${file.split('/').map(encodeURIComponent).join('/')}`, { headers })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const buffer = Buffer.from(await response.arrayBuffer())
    const target = path.join(outDir, BUCKET, file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, buffer)
    bytes += buffer.length
  } catch (error) {
    failed.push(`${file}: ${error.message}`)
  }
}

await mkdir(outDir, { recursive: true })
await writeFile(path.join(outDir, 'arquivos-lista.json'), JSON.stringify({ bucket: BUCKET, total: files.length, baixados: files.length - failed.length, bytes, falhas: failed }, null, 2))
console.log(`Arquivos no bucket: ${files.length} | baixados: ${files.length - failed.length} | ${(bytes / 1048576).toFixed(1)} MB`)
if (failed.length > 0) {
  console.error(`FALHAS (${failed.length}):\n${failed.join('\n')}`)
  process.exit(1)
}
