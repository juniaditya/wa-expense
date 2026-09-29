'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Mic, Send, Square, LoaderCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

type Msg = {
  id: string
  direction: 'inbound' | 'outbound'
  provider: string
  message_type: string
  body: string | null
  payload: Record<string, any> | null
  status: string
  error_text?: string | null
  created_at: string
  localUrl?: string
}

export function ChatClient({
  username,
  authUserId,
  initialMessages,
}: {
  username: string
  authUserId: string
  initialMessages: Msg[]
}) {
  const supabase = useMemo(() => createClient(), [])
  const [messages, setMessages] = useState<Msg[]>(initialMessages)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState(false)
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({})
  const fileRef = useRef<HTMLInputElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])

  useEffect(() => setMessages(initialMessages), [initialMessages])
  useEffect(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), [messages, busy])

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
    signMedia()
    return () => { active = false }
  }, [messages, signedUrls, supabase])

  function localMessage(type: string, body: string, localUrl?: string): Msg {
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

  async function invoke(body: Record<string, unknown>, optimistic: Msg) {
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
          payload: { channel: 'web' },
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

  async function uploadAndSend(file: File, type: 'image' | 'audio') {
    if (busy) return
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

  function renderMedia(m: Msg) {
    const path = String(m.payload?.storage_path || '')
    const url = m.localUrl || (path ? signedUrls[path] : '')
    if (m.message_type === 'image' && url) return <img className="chat-image" src={url} alt="Struk" />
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
        {messages.map((m) => {
          const mine = m.direction === 'inbound'
          const channel = m.provider === 'fonnte' ? 'WhatsApp' : 'Web'
          return (
            <div className={`chat-row ${mine ? 'mine' : 'bot'}`} key={m.id}>
              <div className={`chat-bubble ${mine ? 'mine' : 'bot'}`}>
                {renderMedia(m)}
                {m.body ? <div className="chat-text">{m.body}</div> : null}
                {m.payload?.transcription && m.message_type === 'audio' ? (
                  <div className="chat-transcript">“{String(m.payload.transcription)}”</div>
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
          placeholder="Ketik seperti di WhatsApp: sate 15k bca, bulan ini habis berapa?..."
          rows={1}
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
