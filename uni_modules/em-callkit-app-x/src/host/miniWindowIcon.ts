declare const plus: any

function base64(value: unknown) {
  if (typeof value !== 'string') return ''
  const raw = value.replace(/^data:image\/[\w.+-]+;base64,/i, '').replace(/\s/g, '')
  return /^[A-Za-z0-9+/]+={0,2}$/.test(raw) ? raw : ''
}

// Only packaged static resources may reach the filesystem. Keep ordinary
// Base64 synchronous and let each native decoder validate the image bytes.
export function resolveMiniWindowIcon(source: string | undefined, ready: (data: string) => void) {
  const input = typeof source === 'string' ? source.trim() : ''
  const path = input.replace(/^(?:@|_www)?\/?(?=static\/|uni_modules\/)/, '/')
  if (!/^\/(?:uni_modules\/[\w.-]+\/)?static\//.test(path)) return ready(base64(input))
  if (/[\\%?#\x00]/.test(path) || path.split('/').includes('..')) return ready('')

  let pending = true
  const finish = (value?: unknown) => {
    if (!pending) return
    pending = false
    clearTimeout(timeout)
    ready(base64(value))
  }
  const fail = () => finish()
  const timeout = setTimeout(fail, 600)
  try {
    if (typeof plus !== 'undefined' && plus.io) {
      plus.io.resolveLocalFileSystemURL('_www' + path, (entry: any) => {
        if (!pending) return
        try {
          entry.file((file: any) => {
            if (!pending) return
            try {
              const reader = new plus.io.FileReader()
              reader.onerror = fail
              reader.onloadend = (event: any) => finish(event?.target?.result)
              reader.readAsDataURL(file)
            } catch { fail() }
          }, fail)
        } catch { fail() }
      }, fail)
    } else {
      (uni as any).getFileSystemManager().readFile({
        filePath: path, encoding: 'base64',
        success: (result: any) => finish(result?.data), fail
      })
    }
  } catch { fail() }
}
