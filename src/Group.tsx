import { useCallback, useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Banknote, Eye, Info, CalendarDays, Lock, ChevronRight, CircleCheck, NotebookPen, Plus, ReceiptText, Settings, Trash2, Users } from 'lucide-react'
import { Link, useParams } from 'react-router'
import type { Session } from '@supabase/supabase-js'
import { active, BILL_COLS, MEMBER_COLS, memberName, must, sb, useAdminMode, useRates, useSignedUrl, type Member } from './supabase'
import { Avatar } from './Avatar'
import { TypeIcon, tripDates, type Group } from './GroupSettings'
import { ACTIVITY_COLS, ActivityLog, type Entry } from './Activity'
import { toast } from './Toast'
import { allocate, balances, fmt, inOne, lockNet, memberNet, paidBy, shortName, owedBetween, simplify, toMajor, toMinor, UNCLAIMED, type Bill, type Settlement } from './money'

type BillRow = Bill & { id: string; title: string; spent_on: string; created_at: string; image_path: string | null }
type SettlementRow = Settlement & { id: string; slip_path: string | null; created_at: string }
type Row = { date: string; at: string; bill?: BillRow; settle?: SettlementRow }

export default function GroupPage({ session }: { session: Session }) {
  const { id } = useParams() as { id: string }
  const [group, setGroup] = useState<Group>()
  const [members, setMembers] = useState<Member[]>([])
  const [bills, setBills] = useState<BillRow[]>([])
  const [settles, setSettles] = useState<SettlementRow[]>([])
  const [log, setLog] = useState<Entry[]>([])
  const [panel, setPanel] = useState<'' | 'balances' | 'pay' | 'sources'>('')
  const [viewCur, setViewCur] = useState<string>()
  const admin = useAdminMode()
  const [peekId, setPeekId] = useState('') // admin mode: see the page as this member sees it

  // ponytail: loads every bill of the group to compute balances; paginate if a group reaches thousands of bills
  const load = useCallback(async () => {
    const [g, m, b, s, a] = await Promise.all([
      sb.from('groups').select('*').eq('id', id).single(),
      sb.from('members').select(MEMBER_COLS).eq('group_id', id),
      sb.from('bills').select(BILL_COLS).eq('group_id', id),
      sb.from('settlements').select('*').eq('group_id', id),
      // item-level changes live on each bill's own log
      sb.from('activity').select(ACTIVITY_COLS).eq('group_id', id).not('action', 'like', 'item_%').not('action', 'like', 'share_%')
        .order('created_at', { ascending: false }).limit(30),
    ])
    setGroup(must(g)); setMembers(must(m) as unknown as Member[]); setBills(must(b)); setSettles(must(s)); setLog(must(a))
  }, [id])
  useEffect(() => { load() }, [load])

  // A locked trip is shown only in its settle currency, at the hand-entered rates.
  const view = group?.settle_currency ?? viewCur ?? group?.currency ?? 'THB'
  const fx = useRates(view)
  if (!group) return null
  const mem = (mid: string) => members.find((m) => m.id === mid)
  const name = (mid: string) => shortName(memberName(mem(mid)))
  const self = members.find((m) => m.user_id === session.user.id)
  const me = (admin && members.find((m) => m.id === peekId)) || self
  const peek = me !== self // read-only: transfer buttons are off so nothing is recorded in their name
  const you = (mid: string) => (mid === me?.id ? 'คุณ' : name(mid))
  const bal = balances(bills, settles)
  const used = [...bal.keys()]
  const curOptions = [...new Set([group.currency, ...used])]
  // Everything in one currency when possible: exact if nothing needs converting, else an estimate from today's rate.
  const exact = used.every((c) => c === view)
  const locked = lockNet(bal, group)
  const missingRate = !!group.settle_currency && !locked // a currency was used after locking and has no rate yet
  const one = locked ?? inOne(bal, view, fx?.rates)
  const estimate = !exact && !locked && !!one
  const moves = one
    ? simplify(one).map((mv) => ({ cur: view, ...mv }))
    : [...bal].flatMap(([cur, net]) => simplify(net).map((mv) => ({ cur, ...mv }))) // rates unavailable: per currency
  const myNet = memberNet(bal, one, view, me?.id ?? '')
  const approx = estimate ? '≈ ' : ''
  const rateOf = (cur: string) => (locked ? group.settle_rates?.[cur] : fx?.rates[cur])
  const toView = (minor: number, cur: string) => (cur === view || !rateOf(cur) ? null : toMinor(toMajor(minor, cur) * rateOf(cur)!, view))

  const rows: Row[] = [
    ...bills.map((bill) => ({ date: bill.spent_on, at: bill.created_at, bill })),
    ...settles.map((settle) => ({ date: new Date(settle.created_at).toLocaleDateString('sv'), at: settle.created_at, settle })),
  ].sort((a, b) => b.date.localeCompare(a.date) || +new Date(b.at) - +new Date(a.at)) // same day: last added on top
  const month = (d: string) => new Date(d).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' })

  return (
    <main className="has-fab">
      <section className={`hero ${group.cover_url ? 'has-cover' : ''}`}
        style={group.cover_url ? { backgroundImage: `linear-gradient(transparent 30%, rgba(0,0,0,.65)), url("${group.cover_url}")` } : undefined}>
        <div className="hero-bar">
          <Link to="/" className="round" aria-label="กลับ"><ArrowLeft size={22} /></Link>
          <Link to={`/g/${id}/settings`} className="round" aria-label="ตั้งค่ากลุ่ม"><Settings size={22} /></Link>
        </div>
        <h1 className="group-title">{!group.cover_url && <span className="title-icon"><TypeIcon type={group.type} size={26} /></span>}{group.name}</h1>
        <div className="tabs">
          {group.type === 'trip' && <Link className="hero-pill" to={`/g/${id}/edit`}><CalendarDays size={18} aria-hidden /> {tripDates(group) || 'ใส่วันที่ทริป'}</Link>}
          <Link className="hero-pill" to={`/g/${id}/settings`}><Users size={18} aria-hidden /> {active(members).length} คน</Link>
        </div>
      </section>

      {admin && (
        <label className="peek">
          <span><Eye size={18} aria-hidden /> ดูในมุมของ (โหมดผู้ดูแล)</span>
          <select value={peekId} onChange={(e) => setPeekId(e.target.value)}>
            <option value="">ตัวเอง</option>
            {active(members).filter((m) => m.id !== self?.id).map((m) => <option key={m.id} value={m.id}>{memberName(m)}</option>)}
          </select>
          {peek && <small className="muted">กำลังดูแบบที่ {memberName(me)} เห็น (ดูอย่างเดียว ปุ่มโอนถูกปิด)</small>}
        </label>
      )}
      <p className="status">
        {myNet.length === 0 ? <span className="good"><CircleCheck size={20} aria-hidden /> เคลียร์หมดแล้วในกลุ่มนี้</span> : myNet.map(([cur, v]) => (
          <span key={cur} className={v > 0 ? 'good' : 'owe'}>
            {v > 0 ? <ArrowDownLeft size={20} aria-hidden /> : <ArrowUpRight size={20} aria-hidden />}
            {v > 0 ? 'คุณได้คืน' : 'คุณติดอยู่'} {approx}{fmt(Math.abs(v), cur)}
          </span>
        ))}
      </p>
      {moves.some((mv) => mv.from === me?.id || mv.to === me?.id) && (
        <ul className="my-moves">
          {moves.filter((mv) => mv.from === me?.id || mv.to === me?.id).map((mv) => (
            <li key={mv.from + mv.to + mv.cur}>
              {mv.from === me?.id ? (peek
                ? <>ติด <span className="who"><Avatar member={mem(mv.to)} size={24} /><b>{name(mv.to)}</b></span> <span className="owe">{approx}{fmt(mv.amount, mv.cur)}</span></>
                : <Link to={`/g/${id}/settle?from=${mv.from}&to=${mv.to}&amount=${toMajor(mv.amount, mv.cur)}&cur=${mv.cur}`}>
                ติด <span className="who"><Avatar member={mem(mv.to)} size={24} /><b>{name(mv.to)}</b></span> <span className="owe">{approx}{fmt(mv.amount, mv.cur)}</span> — โอนเลย
              </Link>) : <><span className="who"><Avatar member={mem(mv.from)} size={24} /><b>{name(mv.from)}</b></span> ติดคุณ <span className="good">{approx}{fmt(mv.amount, mv.cur)}</span></>}
            </li>
          ))}
        </ul>
      )}
      {curOptions.length > 1 && !group.settle_currency && (
        <div className="tabs" role="group" aria-label="แสดงยอดเป็น">
          <small className="muted">แสดงเป็น</small>
          {curOptions.map((c) => (
            <button key={c} className={`pill ${c === view ? 'on' : ''}`} aria-pressed={c === view} onClick={() => setViewCur(c)}>{c}</button>
          ))}
        </div>
      )}
      {locked && used.some((c) => c !== view) && (
        <p className="muted fx-note"><Lock size={16} aria-hidden /> ปิดยอดเป็น {view} ด้วยเรทที่ล็อกไว้:{' '}
          {used.filter((c) => c !== view).map((c) => `1 ${c} = ${group.settle_rates![c]} ${view}`).join(', ')} · <Link to={`/g/${id}/settings`}>แก้เรท</Link></p>
      )}
      {missingRate && <p className="owe fx-note">มีบิลสกุลเงินที่ยังไม่ได้ใส่เรท ยอดด้านบนจึงเป็นแค่ประมาณการ — <Link to={`/g/${id}/settings`}>ใส่เรทเพิ่ม</Link></p>}
      {estimate && <p className="muted fx-note">≈ ประมาณการจากเรทวันที่ {fx!.date} (ธนาคารกลางยุโรป) ยอดจริงในแต่ละบิลยังเป็นสกุลเดิม</p>}

      <div className="tabs">
        <button className={panel === 'pay' ? '' : 'ghost'} aria-expanded={panel === 'pay'}
          onClick={() => setPanel(panel === 'pay' ? '' : 'pay')}>โอนคืน</button>
        <button className={panel === 'balances' ? '' : 'ghost'} aria-expanded={panel === 'balances'}
          onClick={() => setPanel(panel === 'balances' ? '' : 'balances')}>ยอดคงเหลือ</button>
        <button className={panel === 'sources' ? '' : 'ghost'} aria-expanded={panel === 'sources'}
          onClick={() => setPanel(panel === 'sources' ? '' : 'sources')}>ยอดมาจากไหน</button>
      </div>

      {panel === 'sources' && <Sources key={me?.id} bills={bills} settles={settles} members={members} me={me?.id} name={you} bal={bal} />}

      {panel === 'pay' && (
        <section className="card" aria-label="ต้องโอนให้ใคร">
          {moves.filter((mv) => mv.from === me?.id).map((mv) => (
            <Link key={mv.cur + mv.to} className="line" aria-disabled={peek} onClick={(e) => peek && e.preventDefault()}
              to={`/g/${id}/settle?from=${mv.from}&to=${mv.to}&amount=${toMajor(mv.amount, mv.cur)}&cur=${mv.cur}`}>
              <Avatar member={mem(mv.to)} size={40} />
              <b className="grow">{name(mv.to)}</b>
              <b className="owe">{approx}{fmt(mv.amount, mv.cur)}</b>
              <ChevronRight size={20} aria-hidden />
            </Link>
          ))}
          {!moves.some((mv) => mv.from === me?.id) && <p className="muted">คุณไม่มียอดต้องโอน</p>}
        </section>
      )}

      {panel === 'balances' && (
        <section className="card stack">
          {moves.map(({ cur, from, to, amount }) => (
            <div key={cur + from + to} className={`row ${from === me?.id || to === me?.id ? 'mine' : ''}`}>
              <span><Avatar member={mem(from)} size={24} /> {you(from)} ต้องโอนให้ <Avatar member={mem(to)} size={24} /> {you(to)} <b>{approx}{fmt(amount, cur)}</b></span>
              <Link to={`/g/${id}/settle?from=${from}&to=${to}&amount=${toMajor(amount, cur)}&cur=${cur}`}>โอนแล้ว</Link>
            </div>
          ))}
          {!moves.length && <p className="muted">ไม่มียอดค้าง</p>}
        </section>
      )}

      {rows.map((r, i) => (
        <div key={r.bill?.id ?? r.settle!.id}>
          {(i === 0 || month(rows[i - 1].date) !== month(r.date)) && <h2>{month(r.date)}</h2>}
          {r.bill ? <BillLine bill={r.bill} me={me?.id} name={you} toView={toView} view={view} approx={!locked} /> : <SettleLine s={r.settle!} name={you} onDeleted={load} />}
        </div>
      ))}
      {!rows.length && <p className="muted center-text">ยังไม่มีค่าใช้จ่าย กด "เพิ่มค่าใช้จ่าย" ด้านล่างได้เลย</p>}

      <ActivityLog entries={log} members={members} title="ความเคลื่อนไหวล่าสุด" />

      <Link className="button fab" to={`/g/${id}/add`}><Plus size={22} aria-hidden /> เพิ่มค่าใช้จ่าย</Link>
    </main>
  )
}

function DateBox({ date }: { date: string }) {
  const d = new Date(date)
  return (
    <span className="date-box">
      <small>{d.toLocaleDateString('th-TH', { month: 'short' })}</small>
      <b>{d.getDate()}</b>
    </span>
  )
}

function BillLine({ bill, me, name, toView, view, approx }: {
  bill: BillRow; me?: string; name: (id: string) => string; toView: (minor: number, cur: string) => number | null; view: string; approx: boolean
}) {
  const cur = bill.currency
  const total = toMinor(bill.grand_total, cur)
  const payers = paidBy(bill)
  const paid = payers.filter(([m]) => m === me).reduce((a, [, v]) => a + v, 0)
  const owed = allocate(bill).filter((p) => p.member_id === me || (p.member_id === UNCLAIMED && bill.paid_by === me)).reduce((a, p) => a + p.total, 0)
  const lent = paid - owed
  const est = toView(total, cur)
  return (
    <Link className="line" to={`/b/${bill.id}`}>
      <DateBox date={bill.spent_on} />
      <span className="icon bill" aria-hidden>{bill.image_path ? <ReceiptText size={22} /> : <NotebookPen size={22} />}</span>
      <span className="grow">
        <b>{bill.title}</b>
        <small className="muted">{payers.length > 1 ? `${payers.length} คนจ่าย` : `${name(bill.paid_by)} จ่าย`} {fmt(total, cur)}{est != null && ` (${approx ? '≈ ' : '= '}${fmt(est, view)})`}</small>
      </span>
      <span className="right">
        {lent > 0 ? <><small className="good">คุณให้ยืม</small><b className="good">{fmt(lent, cur)}</b></>
          : lent < 0 ? <><small className="owe">คุณยืม</small><b className="owe">{fmt(-lent, cur)}</b></>
          : <small className="muted">ไม่เกี่ยวกับคุณ</small>}
      </span>
    </Link>
  )
}

function SettleLine({ s, name, onDeleted }: { s: SettlementRow; name: (id: string) => string; onDeleted: () => void }) {
  const slip = useSignedUrl(s.slip_path)
  // the activity log keeps a record of the deleted transfer (DB trigger)
  const del = async () => {
    if (!confirm(`ลบรายการโอน ${name(s.from_member)} → ${name(s.to_member)} ${fmt(toMinor(s.amount, s.currency), s.currency)}?`)) return
    must(await sb.from('settlements').delete().eq('id', s.id))
    if (s.slip_path) await sb.storage.from('receipts').remove([s.slip_path])
    onDeleted(); toast('ลบรายการโอนแล้ว')
  }
  return (
    <div className="line">
      <DateBox date={s.created_at} />
      <span className="icon" aria-hidden><Banknote size={22} /></span>
      <span className="grow">{name(s.from_member)} โอนให้ {name(s.to_member)} {fmt(toMinor(s.amount, s.currency), s.currency)}</span>
      {slip && <a className="right" href={slip} target="_blank">สลิป</a>}
      <button className="icon-btn" aria-label="ลบรายการโอนนี้" onClick={del}><Trash2 size={18} /></button>
    </div>
  )
}

// One member's balance split by person, then by bill: "you owe Ohm 400: dinner 300, taxi 100".
function Sources({ bills, settles, members, me, name, bal }: {
  bills: BillRow[]; settles: SettlementRow[]; members: Member[]; me?: string; name: (id: string) => string
  bal: Map<string, Map<string, number>>
}) {
  const [who, setWho] = useState(me ?? active(members)[0]?.id ?? '')
  const links = owedBetween(bills, settles, who)
  const people = [...new Set(links.map((l) => l.other))].map((other) => {
    const ls = links.filter((l) => l.other === other)
      .map((l) => ({ ...l, b: l.kind === 'bill' ? bills[l.i] : undefined, t: l.kind === 'settle' ? settles[l.i] : undefined }))
      .map((l) => ({ ...l, date: l.b?.spent_on ?? new Date(l.t!.created_at).toLocaleDateString('sv') }))
      .sort((a, b) => b.date.localeCompare(a.date))
    const net = new Map<string, number>()
    for (const l of ls) net.set(l.cur, (net.get(l.cur) ?? 0) + l.amount)
    return { other, ls, net: [...net].filter(([, v]) => v) }
  }).sort((a, b) => Math.abs(b.net[0]?.[1] ?? 0) - Math.abs(a.net[0]?.[1] ?? 0))
  const totals = [...bal].map(([cur, net]) => [cur, net.get(who) ?? 0] as const).filter(([, v]) => v)
  const nm = name(who), self = who === me
  const owesLabel = (v: number, other: string) => (v > 0 ? `${name(other)} ติด${nm}` : `${nm}ติด ${name(other)}`)
  const day = (d: string) => new Date(d).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' })
  return (
    <section className="card stack" aria-label="ยอดมาจากใคร บิลไหน">
      <div className="tabs" role="group" aria-label="ดูยอดของ">
        {active(members).map((m) => (
          <button key={m.id} className={`pill ${m.id === who ? 'on' : ''}`} aria-pressed={m.id === who} onClick={() => setWho(m.id)}>
            {name(m.id)}
          </button>
        ))}
      </div>
      <p className="row"><b>{self ? 'ยอดของคุณ' : `ยอดของ ${nm}`}</b>
        {totals.length ? <span>{totals.map(([cur, v]) => (
          <b key={cur} className={v > 0 ? 'good' : 'owe'}> {v > 0 ? 'ได้คืน' : 'ติดอยู่'} {fmt(Math.abs(v), cur)}</b>
        ))}</span> : <b className="good">เคลียร์แล้ว</b>}
      </p>
      <p className="muted">มาจากคนเหล่านี้ กดชื่อเพื่อดูว่ามาจากบิลไหน</p>
      {people.map(({ other, ls, net }) => (
        <details key={other} className="owed">
          <summary>
            <Avatar member={members.find((m) => m.id === other)} size={32} />
            <span className="grow">{net.length ? owesLabel(net[0][1], other) : `${name(other)} · เคลียร์แล้ว`}</span>
            {net.map(([cur, v]) => <b key={cur} className={v > 0 ? 'good' : 'owe'}>{fmt(Math.abs(v), cur)}</b>)}
            <ChevronRight size={18} aria-hidden className="chev" />
          </summary>
          {ls.map((l) => {
            const body = (
              <>
                <span className="grow">
                  <b>{l.b ? l.b.title : l.amount > 0 ? `${nm}โอนคืนให้` : `${name(other)} โอนคืนให้`}</b>
                  <small className="muted">{day(l.date)} · {l.b
                    ? (l.amount > 0 ? `${nm}จ่ายแทน ${name(other)}` : `${name(other)} จ่ายแทน${nm}`)
                    : 'โอนคืนแล้ว'}</small>
                </span>
                <b className={`right ${l.amount > 0 ? 'good' : 'owe'}`}>{l.amount > 0 ? '+' : '−'}{fmt(Math.abs(l.amount), l.cur)}</b>
              </>
            )
            return l.b ? <Link key={'b' + l.b.id} className="line" to={`/b/${l.b.id}`}>{body}</Link>
              : <div key={'s' + l.t!.id} className="line">{body}</div>
          })}
        </details>
      ))}
      {!people.length && <p className="muted">{nm}ยังไม่มีบิลในกลุ่มนี้</p>}
      <p className="muted"><Info size={16} aria-hidden /> + คือเขาติด{nm} − คือ{nm}ติดเขา
        ส่วนปุ่ม "โอนคืน" จะรวบยอดให้โอนกันน้อยครั้งที่สุด จึงอาจให้โอนกับคนที่ไม่ได้ร่วมบิลเดียวกัน แต่ยอดรวมเท่ากัน</p>
    </section>
  )
}
