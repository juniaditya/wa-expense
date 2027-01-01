'use client'

import Image from 'next/image'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Mic, Send, Square, LoaderCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_AUDIO_BYTES = 20 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg','image/png','image/webp'])

export type ChatMessage = {
  id: string
  direction: 'inbound' | 'outbound'
  provider: string
  message_type: string
  body: string | null
  payload: Record<string, unknown> | null
  status: string
  error_text?: string | null
  created_at: string
  localUrl?: string
}

type QuickReply = {
  label: string
  value: string
  tone?: 'default' | 'primary' | 'danger'
}

function readQuickReplies(payload: Record<string, unknown> | null): QuickReply[] {
  const raw = payload?.quick_replies
  if (!Array.isArray(raw)) return []

  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const value = String((item as Record<string, unknown>).value || '').trim()
    const label = String((item as Record<string, unknown>).label || '').trim()
    const rawTone = (item as Record<string, unknown>).tone
    const tone = rawTone === 'danger' || rawTone === 'primary' ? rawTone : 'default'
    return value && label ? [{ value, label, tone } satisfies QuickReply] : []
  }).slice(0, 10)
}

export function ChatClient({
  username,
  authUserId,
  initialMessages,
}: {
  username: string
  authUserId: string
  initialMessages: ChatMessage[]
}) {
  const supabase = useMemo(() => createClient(), [])
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState(false)
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({})
  const fileRef = useRef<HTMLInputElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const autoEditRef = useRef(false)

  useEffect(() => {
    setMessages(initialMessages)
  }, [initialMessages])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const prefill = params.get('prefill')
    if (prefill) setText(prefill)
  }, [])

  useEffect(() => {
    if (autoEditRef.current) return
    const params = new URLSearchParams(window.location.search)
    const transactionId = params.get('edit')
    const notificationId = params.get('buka')
    if (!transactionId && !notificationId) return

    autoEditRef.current = true
    params.delete('edit')
    params.delete('buka')
    const nextQuery = params.toString()
    window.history.replaceState({}, '', `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}`)

    const link = transactionId ? { transaction_id: transactionId } : {}
    const optimistic: ChatMessage = {
      id: `local-${crypto.randomUUID()}`,
      direction: 'inbound',
      provider: 'web',
      message_type: 'text',
      body: transactionId ? 'Koreksi transaksi dari Analitik' : 'Buka notifikasi',
      payload: { channel: 'web', ...link },
      status: 'processing',
      created_at: new Date().toISOString(),
    }

    setBusy(true)
    setMessages((old) => [...old, optimistic])
    void (async () => {
      try {
        const { data, error } = await supabase.functions.invoke('web-chat', {
          body: transactionId ? { type: 'select_transaction', transactionId } : { type: 'open_notification', notificationId },
        })
        if (error) throw error
        if (data?.error) throw new Error(data.error)
        setMessages((old) => [...old, {
          id: `reply-${crypto.randomUUID()}`,
          direction: 'outbound',
          provider: 'web',
          message_type: 'text',
          body: data?.reply || 'OK',
          payload: {
            channel: 'web',
            ...link,
            quick_replies: Array.isArray(data?.quickReplies) ? data.quickReplies : [],
          },
          status: 'sent',
          created_at: new Date().toISOString(),
        }])
      } catch (error) {
        setMessages((old) => [...old, {
          id: `error-${crypto.randomUUID()}`,
          direction: 'outbound',
          provider: 'web',
          message_type: 'text',
          body: `⚠️ ${error instanceof Error ? error.message : 'Gagal dibuka. Coba lagi.'}`,
          payload: { channel: 'web' },
          status: 'failed',
          created_at: new Date().toISOString(),
        }])
      } finally {
        setBusy(false)
      }
    })()
  }, [supabase])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, busy])

  useEffect(() => {
    let active = true
    async function signMedia() {
      const paths = messages
        .map((m) => String(m.payload?.storage_path || ''))
        .filter(Boolean)
      const missing = [...new Set(paths)].filter((p) => !signedUrls[p])
      if (!missing.length) return

      const next: Record<string, string> = {}
      for (const path of missing) {
        const { data } = await supabase.storage.from('chat-media').createSignedUrl(path, 3600)
        if (data?.signedUrl) next[path] = data.signedUrl
      }
      if (active && Object.keys(next).length) setSignedUrls((old) => ({ ...old, ...next }))
    }
    void signMedia()

    return () => {
      active = false
    }
  }, [messages, signedUrls, supabase])

  function localMessage(type: string, body: string, localUrl?: string): ChatMessage {
    return {
      id: `local-${crypto.randomUUID()}`,
      direction: 'inbound',
      provider: 'web',
      message_type: type,
      body,
      payload: { channel: 'web' },
      status: 'processing',
      created_at: new Date().toISOString(),
      localUrl,
    }
  }

  async function invoke(body: Record<string, unknown>, optimistic: ChatMessage) {
    setBusy(true)
    setMessages((old) => [...old, optimistic])
    try {
      const { data, error } = await supabase.functions.invoke('web-chat', { body })
      if (error) throw error
      if (data?.error) throw new Error(data.error)

      setMessages((old) => [
        ...old,
        {
          id: `reply-${crypto.randomUUID()}`,
          direction: 'outbound',
          provider: 'web',
          message_type: 'text',
          body: data?.reply || 'OK',
          payload: {
            channel: 'web',
            quick_replies: Array.isArray(data?.quickReplies) ? data.quickReplies : [],
          },
          status: 'sent',
          created_at: new Date().toISOString(),
        },
      ])
    } catch (error) {
      setMessages((old) => [
        ...old,
        {
          id: `error-${crypto.randomUUID()}`,
          direction: 'outbound',
          provider: 'web',
          message_type: 'text',
          body: `⚠️ ${error instanceof Error ? error.message : 'Pesan gagal diproses.'}`,
          payload: { channel: 'web' },
          status: 'failed',
          created_at: new Date().toISOString(),
        },
      ])
    } finally {
      setBusy(false)
    }
  }

  async function sendText() {
    const value = text.trim()
    if (!value || busy) return
    setText('')
    await invoke({ type: 'text', text: value }, localMessage('text', value))
  }

  async function sendQuickReply(reply: QuickReply) {
    if (busy) return
    await invoke(
      { type: 'text', text: reply.value },
      localMessage('text', reply.label),
    )
  }

  async function uploadAndSend(file: File, type: 'image' | 'audio') {
    if (busy) return
    if (type === 'image' && !ALLOWED_IMAGE_TYPES.has(file.type)) {
      setMessages((old) => [...old, {
        id: `error-${crypto.randomUUID()}`, direction: 'outbound', provider: 'web', message_type: 'text',
        body: '⚠️ Format foto harus JPG, PNG, atau WebP.', payload: { channel: 'web' }, status: 'failed', created_at: new Date().toISOString(),
      }])
      return
    }
    const maxBytes = type === 'image' ? MAX_IMAGE_BYTES : MAX_AUDIO_BYTES
    if (file.size > maxBytes) {
      const maxMb = Math.round(maxBytes / 1024 / 1024)
      setMessages((old) => [...old, {
        id: `error-${crypto.randomUUID()}`, direction: 'outbound', provider: 'web', message_type: 'text',
        body: `⚠️ File terlalu besar. Maksimal ${maxMb} MB untuk ${type === 'image' ? 'foto' : 'voice note'}.`, payload: { channel: 'web' }, status: 'failed', created_at: new Date().toISOString(),
      }])
      return
    }
    const ext = (file.name.split('.').pop() || (type === 'image' ? 'jpg' : 'webm')).replace(/[^a-z0-9]/gi, '')
    const path = `${authUserId}/${Date.now()}-${crypto.randomUUID()}.${ext}`
    const preview = URL.createObjectURL(file)

    setBusy(true)
    try {
      const { error: uploadError } = await supabase.storage.from('chat-media').upload(path, file, {
        contentType: file.type || (type === 'image' ? 'image/jpeg' : 'audio/webm'),
        upsert: false,
      })
      if (uploadError) throw uploadError
      setBusy(false)
      await invoke(
        { type, storagePath: path, mimeType: file.type || null },
        localMessage(type, type === 'image' ? 'Foto struk' : 'Voice note', preview),
      )
    } catch (error) {
      URL.revokeObjectURL(preview)
      setBusy(false)
      setMessages((old) => [...old, {
        id: `error-${crypto.randomUUID()}`,
        direction: 'outbound', provider: 'web', message_type: 'text',
        body: `⚠️ ${error instanceof Error ? error.message : 'Upload gagal.'}`,
        payload: { channel: 'web' }, status: 'failed', created_at: new Date().toISOString(),
      }])
    }
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMessages((old) => [...old, {
        id: `error-${crypto.randomUUID()}`,
        direction: 'outbound', provider: 'web', message_type: 'text',
        body: 'Browser ini belum mendukung rekam voice note.', payload: { channel: 'web' },
        status: 'failed', created_at: new Date().toISOString(),
      }])
      return
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const recorder = new MediaRecorder(stream)
    chunksRef.current = []
    recorder.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data) }
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop())
      const mime = recorder.mimeType || 'audio/webm'
      const blob = new Blob(chunksRef.current, { type: mime })
      const file = new File([blob], `voice-${Date.now()}.webm`, { type: mime })
      setRecording(false)
      await uploadAndSend(file, 'audio')
    }
    recorderRef.current = recorder
    recorder.start()
    setRecording(true)
  }

  function stopRecording() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
  }

  function renderFormattedText(body: string) {
    return body.split(/(\*[^*\n]+\*)/g).map((part, index) => {
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return <strong key={index}>{part.slice(1, -1)}</strong>
      }
      return <span key={index}>{part}</span>
    })
  }

  function renderMedia(m: ChatMessage) {
    const path = String(m.payload?.storage_path || '')
    const url = m.localUrl || (path ? signedUrls[path] : '')
    if (m.message_type === 'image' && url) return <Image className="chat-image" src={url} alt="Struk" width={960} height={960} unoptimized />
    if (m.message_type === 'audio' && url) return <audio className="chat-audio" controls src={url} />
    if (m.message_type === 'image') return <div className="chat-media-placeholder">📷 Foto</div>
    if (m.message_type === 'audio') return <div className="chat-media-placeholder">🎤 Voice note</div>
    return null
  }

  return (
    <section className="chat-app">
      <header className="chat-header">
        <div className="chat-avatar">Rp</div>
        <div><strong>Expense Assistant</strong><span>Untuk {username} · WhatsApp & Web satu sistem</span></div>
      </header>

      <div className="chat-scroll">
        <div className="chat-day">Percakapan keuangan</div>
        {messages.map((m, messageIndex) => {
          const mine = m.direction === 'inbound'
          const channel = m.provider === 'fonnte' ? 'WhatsApp' : 'Web'
          const isLatest = messageIndex === messages.length - 1
          const quickReplies = !mine && isLatest ? readQuickReplies(m.payload) : []

          return (
            <div className={`chat-row ${mine ? 'mine' : 'bot'}`} key={m.id}>
              <div className={`chat-bubble ${mine ? 'mine' : 'bot'}`}>
                {renderMedia(m)}
                {m.body ? <div className="chat-text">{renderFormattedText(m.body)}</div> : null}
                {m.message_type === 'audio' && typeof m.payload?.transcription === 'string' && m.payload.transcription ? (
                  <div className="chat-transcript">“{m.payload.transcription}”</div>
                ) : null}

                {quickReplies.length ? (
                  <div className="chat-quick-replies" aria-label="Pilihan balasan cepat">
                    {quickReplies.map((reply) => (
                      <button
                        key={`${m.id}-${reply.value}`}
                        type="button"
                        className={`chat-quick-reply ${reply.tone === 'default' ? '' : reply.tone}`}
                        disabled={busy}
                        onClick={() => void sendQuickReply(reply)}
                        aria-label={`Balas ${reply.label}`}
                      >
                        {reply.label}
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="chat-meta">
                  <span>{channel}</span>
                  <span>{new Date(m.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              </div>
            </div>
          )
        })}
        {busy ? <div className="chat-row bot"><div className="chat-bubble bot chat-typing"><LoaderCircle size={15} className="spin"/> sedang memproses…</div></div> : null}
        <div ref={bottomRef} />
      </div>

      <div className="chat-composer">
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) uploadAndSend(file, 'image')
          e.currentTarget.value = ''
        }} />
        <button className="chat-icon" type="button" title="Kirim foto struk" disabled={busy || recording} onClick={() => fileRef.current?.click()}><ImagePlus size={21}/></button>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Misal: kopi 18k, parkir 5k"
          rows={1}
          maxLength={4000}
          disabled={busy || recording}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              sendText()
            }
          }}
        />
        {recording ? (
          <button className="chat-icon recording" type="button" title="Stop rekaman" onClick={stopRecording}><Square size={19}/></button>
        ) : (
          <button className="chat-icon" type="button" title="Voice note" disabled={busy} onClick={startRecording}><Mic size={21}/></button>
        )}
        <button className="chat-send" type="button" disabled={busy || recording || !text.trim()} onClick={sendText}><Send size={19}/></button>
      </div>
    </section>
  )
}
