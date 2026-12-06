import { useRef } from 'react'
import { Link } from 'react-router'
import { ArrowLeft, Check, LoaderCircle } from 'lucide-react'

// Splitwise-style form top bar: ← leaves (asks first if something was changed), ✓ saves the form `formId`.
export function FormHeader({ title, back, formId, dirty, disabled, busy }: {
  title: string; back: string; formId: string; dirty: boolean; disabled?: boolean; busy?: boolean
}) {
  return (
    <header className="form-header">
      <Link to={back} className="icon-btn" aria-label="กลับ"
        onClick={(e) => { if (dirty && !confirm('ยังไม่ได้บันทึก ทิ้งสิ่งที่แก้ไว้?')) e.preventDefault() }}><ArrowLeft size={24} /></Link>
      <h1>{title}</h1>
      <button form={formId} className="icon-btn save-btn" disabled={disabled || busy} aria-label={busy ? 'กำลังบันทึก' : 'บันทึก'}>
        {busy ? <LoaderCircle size={26} className="spin" /> : <Check size={26} strokeWidth={2.5} />}
      </button>
    </header>
  )
}

// Blocks a second save while the first is still running. A ref, not state: two quick taps land before React re-renders.
export function useOnce() {
  const running = useRef(false)
  return async (fn: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    try { await fn() } finally { running.current = false }
  }
}
