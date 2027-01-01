'use client'

import { useRef } from 'react'
import { disablePush } from '@/lib/push'

/** HP yang sudah keluar tidak boleh terus menerima notifikasi akun ini. */
export function SignOutForm({ block = false }: { block?: boolean }) {
  const leaving = useRef(false)
  return <form action="/auth/signout" method="post" onSubmit={(event) => {
    event.preventDefault()
    if (leaving.current) return
    leaving.current = true
    const form = event.currentTarget
    void Promise.race([disablePush().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 3000))]).then(() => form.submit())
  }}><button className={`btn btn-secondary${block ? ' btn-block' : ''}`} type="submit">Keluar</button></form>
}
