import { useEffect, useState, type FormEvent } from 'react'
import { Camera as CameraIcon, Images, ScanText, TriangleAlert, X } from 'lucide-react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import type { Session } from '@supabase/supabase-js'
import { active, BILL_COLS, CURRENCIES, defaultCurrency, type Member, MEMBER_COLS, memberName, must, sb, stitch, uploaded } from './supabase'
import { CropView, cleanBox, type Box } from './Crop'
import { Camera, canUseCamera } from './Camera'
import { FormHeader, useOnce } from './FormHeader'
import { Avatar } from './Avatar'
import { checkPayers, mainPayer, PayerPicker, payerLabel, savePayers, type Payers } from './Payers'
import { toast } from './Toast'
import { applyRates, checkReceipt, fmt, shortName, toMinor, type Bill } from './money'

type Row = { id: string; name: string; name_translated: string; qty: number; line_total: number; details: string; crop: Box | null }
const newRow = (name = '', line_total = 0): Row => ({ id: crypto.randomUUID(), name, name_translated: '', qty: 1, line_total, details: '', crop: null })

const toBase64 = (b: Blob) =>
  new Promise<string>((res) => {
    const r = new FileReader()
    r.onload = () => res((r.result as string).split(',')[1])
    r.readAsDataURL(b)
  })

const today = () => new Date().toLocaleDateString('sv') // YYYY-MM-DD in local time
// AI-read date: a real YYYY-MM-DD within a year of today (guards against a misread year)
const receiptDate = (d?: string | null) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && Math.abs(Date.parse(d) - Date.now()) < 366 * 864e5

export default function NewBill({ session }: { session: Session }) {
  const params = useParams() as { id: string }
  const editing = location.pathname.startsWith('/b/') ? params.id : null
  const [q] = useSearchParams()
  const nav = useNavigate()
  const [groupId, setGroupId] = useState(editing ? '' : params.id)
  const [members, setMembers] = useState<Member[]>([])
  const [f, setF] = useState({ title: '', currency: 'THB', paid_by: '', service_charge: 0, vat: 0, vat_included: false, discount: 0, spent_on: today(), spent_time: '' })
  const [grand, setGrand] = useState('') // '' = auto from items + SC + VAT − discount
  const [items, setItems] = useState<Row[]>(q.get('manual') ? [newRow('ค่าใช้จ่าย')] : [])
  const [printedSubtotal, setPrintedSubtotal] = useState<number | null>(null)
  const [blob, setBlob] = useState<Blob>()
  const [preview, setPreview] = useState<string>()
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([]) // several = one long receipt, top to bottom
  const [imagePath, setImagePath] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState('') // shown on the save button
  const [newId] = useState(() => crypto.randomUUID()) // same id on every retry → a second save can't make a second bill
  const once = useOnce()
  const [saveErr, setSaveErr] = useState('')
  const [payers, setPayers] = useState<Payers>({})
  const [showPayers, setShowPayers] = useState(q.has('payers'))
  const [splitWith, setSplitWith] = useState<Set<string>>() // set = split every item equally between these people on save
  const [dirty, setDirty] = useState(false)
  const [camera, setCamera] = useState(false)
  const [camError, setCamError] = useState('') // in-page camera failed → fall back to the phone's camera app

  useEffect(() => {
    if (!editing) return
    sb.from('bills').select(BILL_COLS).eq('id', editing).single().then((r) => {
      const b = must(r)
      setGroupId(b.group_id); setImagePath(b.image_path); setGrand(String(b.grand_total))
      setPayers(Object.fromEntries(b.bill_payers.map((p: { member_id: string; amount: number }) => [p.member_id, p.amount])))
      setF({ title: b.title, currency: b.currency, paid_by: b.paid_by, service_charge: b.service_charge, vat: b.vat, vat_included: b.vat_included, discount: b.discount, spent_on: b.spent_on, spent_time: b.spent_time?.slice(0, 5) ?? '' })
      setItems(b.bill_items.sort((x: { position: number }, y: { position: number }) => x.position - y.position)
        .map(({ id, name, name_translated, qty, line_total, details, crop }: Row) => ({ id, name, name_translated: name_translated ?? '', qty, line_total, details: details ?? '', crop })))
    })
  }, [editing])
  useEffect(() => {
    if (groupId && !editing) defaultCurrency(session.user.id, groupId).then((currency) => setF((f) => ({ ...f, currency })))
  }, [groupId, editing, session.user.id])
  useEffect(() => {
    if (!groupId) return
    sb.from('members').select(MEMBER_COLS).eq('group_id', groupId).then((r) => {
      const ms = must(r) as unknown as Member[]
      setMembers(active(ms))
      setF((f) => ({ ...f, paid_by: f.paid_by || ms.find((m) => m.user_id === session.user.id)?.id || '' }))
    })
  }, [groupId, session.user.id])

  // Copy the files right away: the picker's `value = ''` reset empties the same FileList in Chrome,
  // and React runs the setPhotos updater later.
  const addPhotos = (files: FileList | File[] | null | undefined) => {
    const added = [...(files ?? [])].map((file) => ({ file, url: URL.createObjectURL(file) }))
    if (added.length) setPhotos((p) => [...p, ...added])
  }
  const scan = async () => {
    if (!photos.length) return
    setBusy(true); setStatus(photos.length > 1 ? `กำลังต่อ ${photos.length} รูปแล้วอ่านใบเสร็จ…` : 'กำลังอ่านใบเสร็จ…')
    try {
      const b = await stitch(photos.map((p) => p.file))
      setBlob(b); setPreview(URL.createObjectURL(b))
      const { data: d, error } = await sb.functions.invoke('scan-receipt', { body: { image: await toBase64(b), lang: 'Thai' } })
      if (error) throw new Error((await error.context?.json?.().catch(() => null))?.error ?? error.message)
      setItems(d.items.map((i: Row & { box_2d?: unknown }) => ({
        ...newRow(i.name, i.line_total), name_translated: i.name_translated, qty: i.qty ?? 1, details: i.details ?? '', crop: cleanBox(i.box_2d),
      })))
      setF((f) => ({
        ...f,
        title: f.title || d.merchant || 'ใบเสร็จ',
        currency: d.currency || f.currency,
        service_charge: d.service_charge?.amount ?? 0,
        vat: d.vat?.amount ?? 0,
        vat_included: d.vat?.included ?? false,
        discount: d.discount ?? 0,
        ...(receiptDate(d.date) && { spent_on: d.date }),
        ...(/^\d{2}:\d{2}$/.test(d.time ?? '') && { spent_time: d.time }),
      }))
      setGrand(String(d.grand_total ?? ''))
      setPrintedSubtotal(d.subtotal ?? null)
      setStatus(`ตรวจรายการให้ตรงกับใบเสร็จก่อนโพสต์ · อ่านด้วย ${d.model}`)
    } catch (e) {
      const msg = (e as Error).message
      setStatus(msg === 'quota' ? 'โควต้า AI วันนี้หมดทุกรุ่นแล้ว — กรอกเองได้เลย'
        : msg === 'busy' ? 'AI ทุกรุ่นคนใช้เยอะอยู่ ลองใหม่อีกสักครู่ หรือกรอกเองได้เลย'
        : `อ่านไม่สำเร็จ (${msg}) — กรอกเองได้เลย`)
      setItems((it) => (it.length ? it : [newRow()]))
    }
    setBusy(false)
  }

  const cur = /^[A-Z]{3}$/.test(f.currency) ? f.currency : 'THB'
  const itemsTotal = items.reduce((a, i) => a + Number(i.line_total || 0), 0)
  const autoGrand = itemsTotal + Number(f.service_charge) + (f.vat_included ? 0 : Number(f.vat)) - Number(f.discount)
  const grandTotal = grand === '' ? autoGrand : Number(grand)
  const asBill: Bill = { ...f, currency: cur, grand_total: grandTotal, bill_items: items.map((i) => ({ line_total: i.line_total, item_shares: [] })) }
  const warnings = items.length ? checkReceipt(asBill, printedSubtotal) : []
  const m = (x: number) => fmt(toMinor(x, cur), cur)
  const pct = (x: number, of: number) => (of ? ` (${Math.round((x / of) * 1000) / 10}%)` : '')
  const setItem = (id: string, patch: Partial<Row>) => setItems(items.map((i) => (i.id === id ? { ...i, ...patch } : i)))
  const plusPlus = () => {
    setF({ ...f, ...applyRates(itemsTotal, 10, 7, false, cur), vat_included: false, discount: 0 })
    setGrand('')
  }

  const me = members.find((mb) => mb.user_id === session.user.id)
  const nameOf = (mb: Member) => (mb.id === me?.id ? 'คุณ' : shortName(memberName(mb)))
  const payerErr = checkPayers(payers, grandTotal, cur).error

  const save = (e: FormEvent) => {
    e.preventDefault()
    if (payerErr) return setShowPayers(true)
    if (splitWith && !splitWith.size) return
    return once(saveBill)
  }
  const saveBill = async () => {
    setBusy(true); setSaveErr('')
    setSaving(blob && !imagePath ? 'กำลังอัปโหลดรูปใบเสร็จ…' : 'กำลังบันทึก…')
    const billId = editing ?? newId
    const row = { ...f, spent_time: f.spent_time || null, paid_by: mainPayer(payers, f.paid_by), currency: cur, grand_total: grandTotal, group_id: groupId, image_path: imagePath }
    const itemRows = items.map((i, position) => ({ ...i, bill_id: billId, position }))
    try {
      if (blob && !imagePath) {
        row.image_path = `${groupId}/${billId}.jpg`
        uploaded(await sb.storage.from('receipts').upload(row.image_path, blob, { contentType: 'image/jpeg' }))
        setSaving('กำลังบันทึก…')
      }
      if (editing) {
        must(await sb.from('bills').update(row).eq('id', billId))
        must(await sb.from('bill_items').upsert(itemRows))
        must(await sb.from('bill_items').delete().eq('bill_id', billId).not('id', 'in', `(${items.map((i) => i.id).join(',')})`))
      } else {
        must(await sb.from('bills').upsert({ ...row, id: billId }))
        const r = await sb.from('bill_items').upsert(itemRows)
        if (r.error) await sb.from('bills').delete().eq('id', billId) // no half-saved bills
        must(r)
      }
      await savePayers(billId, payers)
      if (splitWith?.size) {
        const ids = items.map((i) => i.id), who = [...splitWith]
        must(await sb.from('item_shares').upsert(ids.flatMap((item_id) => who.map((member_id) => ({ item_id, member_id, weight: 1 })))))
        must(await sb.from('item_shares').delete().in('item_id', ids).not('member_id', 'in', `(${who.join(',')})`))
      }
      toast('บันทึกบิลแล้ว')
      nav(`/b/${billId}`, { replace: true })
    } catch (err) {
      setSaveErr(`บันทึกไม่สำเร็จ: ${(err as Error).message} — ลองกดอีกครั้ง`)
      setSaving(''); setBusy(false)
    }
  }

  const showForm = items.length > 0 || editing
  return (
    <main>
      <FormHeader title={editing ? 'แก้บิล' : 'บิลใหม่'} back={editing ? `/b/${editing}` : `/g/${groupId}`}
        formId="bill-form" busy={!!saving} dirty={dirty || !!preview} disabled={busy || !items.length || !groupId} />

      {!editing && !q.get('manual') && (
        // `capture` opens the camera straight away; without it the phone shows its gallery/file picker
        <div className="row">
          {canUseCamera() && !camError ? (
            <button type="button" className="grow-btn" disabled={busy} onClick={() => setCamera(true)}><CameraIcon size={20} aria-hidden /> ถ่ายรูป</button>
          ) : (
            <label className="button grow-btn">
              <CameraIcon size={20} aria-hidden /> ถ่ายรูป
              <input hidden type="file" accept="image/*" capture="environment" disabled={busy} onChange={(e) => { addPhotos(e.target.files); e.target.value = '' }} />
            </label>
          )}
          <label className="button ghost grow-btn">
            <Images size={20} aria-hidden /> เลือกจากเครื่อง
            <input hidden type="file" accept="image/*" multiple disabled={busy} onChange={(e) => { addPhotos(e.target.files); e.target.value = '' }} />
          </label>
        </div>
      )}
      {photos.length > 0 && (
        <section className="stack">
          <div className="photo-strip">
            {photos.map((p, i) => (
              <figure key={p.url}>
                <img src={p.url} alt={`รูปที่ ${i + 1}`} />
                <figcaption>{i + 1}</figcaption>
                <button type="button" className="round" aria-label={`ลบรูปที่ ${i + 1}`} disabled={busy}
                  onClick={() => setPhotos(photos.filter((x) => x !== p))}><X size={16} /></button>
              </figure>
            ))}
          </div>
          <p className="muted">ใบเสร็จยาว? ถ่ายหรือเลือกรูปส่วนต่อเพิ่มได้ เรียงจากบนลงล่าง (ซ้อนกันนิดหน่อยได้ AI จะไม่นับซ้ำ)</p>
          <button type="button" disabled={busy} onClick={scan}><ScanText size={20} aria-hidden /> อ่านใบเสร็จ{photos.length > 1 ? ` (${photos.length} รูป)` : ''}</button>
        </section>
      )}
      {camera && <Camera onShot={(f) => { setCamera(false); addPhotos([f]) }} onClose={(err) => { setCamera(false); if (err) setCamError(err) }} />}
      {camError && <p className="muted">{camError} — ปุ่มถ่ายรูปจะเปิดแอปกล้องของเครื่องแทน</p>}
      {preview && <img className="receipt" src={preview} alt="ใบเสร็จ" />}
      {status && <p className="muted">{status}</p>}

      {showForm && (
        <form id="bill-form" onSubmit={save} onChange={() => setDirty(true)} className="stack">
          <label>ชื่อบิล<input required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
          <div className="row">
            <label>ใครจ่าย
              <button type="button" className="pill" aria-expanded={showPayers} onClick={() => setShowPayers(!showPayers)}>
                {payerLabel(payers, f.paid_by, members, nameOf)} ▾
              </button>
            </label>
            <label>สกุลเงิน
              <select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
                {[...new Set([f.currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
          </div>

          <div className="row">
            <label>วันที่<input type="date" required value={f.spent_on} onChange={(e) => setF({ ...f, spent_on: e.target.value })} /></label>
            <label>เวลา<input type="time" value={f.spent_time} onChange={(e) => setF({ ...f, spent_time: e.target.value })} /></label>
          </div>

          {showPayers && (
            <PayerPicker members={members} nameOf={nameOf} paidBy={f.paid_by} onPaidBy={(id) => setF({ ...f, paid_by: id })}
              payers={payers} onPayers={setPayers} total={grandTotal} cur={cur} onDone={() => setShowPayers(false)} />
          )}
          {payerErr && !showPayers && <p className="bad"><TriangleAlert size={16} aria-hidden /> {payerErr} (แก้ที่ "ใครจ่าย")</p>}

          <h2>หารยังไง</h2>
          <div className="row" role="tablist">
            <button type="button" role="tab" aria-selected={!splitWith} className={splitWith ? 'ghost' : ''} onClick={() => setSplitWith(undefined)}>
              {editing ? 'ไม่เปลี่ยน' : 'แต่ละคนติ๊กเอง'}
            </button>
            <button type="button" role="tab" aria-selected={!!splitWith} className={splitWith ? '' : 'ghost'}
              onClick={() => setSplitWith(splitWith ?? new Set(members.map((m) => m.id)))}>เท่ากันทั้งใบ</button>
          </div>
          {splitWith && (
            <div className="chips" role="group" aria-label="หารกับใคร">
              {members.map((m) => {
                const on = splitWith.has(m.id)
                return (
                  <button type="button" key={m.id} className={on ? '' : 'ghost'} aria-pressed={on}
                    onClick={() => { const s = new Set(splitWith); if (on) s.delete(m.id); else s.add(m.id); setSplitWith(s) }}>
                    <Avatar member={m} size={24} /> {nameOf(m)}
                  </button>
                )
              })}
            </div>
          )}
          {splitWith && <p className="muted">{splitWith.size ? `ทุกรายการจะหารเท่ากัน ${splitWith.size} คน${editing ? ' (แทนที่ที่ติ๊กไว้)' : ''} แก้ทีละรายการทีหลังได้` : 'เลือกอย่างน้อย 1 คน'}</p>}

          <h2>รายการ</h2>
          {items.map((i) => (
            <div key={i.id} className="item-edit">
              <input required aria-label="ชื่อรายการ" value={i.name} onChange={(e) => setItem(i.id, { name: e.target.value })} />
              <input aria-label="ราคา" type="number" step="any" min="0" required value={i.line_total} onChange={(e) => setItem(i.id, { line_total: Number(e.target.value) })} />
              <button type="button" className="ghost" aria-label="ลบรายการ" onClick={() => setItems(items.filter((x) => x.id !== i.id))}><X size={18} /></button>
              {i.name_translated && i.name_translated !== i.name && <small className="muted">{i.name_translated}</small>}
              <input className="details-input" aria-label="รายละเอียด / add-on" placeholder="รายละเอียด / add-on (ถ้ามี)" maxLength={500}
                value={i.details} onChange={(e) => setItem(i.id, { details: e.target.value })} />
              {preview && i.crop && <span className="details-input"><CropView src={preview} box={i.crop} /></span>}
            </div>
          ))}
          <button type="button" className="ghost" onClick={() => setItems([...items, newRow()])}>+ เพิ่มรายการ</button>

          <h2>SC / VAT / ส่วนลด</h2>
          <button type="button" className="ghost" onClick={plusPlus}>ราคา ++ (SC 10% + VAT 7%)</button>
          <div className="row">
            <label>Service charge<input type="number" step="any" min="0" value={f.service_charge} onChange={(e) => setF({ ...f, service_charge: Number(e.target.value) })} /></label>
            <label>VAT<input type="number" step="any" min="0" value={f.vat} onChange={(e) => setF({ ...f, vat: Number(e.target.value) })} /></label>
            <label>ส่วนลด<input type="number" step="any" min="0" value={f.discount} onChange={(e) => setF({ ...f, discount: Number(e.target.value) })} /></label>
          </div>
          <label className="check"><input type="checkbox" checked={f.vat_included} onChange={(e) => setF({ ...f, vat_included: e.target.checked })} /> ราคารวม VAT แล้ว</label>
          <label>ยอดสุทธิตามใบเสร็จ
            <input type="number" step="any" min="0" placeholder={String(autoGrand)} value={grand} onChange={(e) => setGrand(e.target.value)} />
          </label>
          <p className="muted">
            รายการ {m(itemsTotal)} + SC {m(f.service_charge)}{pct(f.service_charge, itemsTotal)}
            {f.vat_included ? ` (มี VAT ${m(f.vat)} รวมอยู่แล้ว)` : ` + VAT ${m(f.vat)}${pct(f.vat, itemsTotal + Number(f.service_charge))}`}
            {f.discount ? ` − ส่วนลด ${m(f.discount)}` : ''} = <b>{m(grandTotal)}</b>
          </p>
          {warnings.map((w) => <p key={w} className="bad"><TriangleAlert size={16} aria-hidden /> {w}</p>)}
          {saveErr && <p className="bad" role="alert">{saveErr}</p>}
          <button disabled={busy || !items.length || !groupId}>{saving || (editing ? 'บันทึก' : 'โพสต์บิล แล้วไปติ๊กรายการ')}</button>
          {saving && <p className="muted" role="status">อย่าเพิ่งปิดหน้านี้ เสร็จแล้วจะไปหน้าบิลเอง</p>}
        </form>
      )}
    </main>
  )
}
