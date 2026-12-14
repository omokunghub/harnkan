import { useCallback, useEffect, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { must, sb, shrink } from './supabase'
import { toast } from './Toast'

type Photo = { id: string; path: string; url?: string }

// Extra photos on a bill (booking confirmation, tickets…). Tap one to open it full size.
export function BillPhotos({ billId, groupId }: { billId: string; groupId: string }) {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    const rows = must(await sb.from('bill_photos').select('id, path').eq('bill_id', billId).order('created_at')) as Photo[]
    const signed = rows.length ? (await sb.storage.from('receipts').createSignedUrls(rows.map((r) => r.path), 3600)).data ?? [] : []
    setPhotos(rows.map((r) => ({ ...r, url: signed.find((s) => s.path === r.path)?.signedUrl ?? undefined })))
  }, [billId])
  useEffect(() => { load() }, [load])

  const add = async (files: File[]) => {
    try {
      for (const [n, file] of files.entries()) {
        setBusy(files.length > 1 ? `กำลังอัปโหลดรูป ${n + 1}/${files.length}…` : 'กำลังอัปโหลดรูป…')
        const path = `${groupId}/photos/${billId}/${crypto.randomUUID()}.jpg`
        must(await sb.storage.from('receipts').upload(path, await shrink(file, 2000), { contentType: 'image/jpeg' }))
        const r = await sb.from('bill_photos').insert({ bill_id: billId, path })
        if (r.error) await sb.storage.from('receipts').remove([path]) // no orphan files
        must(r)
      }
      toast(files.length > 1 ? `เพิ่ม ${files.length} รูปแล้ว` : 'เพิ่มรูปแล้ว')
    } catch (e) {
      alert(`อัปโหลดไม่สำเร็จ: ${(e as Error).message}`)
    }
    setBusy(''); load()
  }
  const remove = async (p: Photo) => {
    if (!confirm('ลบรูปนี้?')) return
    must(await sb.from('bill_photos').delete().eq('id', p.id))
    await sb.storage.from('receipts').remove([p.path])
    load(); toast('ลบรูปแล้ว')
  }

  return (
    <section className="stack">
      {photos.length > 0 && (
        <div className="photo-strip">
          {photos.map((p, i) => (
            <figure key={p.id}>
              <a href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt={`รูปที่ ${i + 1}`} /></a>
              <button type="button" className="round" aria-label={`ลบรูปที่ ${i + 1}`} disabled={!!busy} onClick={() => remove(p)}><X size={16} /></button>
            </figure>
          ))}
        </div>
      )}
      <label className="button ghost">
        <ImagePlus size={20} aria-hidden /> {busy || 'เพิ่มรูป (ใบจอง ตั๋ว ฯลฯ)'}
        {/* copy the files before the reset: clearing value empties the same FileList in Chrome */}
        <input hidden type="file" accept="image/*" multiple disabled={!!busy} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) add(f) }} />
      </label>
    </section>
  )
}

// Paths to clean up from storage when the bill itself is deleted (the rows go by cascade).
export async function billPhotoPaths(billId: string) {
  return ((await sb.from('bill_photos').select('path').eq('bill_id', billId)).data ?? []).map((r) => r.path as string)
}
