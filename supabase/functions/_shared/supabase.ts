import { createClient } from 'npm:@supabase/supabase-js@2.117.2'

function getSecretKey(): string {
  const modern = Deno.env.get('SUPABASE_SECRET_KEYS')
  if (modern) {
    const parsed = JSON.parse(modern)
    if (parsed.default) return parsed.default
    const first = Object.values(parsed)[0]
    if (typeof first === 'string') return first
  }

  const modernSingle = Deno.env.get('SUPABASE_SECRET_KEY')
  if (modernSingle) return modernSingle

  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (legacy) return legacy

  throw new Error('Supabase secret/service-role key is unavailable in Edge Function environment.')
}

export function createAdminClient() {
  const url = Deno.env.get('SUPABASE_URL')
  if (!url) throw new Error('SUPABASE_URL is missing.')

  return createClient(url, getSecretKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })
}

export type AdminClient = ReturnType<typeof createAdminClient>
