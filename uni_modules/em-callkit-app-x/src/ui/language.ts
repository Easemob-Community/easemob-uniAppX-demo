import { builtins, type CallLanguage, type CallLanguagePacks, type CallMessages } from './messages'

export function systemLanguage(): string {
  try {
    const api = uni as any
    const info = api.getSystemInfoSync?.()
    return info?.osLanguage || info?.language || api.getLocale?.() || 'zh-CN'
  } catch { return 'zh-CN' }
}

export function resolveMessages(language: string, packs: CallLanguagePacks = {}): CallMessages {
  const tag = language.replace(/_/g, '-').toLowerCase()
  const base = tag.split('-')[0]
  const traditional = base === 'zh' && !tag.includes('-hans') && /-(hant|tw|hk|mo)(-|$)/.test(tag)
  const builtin = traditional ? 'zh-TW' : base === 'en' ? 'en' : 'zh-CN'
  const keys = Object.keys(packs)
  const find = (name: string) => keys.find(key => key.replace(/_/g, '-').toLowerCase() === name)
  const exact = find(tag)
  const generic = find(base)
  const fallback = find(builtin.toLowerCase())
  if (!exact && !generic && !fallback) return builtins[builtin]
  // Only known strings may cross the native page bridge.
  const result = { ...builtins[builtin] }
  for (const id of [fallback, generic, exact]) {
    if (!id) continue
    for (const key of Object.keys(result) as (keyof CallMessages)[]) {
      const value = packs[id]?.[key]
      if (typeof value === 'string') result[key] = value
    }
  }
  return result
}

// Some runtimes provide onLocaleChange without offLocaleChange. Share a single
// dispatcher there so logging out releases all references to the old host.
const listeners = new Set<(locale?: string) => void>()
let listening = false
function dispatch(event: { locale?: string }) {
  listeners.forEach(listener => listener(event?.locale))
}
export function createCallLanguage(initial: CallLanguage = 'zh-CN', packs: CallLanguagePacks = {}, refresh: () => void) {
  const api = uni as any
  let language = initial
  let locale = initial === 'system' ? systemLanguage() : initial
  let messages = resolveMessages(locale, packs)
  let disposed = false
  function update(next: string) {
    if (disposed || next === locale) return
    locale = next
    messages = resolveMessages(locale, packs)
    refresh()
  }
  function changed(value?: string) {
    if (language === 'system') update(value || systemLanguage())
  }
  const resume = () => changed()
  function subscribe() {
    if (language !== 'system') return
    listeners.add(changed)
    if (!listening && typeof api.onLocaleChange === 'function') {
      api.onLocaleChange(dispatch)
      listening = true
    }
    api.onAppShow?.(resume)
  }
  function unsubscribe() {
    if (!listeners.delete(changed)) return
    api.offAppShow?.(resume)
    if (!listeners.size && listening && typeof api.offLocaleChange === 'function') {
      api.offLocaleChange(dispatch)
      listening = false
    }
  }
  subscribe()
  return {
    current: () => messages,
    getLanguage: () => language,
    setLanguage(next: CallLanguage) {
      if (disposed || !next || next === language) return
      unsubscribe()
      language = next
      subscribe()
      update(next === 'system' ? systemLanguage() : next)
    },
    dispose() { disposed = true; unsubscribe() }
  }
}
