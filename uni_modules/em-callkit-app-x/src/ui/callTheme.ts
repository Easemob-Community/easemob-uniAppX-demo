import type { AgoraCallTheme } from './ui'

export type CallThemeMode = 'light' | 'dark'

const dark = {
  backgroundColor: '#0b0b0f', textColor: '#ffffff',
  mutedTextColor: 'rgba(255, 255, 255, 0.72)', statusTextColor: 'rgba(255, 255, 255, 0.88)',
  errorTextColor: '#ff9aa6', placeholderBackgroundColor: '#1b1e25', cardBackgroundColor: '#1b1e25',
  controlBackgroundColor: '#ffffff', controlMutedColor: 'rgba(255, 255, 255, 0.32)',
  accentColor: '#4d7cfe', dangerColor: '#ff3b30', acceptColor: '#34c759',
  overlayBackgroundColor: '#202634', sheetBackgroundColor: '#1b1e25', linkColor: '#97b5ff',
  callingBackgroundColor: '#0b0b0f'
}
const light = {
  ...dark, backgroundColor: '#c4ddfa', textColor: '#162844', mutedTextColor: '#405572',
  statusTextColor: '#2d4666', errorTextColor: '#a91e37', placeholderBackgroundColor: '#d8e7fc',
  cardBackgroundColor: '#d8e7fc', controlMutedColor: '#526989', accentColor: '#385bdc',
  overlayBackgroundColor: '#ffffff', sheetBackgroundColor: '#f5f8ff', linkColor: '#254fce',
  callingBackgroundColor: '#c4ddfa', callingAvatarBackgroundColor: '#e4edff', callingLoadingColor: '#385bdc'
}

// 旧版 JavaScript 调用方传入已移除的模式时使用默认深色。
function normalizeMode(value: CallThemeMode): CallThemeMode {
  return value === 'light' ? 'light' : 'dark'
}

export function createCallTheme(initial: CallThemeMode = 'dark', overrides: AgoraCallTheme = {}, refresh: () => void) {
  let stopped = false
  function resolve(appearance: CallThemeMode) {
    const base = appearance === 'dark' ? dark : light
    // 全屏通话默认固定深色，显式自定义底色时沿用对应主题的前景色。
    const surfaceAppearance = overrides.backgroundColor ? appearance : 'dark'
    const surface = surfaceAppearance === 'dark' ? dark : light
    const palette = { ...base, ...overrides, appearance }
    const stage = {
      ...surface, ...overrides, appearance,
      surfaceAppearance,
      callingBackgroundColor: overrides.callingBackgroundColor || overrides.backgroundColor || surface.callingBackgroundColor,
      sheetBackgroundColor: palette.sheetBackgroundColor, linkColor: palette.linkColor,
      sheetTextColor: palette.textColor, sheetMutedColor: palette.mutedTextColor, sheetErrorColor: palette.errorTextColor
    }
    return { palette, stage }
  }
  let colors = resolve(normalizeMode(initial))
  return {
    current: () => colors.palette,
    stage: () => colors.stage,
    getThemeMode: () => colors.palette.appearance,
    setThemeMode(next: CallThemeMode) {
      const mode = normalizeMode(next)
      if (stopped || mode === colors.palette.appearance) return
      colors = resolve(mode)
      refresh()
    },
    dispose() { stopped = true }
  }
}
