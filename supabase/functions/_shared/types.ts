export type CurrencyCode = 'IDR' | 'JPY'

export type FonntePayload = {
  device?: string | number
  sender?: string
  from?: string
  phone?: string
  message?: string
  text?: string
  body?: string
  caption?: string
  member?: string
  name?: string
  location?: string
  url?: string
  filename?: string
  extension?: string
  timestamp?: string | number
  inboxid?: string | number
  id?: string | number
  message_id?: string | number
  messageId?: string | number
  secret?: string
  secret_key?: string
  secretKey?: string
  key?: string
  [key: string]: unknown
}

export type AccountContext = {
  account: {
    id: string
    username: string
    status: 'pending' | 'active' | 'disabled'
    timezone: string
    auth_user_id: string | null
  }
  phone: {
    id: string
    account_id: string
    phone_e164: string
    is_primary: boolean
    is_verified: boolean
  }
  activeCurrency: CurrencyCode
}

export type AmountMatch = {
  amount: number
  currencyCode: CurrencyCode
  matchedText: string
  start: number
  end: number
  explicitCurrency: boolean
}

export type ParsedDraft = {
  raw: string
  amount: number
  currency_code: CurrencyCode
  payment_method: string | null
  occurred_on: string
  merchant: string | null
  item_description: string | null
  descriptionText: string
}

export type Classification = {
  category_id: string | null
  subcategory_id: string | null
  category_name: string
  subcategory_name: string | null
  merchant: string | null
  item_description: string | null
  source:
    | 'manual'
    | 'user_rule'
    | 'keyword'
    | 'merchant'
    | 'history'
    | 'ai_primary'
    | 'ai_fallback'
    | 'import'
    | 'unknown'
  confidence: number | null
  ai_provider?: string | null
  ai_model?: string | null
}

export type StoredTransaction = {
  id: string
  amount: number
  currency_code: CurrencyCode
  category_id: string | null
  subcategory_id: string | null
  merchant: string | null
  item_description: string | null
  payment_method: string | null
  occurred_on: string
  classification_source: string
}

export type CategoryRecord = {
  id: string
  account_id: string | null
  parent_id: string | null
  name: string
  slug: string | null
  icon: string | null
  source: string
  is_active: boolean
}
