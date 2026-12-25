import { getCurrentAccount } from '@/lib/account'
import { ChatClient, type ChatMessage } from '@/components/chat-client'

export default async function ChatPage() {
  const { supabase, account, claims } = await getCurrentAccount()

  const { data: rows, error } = await supabase
    .from('message_logs')
    .select('id,direction,provider,message_type,body,payload,status,error_text,created_at')
    .eq('account_id', account.id)
    .order('created_at', { ascending: false })
    .limit(250)

  if (error) throw error

  return (
    <ChatClient
      username={account.username}
      authUserId={String(claims.sub)}
      initialMessages={(rows || []).reverse() as unknown as ChatMessage[]}
    />
  )
}
