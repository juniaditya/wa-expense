'use client'

import { useState } from 'react'
import { Ring } from '@/components/loading'
import { disablePush } from '@/lib/push'

/** HP yang sudah keluar tidak boleh terus menerima notifikasi akun ini. */
export function SignOutForm({ block = false }: { block?: boolean }) {
  const [leaving, setLeaving] = useState(false)
  return <form action="/auth/signout" method="post" onSubmit={(event) => {
    event.preventDefault()
    if (leaving) return
    setLeaving(true)
    const form = event.currentTarget
    void Promise.race([disablePush().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3000))]).then(() => form.submit())
  }}><button className={`btn btn-secondary${block ? ' btn-block' : ''}`} type="submit" disabled={leaving}>{leaving ? <><Ring/>Keluar…</> : 'Keluar'}</button></form>
}
