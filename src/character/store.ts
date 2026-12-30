import { unzlibSync, zlibSync } from 'fflate'
import { SIZE, hex, toHex, type Coat } from '../coat/Coat'
import { packBody, unpackBody, type SavedBody } from './body'
import { packLayers, unpackLook, type SavedLayers } from '../coat/look'

/** A saved cat. The same record is stored in the browser, exported as a file, and later sent between players. */
export interface CharacterFile { format: 'undergrowth-cat'; version: 2; id: string; name: string; updated: string; body?: SavedBody; coat: { atlas: 'adult-2'; size: number; skin: string; base: string; layers?: SavedLayers; ears?: string; nose?: string; paint: string } }

const pipe = async (d: Uint8Array, t: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([d as BlobPart]).stream().pipeThrough(t as any)).arrayBuffer())
// The browser's own compressor runs off the main thread. Safari before 16.4 lacks it, so fall back to script.
const squeeze = async (d: Uint8Array) => (typeof CompressionStream === 'function' ? pipe(d, new CompressionStream('deflate')) : zlibSync(d, { level: 3 }))
const expand = async (d: Uint8Array) => (typeof DecompressionStream === 'function' ? pipe(d, new DecompressionStream('deflate')) : unzlibSync(d))
const b64 = (d: Uint8Array) => { let s = ''; for (let i = 0; i < d.length; i += 32768) s += String.fromCharCode(...d.subarray(i, i + 32768)); return btoa(s) }
export const newId = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')

export async function pack(id: string, name: string, coat: Coat): Promise<CharacterFile> {
  const raw = new Uint8Array(coat.paint) // snapshot, so painting can go on while it compresses
  const base = toHex(coat.look.base), skin = coat.look.skin, layers = packLayers(coat.look), body = packBody(coat.look.body), ears = coat.look.ears ? toHex(coat.look.ears) : '', nose = coat.look.nose ? toHex(coat.look.nose) : ''
  return { format: 'undergrowth-cat', version: 2, id, name, updated: new Date().toISOString(), body, coat: { atlas: 'adult-2', size: SIZE, skin, base, layers, ears, nose, paint: b64(await squeeze(raw)) } }
}
/** False for cats painted before the coat map changed. They stay saved, but cannot be worn. */
export const usable = (f: CharacterFile) => f?.version === 2 && f.coat?.atlas === 'adult-2' && f.coat.size === SIZE
export async function unpack(f: CharacterFile) {
  if (f?.format !== 'undergrowth-cat') throw new Error('That file is not an Undergrowth cat.')
  if (!usable(f)) throw new Error('That cat was painted on the earlier body, so its markings would not line up on this one.')
  if (!/^#[0-9a-f]{6}$/i.test(f.coat.base) || !/^[A-Za-z]{0,30}$/.test(f.coat.skin)) throw new Error('That cat file is damaged.')
  const bare = (c?: string) => (/^#[0-9a-f]{6}$/i.test(c ?? '') ? hex(c!) : null), look = { ...unpackLook(f.coat.skin, f.coat.base, f.coat.layers), ears: bare(f.coat.ears), nose: bare(f.coat.nose), body: unpackBody(f.body) }
  const paint = await expand(Uint8Array.from(atob(f.coat.paint), c => c.charCodeAt(0)))
  if (paint.length !== SIZE * SIZE * 4) throw new Error('That cat file is damaged.')
  return { id: String(f.id), name: String(f.name).slice(0, 40), look, paint }
}

const open = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('undergrowth', 1); r.onupgradeneeded = () => r.result.createObjectStore('cats', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const run = async <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => { const db = await open(); try { return await new Promise<T>((ok, no) => { const t = db.transaction('cats', mode), q = f(t.objectStore('cats')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error) }) } finally { db.close() } }
export const saveCat = (c: CharacterFile) => run('readwrite', s => s.put(c))
export const listCats = () => run<CharacterFile[]>('readonly', s => s.getAll()).then(a => a.sort((x, y) => y.updated.localeCompare(x.updated)))
export const deleteCat = (id: string) => run('readwrite', s => s.delete(id))
