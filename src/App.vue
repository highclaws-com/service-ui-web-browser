<template>
  <div class="browser-app" :class="{ 'fullscreen-mode': fullscreenMode }">
    <Toast />
    <Drawer v-model:visible="drawerVisible" :modal="false" position="left" class="tabs-drawer" :base-z-index="3000">
      <template #container="{ closeCallback }">
        <aside class="drawer-shell">
          <div class="drawer-header">
            <span class="drawer-title"><i class="pi pi-clone" />{{ t('tabs') }}</span>
            <div class="drawer-header-actions">
              <Button icon="pi pi-plus" rounded size="small" :aria-label="t('new_tab')" v-tooltip.bottom="t('new_tab')" @click="newTab" />
              <Button icon="pi pi-times" text rounded size="small" :aria-label="t('close_drawer')" v-tooltip.bottom="t('close_drawer')" @click="closeCallback" />
            </div>
          </div>

          <div class="tab-list">
            <button
              v-for="tab in tabs"
              :key="tab.id"
              class="tab-item"
              :class="{ active: tab.id === activeTargetId }"
              v-tooltip.right="t('switch_tab')"
              @click="switchTab(tab.id)"
            >
              <img
                v-if="tab.faviconUrl && !faviconFailed[tab.faviconUrl]"
                class="favicon"
                :src="resolveCachedFavicon(tab.faviconUrl)"
                alt=""
                @error="faviconFailed[tab.faviconUrl] = true"
              />
              <span v-else class="favicon fallback"><i class="pi pi-globe" /></span>
              <span class="tab-text">
                <span class="tab-title">{{ tab.title || 'Untitled' }}</span>
                <span class="tab-url">{{ tab.url || 'about:blank' }}</span>
              </span>
              <Button
                icon="pi pi-times"
                text
                rounded
                size="small"
                class="close-tab"
                v-tooltip.left="t('close_tab')"
                @click.stop="closeTab(tab.id)"
              />
            </button>
          </div>
        </aside>
      </template>
    </Drawer>

    <Toolbar class="header-glass">
      <template #start>
        <Button icon="pi pi-clone" rounded text size="small" class="drawer-toggle" :aria-label="t('open_tabs')" v-tooltip.bottom="t('open_tabs')" @click="drawerVisible = true" />
        <div class="title-block">
          <span class="reflected-section-title">{{ t('app_title') }}</span>
        </div>
      </template>
      <template #end>
        <div class="actions-group">
          <Button
            :icon="isDark ? 'pi pi-sun' : 'pi pi-moon'"
            text
            rounded
            v-tooltip.bottom="isDark ? t('light_mode') : t('dark_mode')"
            @click="toggleTheme"
          />
          <Button
            icon="pi pi-language"
            text
            rounded
            v-tooltip.bottom="t('language')"
            @click="onLangClick"
            aria-haspopup="true"
            aria-controls="lang_menu"
          />
          <Menu ref="langMenu" id="lang_menu" :model="langItems" :popup="true" />
        </div>
      </template>
    </Toolbar>

    <main class="stage">
      <section class="theater-card">
        <div class="theater-header">
          <div class="theater-controls">
            <div v-if="fullscreenMode" class="tabs-control">
              <Button icon="pi pi-clone" rounded text size="small" :aria-label="t('open_tabs')" v-tooltip.bottom="t('open_tabs')" @click="drawerVisible = true" />
            </div>
            <div class="nav-controls">
              <Button icon="pi pi-arrow-left" rounded text size="small" :aria-label="t('back')" v-tooltip.bottom="t('back')" @click="navigateBack" />
              <Button icon="pi pi-arrow-right" rounded text size="small" :aria-label="t('forward')" v-tooltip.bottom="t('forward')" @click="navigateForward" />
              <Button icon="pi pi-refresh" rounded text size="small" :aria-label="t('refresh')" v-tooltip.bottom="t('refresh')" @click="reloadTab" />
            </div>
          </div>
          <div class="address-pill">
            <span class="live-dot" :class="{ off: !streaming }" :title="streaming ? t('streaming') : t('off')" />
            <i class="pi pi-lock" />
            <span class="address-text">
              <span v-if="activeTab?.url" class="address-copy" v-tooltip.bottom="t('copy_url')" @click="copyActiveUrl">{{ activeTab.url }}</span>
              <span v-else>{{ t('waiting_for_tab') }}</span>
            </span>
          </div>
          <div class="view-actions">
            <Button
              icon="pi pi-objects-column"
              text
              size="small"
              class="mobile-keyboard-button"
              :aria-label="t('show_keyboard')"
              v-tooltip.bottom="t('show_keyboard')"
              @pointerdown.prevent="showMobileKeyboard"
            />
            <Button
              icon="pi pi-clipboard"
              text
              size="small"
              :aria-label="t('paste')"
              v-tooltip.bottom="t('paste')"
              @click="pasteClipboard"
            />
            <Button
              :icon="fullscreenMode ? 'pi pi-window-minimize' : 'pi pi-window-maximize'"
              text
              size="small"
              :aria-label="fullscreenMode ? t('exit_fullscreen') : t('fullscreen')"
              v-tooltip.bottom="fullscreenMode ? t('exit_fullscreen') : t('fullscreen')"
              @click="toggleFullscreenMode"
            />
          </div>
        </div>

        <div class="theater-view">
          <iframe v-if="streamSrc" :src="streamSrc" allow="clipboard-read *; clipboard-write *; autoplay" />
          <textarea
            ref="mobileKeyboardInput"
            class="mobile-keyboard-input"
            :aria-label="t('mobile_keyboard_input')"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck="false"
            inputmode="text"
            enterkeyhint="enter"
            @beforeinput="onMobileKeyboardBeforeInput"
            @input="onMobileKeyboardInput"
            @keydown="onMobileKeyboardKeydown"
            @compositionstart="isComposingKeyboardInput = true"
            @compositionend="onMobileKeyboardCompositionEnd"
          />
        </div>
      </section>
    </main>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import Button from 'primevue/button'
import Drawer from 'primevue/drawer'
import Menu from 'primevue/menu'
import Toast from 'primevue/toast'
import Toolbar from 'primevue/toolbar'
import Tooltip from 'primevue/tooltip'
import { useToast } from 'primevue/usetoast'
import { useTranslation } from 'i18next-vue'

const { i18next, t } = useTranslation()
const toast = useToast()
const vTooltip = Tooltip

const drawerVisible = ref(false)
const isLayoutDebug = import.meta.env.VITE_UI_LAYOUT_DEBUG === 'true'
const mockData = {
  tabs: Array.from({ length: 5 }, (_, groupIndex) => [
    {
      id: `mock-tab-${groupIndex + 1}-1`,
      title: 'HighClaws Console',
      url: 'https://console.highclaws.dev/sandboxes',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=highclaws.dev&sz=64',
      type: 'page'
    },
    {
      id: `mock-tab-${groupIndex + 1}-2`,
      title: 'Vue Documentation',
      url: 'https://vuejs.org/guide/introduction.html',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=vuejs.org&sz=64',
      type: 'page'
    },
    {
      id: `mock-tab-${groupIndex + 1}-3`,
      title: 'GitHub Pull Request',
      url: 'https://github.com/highclaws/core/pulls',
      faviconUrl: 'https://github.githubassets.com/favicons/favicon.svg',
      type: 'page'
    }
  ]).flat()
}

const tabs = ref(isLayoutDebug ? [...mockData.tabs] : [])
// Icons that failed to display, so the globe icon is shown instead of a broken image.
const faviconFailed = reactive({})
const activeTargetId = ref('')
const streamSrc = ref('')
const streaming = ref(false)
const isDark = ref(false)
const fullscreenMode = ref(false)
const mobileKeyboardInput = ref()
const isComposingKeyboardInput = ref(false)
const config = ref({ streamUrl: '../web-browser-webrtc/?usr=admin&pwd=admin&cast=1&mute_chat=1' })
let refreshTimer
let streamStatusTimer
// Set when the component unmounts so an in-flight tab poll does not schedule another.
let unmounted = false

const apiBase = (import.meta.env.BASE_URL || '').replace(/\/$/, '')

const activeTab = computed(() => tabs.value.find((tab) => tab.id === activeTargetId.value) || tabs.value[0])

const langMenu = ref()
const langItems = [
  { label: 'English', command: () => changeLanguage('en-US') },
  { label: 'Deutsch', command: () => changeLanguage('de-DE') },
  { label: 'Français', command: () => changeLanguage('fr-FR') },
  { label: '简体中文', command: () => changeLanguage('zh-CN') },
  { label: '繁體中文', command: () => changeLanguage('zh-TW') },
  { label: '日本語', command: () => changeLanguage('ja-JP') },
  { label: '한국어', command: () => changeLanguage('ko-KR') },
  { label: 'Español', command: () => changeLanguage('es-ES') },
  { label: 'Português', command: () => changeLanguage('pt-BR') }
]

const onLangClick = (event) => {
  langMenu.value.toggle(event)
}

const syncBrowserColorScheme = async (reloadActive = false) => {
  await api('/api/color-scheme', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      scheme: isDark.value ? 'dark' : 'light',
      reloadTargetId: reloadActive ? activeTargetId.value || activeTab.value?.id : undefined
    })
  }).catch(() => null)
}

const syncBrowserLanguage = async (reloadActive = false) => {
  await api('/api/language', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      language: i18next.language || 'en-US',
      reloadTargetId: reloadActive ? activeTargetId.value || activeTab.value?.id : undefined
    })
  }).catch(() => null)
}

const changeLanguage = async (language) => {
  await i18next.changeLanguage(language)
  await syncBrowserLanguage(true)
  await loadTabs()
}

const applyTheme = (dark) => {
  const html = document.documentElement
  if (dark) {
    html.classList.add('p-dark')
  } else {
    html.classList.remove('p-dark')
  }
}

const toggleTheme = () => {
  isDark.value = !isDark.value
  applyTheme(isDark.value)
  localStorage.setItem('theme', isDark.value ? 'dark' : 'light')
  syncBrowserColorScheme(true)
}

const toggleFullscreenMode = () => {
  fullscreenMode.value = !fullscreenMode.value
}

const copyActiveUrl = async () => {
  const url = activeTab.value?.url
  if (!url) return

  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(url)
    } else {
      const textarea = document.createElement('textarea')
      textarea.value = url
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
    }
    toast.add({ severity: 'success', summary: t('url_copied'), life: 2000 })
  } catch (err) {
    toast.add({ severity: 'error', summary: t('url_copy_failed'), life: 2500 })
  }
}

const resolveCachedFavicon = (faviconUrl) => {
  if (faviconUrl.startsWith('cache:')) {
    const url = encodeURIComponent(faviconUrl.slice(6))
    return `${apiBase}/api/favicon?url=${url}`
  } else {
    return faviconUrl
  }
}

const api = async (path, options = {}) => {
  const response = await fetch(`${apiBase}${path}`, options)
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || response.statusText)
  }
  return response.json()
}

const loadConfig = async () => {
  config.value = await api('/api/config')
}

const loadTabs = async () => {
  if (isLayoutDebug) {
    return
  }

  try {
    tabs.value = await api('/api/tabs')
  } catch (err) {
    tabs.value = []
  }
  const visibleTab = tabs.value.find((tab) => tab.visible)
  if (visibleTab) {
    activeTargetId.value = visibleTab.id
  } else if (!tabs.value.some((tab) => tab.id === activeTargetId.value)) {
    activeTargetId.value = tabs.value[0]?.id || ''
  }
}

// Schedules the next tab poll 3 seconds after the current one finishes,
// so slow /api/tabs responses never overlap.
const pollTabs = () => {
  refreshTimer = window.setTimeout(async () => {
    await loadTabs()
    if (!unmounted) pollTabs()
  }, 3000)
}

const loadStreamStatus = async () => {
  const status = await api('/api/stream-status').catch(() => ({ streaming: false }))
  streaming.value = Boolean(status.streaming)
}

const switchTab = async (id) => {
  if (!id) return
  await api(`/api/switch-tab/${encodeURIComponent(id)}`, { method: 'POST' })
  activeTargetId.value = id
  await syncBrowserColorScheme()
  await loadTabs()
}

const closeTab = async (id) => {
  await api(`/api/close-tab/${encodeURIComponent(id)}`, { method: 'POST' })
  if (activeTargetId.value === id) {
    activeTargetId.value = ''
  }
  await loadTabs()
}

const newTab = async () => {
  const language = i18next.language || 'en-US'
  // gl=us keeps the sandbox's location from being shown on the Google homepage.
  // Google needs an explicit hl only when the selected language is English.
  // Accepted: hl pins the page, so a Google tab opened in English stays English
  // after any language switch, e.g. ?hl=en-US&gl=us still reloads in English
  // after switching to de-DE. Open a new tab to get the new language.
  const google_url = language === 'en-US'
    ? `https://www.google.com/?hl=${language}&gl=us`
    : 'https://www.google.com/?gl=us'
  const result = await api('/api/new-tab', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: google_url,
      colorScheme: isDark.value ? 'dark' : 'light',
      language
    })
  })
  if (result.id) {
    await switchTab(result.id)
  } else {
    await loadTabs()
  }
}

const targetPath = (base) => {
  const id = activeTargetId.value || activeTab.value?.id
  return id ? `${base}/${encodeURIComponent(id)}` : base
}

const navigateBack = async () => {
  await api(targetPath('/api/back'), { method: 'POST' })
  await loadTabs()
}

const navigateForward = async () => {
  await api(targetPath('/api/forward'), { method: 'POST' })
  await loadTabs()
}

const reloadTab = async () => {
  await api(targetPath('/api/reload'), { method: 'POST' })
  await loadTabs()
}

let inputQueue = Promise.resolve()

const queueInput = (send) => {
  const sent = inputQueue.then(send)
  inputQueue = sent.catch(() => null)
  return sent
}

const sendBrowserText = async (text) => {
  if (!text) return
  return queueInput(() => api(targetPath('/api/type'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text })
  }))
}

const pasteClipboard = async () => {
  try {
    const text = await navigator.clipboard.readText()
    if (!text) return
    await sendBrowserText(text)
  } catch {
    toast.add({ severity: 'error', summary: t('paste_failed'), life: 2500 })
  }
}

const sendBrowserKey = async (key) => {
  await queueInput(() => api(targetPath('/api/key'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key })
  })).catch(() => null)
}

const clearMobileKeyboardInput = () => {
  if (mobileKeyboardInput.value) {
    mobileKeyboardInput.value.value = ''
  }
}

const showMobileKeyboard = () => {
  clearMobileKeyboardInput()
  mobileKeyboardInput.value?.focus({ preventScroll: true })
}

const onMobileKeyboardInput = async (event) => {
  if (isComposingKeyboardInput.value) return
  const text = event.target.value
  clearMobileKeyboardInput()
  await sendBrowserText(text)
}

const onMobileKeyboardBeforeInput = async (event) => {
  if (isComposingKeyboardInput.value) return

  if (event.inputType === 'deleteContentBackward') {
    event.preventDefault()
    clearMobileKeyboardInput()
    await sendBrowserKey('Backspace')
    return
  }

  if (event.inputType === 'insertLineBreak') {
    event.preventDefault()
    clearMobileKeyboardInput()
    await sendBrowserKey('Enter')
    return
  }

  if ((event.inputType === 'insertText' || event.inputType === 'insertFromPaste') && event.data) {
    event.preventDefault()
    clearMobileKeyboardInput()
    await sendBrowserText(event.data)
  }
}

const onMobileKeyboardCompositionEnd = async (event) => {
  isComposingKeyboardInput.value = false
  const text = event.target.value
  clearMobileKeyboardInput()
  await sendBrowserText(text)
}

const onMobileKeyboardKeydown = async (event) => {
  const passthroughKeys = new Set(['Backspace', 'Enter', 'Tab', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Escape'])
  if (!passthroughKeys.has(event.key)) return

  event.preventDefault()
  clearMobileKeyboardInput()
  await sendBrowserKey(event.key)
}

const startStream = () => {
  const url = new URL(config.value.streamUrl, window.location.href)
  url.searchParams.set('_stream', String(Date.now()))
  streamSrc.value = url.toString()
}

onMounted(async () => {
  const queryTheme = new URLSearchParams(window.location.search).get('theme')
  if (queryTheme === 'dark' || queryTheme === 'light') {
    localStorage.setItem('theme', queryTheme)
    isDark.value = queryTheme === 'dark'
  } else {
    const savedTheme = localStorage.getItem('theme')
    isDark.value = savedTheme === 'dark' || (!savedTheme && window.matchMedia('(prefers-color-scheme: dark)').matches)
  }
  applyTheme(isDark.value)

  await loadConfig()
  startStream()
  loadStreamStatus()
  streamStatusTimer = window.setInterval(loadStreamStatus, 3000)

  await loadTabs()

  const targetId = new URLSearchParams(window.location.search).get('targetId')
  if (targetId) {
    // A closed tab id in the URL must not stop the rest of startup.
    await switchTab(targetId).catch(() => null)
  }

  await syncBrowserColorScheme(true)
  await syncBrowserLanguage(true)

  pollTabs()
})

onUnmounted(() => {
  unmounted = true
  window.clearTimeout(refreshTimer)
  window.clearInterval(streamStatusTimer)
})
</script>

<style scoped>
.browser-app {
  position: relative;
  z-index: 1;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.drawer-shell {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--p-surface-0);
  color: var(--p-surface-900);
}

.p-dark .drawer-shell {
  background: var(--p-surface-900);
  color: var(--p-surface-0);
}

.drawer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  padding: 1rem;
  border-bottom: 1px solid var(--p-surface-200);
}

.p-dark .drawer-header {
  border-color: var(--p-surface-700);
}

.drawer-title {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.85rem;
  font-weight: 500;
}

.drawer-header-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.tab-list {
  flex: 1;
  overflow: auto;
  padding: 0 0.75rem 1rem;
}

.tab-item {
  width: 100%;
  display: grid;
  grid-template-columns: 1.25rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.75rem;
  border: 1px solid transparent;
  border-radius: 0.9rem;
  padding: 0.75rem;
  color: inherit;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.tab-item.active {
  border-color: rgba(34, 211, 238, 0.35);
  background: rgba(8, 145, 178, 0.16);
}

.favicon {
  width: 1.15rem;
  height: 1.15rem;
  border-radius: 0.25rem;
}

.favicon.fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--p-surface-500);
}

.tab-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

.tab-title,
.tab-url {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tab-title {
  font-weight: 500;
}

.tab-url {
  color: var(--p-surface-500);
  font-size: 0.78rem;
}

.close-tab {
  opacity: 0.6;
}

/* Glass Effect */
.header-glass {
  backdrop-filter: blur(12px);
  border: 1px solid color-mix(in srgb, var(--p-surface-200) 20%, transparent);
}

.p-dark .header-glass {
  border-color: color-mix(in srgb, var(--p-surface-700) 30%, transparent);
}

/* Header */
.header-glass {
  position: sticky;
  top: 0;
  width: 100%;
  background: color-mix(in srgb, var(--p-surface-0) 60%, transparent);
  border-radius: 0;
  z-index: 1000;
  padding: 0.5rem 1rem;
}

.p-dark .header-glass {
  background: color-mix(in srgb, var(--p-surface-900) 60%, transparent);
}

.actions-group {
  display: flex;
  align-items: center;
  gap: 1.5rem;
}

.drawer-toggle {
  margin-right: 0.7rem;
}

.title-block {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.reflected-section-title {
  font-size: 1.25rem;
  line-height: 1.75rem;
  font-weight: 700;
  color: var(--p-orange-600);
  letter-spacing: 0.01em;
  padding: 0 0.08em;
  background: linear-gradient(
    to top,
    rgb(234 88 12 / 0.16) 0 42%,
    transparent 42% 100%
  );
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}

.theater-controls {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.tabs-control,
.nav-controls {
  display: flex;
  align-items: center;
  padding: 0.25rem;
  border: 1px solid rgba(148, 163, 184, 0.18);
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.62);
}

.nav-controls {
  gap: 0.35rem;
}

.live-dot {
  width: 0.7rem;
  height: 0.7rem;
  flex: 0 0 0.7rem;
  border-radius: 50%;
  background: var(--p-red-500);
  box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.75);
  animation: pulse 1.6s infinite;
}

.live-dot.off {
  background: var(--p-slate-500);
  box-shadow: none;
  animation: none;
}

.stage {
  flex: 1;
  width: 100%;
  padding: 0.75rem clamp(0.35rem, 1vw, 1rem) 1rem;
  overflow: hidden;
}

.theater-card {
  width: min(100%, calc((100vh - 9.5rem) * 16 / 9));
  max-width: 100%;
  margin: 0 auto;
  border: 1px solid rgba(148, 163, 184, 0.2);
  border-radius: 1.4rem;
  overflow: hidden;
  background: rgba(2, 6, 23, 0.76);
  box-shadow: 0 1.5rem 5rem rgba(0, 0, 0, 0.35);
}

.theater-header {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 1rem;
  align-items: center;
  padding: 0.8rem 1rem;
  border-bottom: 1px solid rgba(148, 163, 184, 0.16);
}

.address-pill {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  padding: 0.55rem 0.85rem;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.85);
  color: var(--p-slate-300);
}

.address-text {
  min-width: 0;
  flex: 1;
}

.address-copy {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.view-actions {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.mobile-keyboard-button {
  display: none;
}

.mobile-keyboard-input {
  position: fixed;
  left: 50%;
  bottom: calc(env(safe-area-inset-bottom, 0px) + 0.75rem);
  z-index: 5000;
  width: min(28rem, calc(100vw - 2rem));
  height: 2.5rem;
  transform: translateX(-50%);
  opacity: 0;
  pointer-events: none;
  resize: none;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: transparent;
  caret-color: transparent;
  font-size: 16px;
  line-height: 2.5rem;
}

.theater-view {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: var(--p-surface-50);
}

.p-dark .theater-view {
  background: var(--p-surface-900);
}

.theater-view iframe {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}

.fullscreen-mode {
  position: fixed;
  inset: 0;
  z-index: 2000;
  min-height: 100vh;
  min-height: 100dvh;
  background: #000;
  overflow: hidden;
}

.fullscreen-mode .header-glass {
  display: none;
}

.fullscreen-mode .stage {
  position: fixed;
  inset: 0;
  padding: 0;
  overflow: hidden;
}

.fullscreen-mode .theater-card {
  width: 100vw;
  height: 100vh;
  width: 100dvw;
  height: 100dvh;
  border: 0;
  border-radius: 0;
  box-shadow: none;
  display: flex;
  flex-direction: column;
}

.fullscreen-mode .theater-view {
  flex: 1;
  aspect-ratio: auto;
}

@keyframes pulse {
  0% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.72); }
  70% { box-shadow: 0 0 0 0.55rem rgba(239, 68, 68, 0); }
  100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0); }
}

@media (max-width: 760px) {
  .actions-group {
    gap: 0.75rem;
  }

  .stage {
    padding: 0.5rem 0 0.75rem;
  }

  .theater-card {
    width: 100%;
    border-left: 0;
    border-right: 0;
    border-radius: 0.75rem;
  }
}

@media (hover: none), (pointer: coarse) {
  .mobile-keyboard-button {
    display: inline-flex;
  }
}

@media (max-width: 520px) {
  .theater-header {
    grid-template-columns: 1fr auto;
    gap: 0.7rem;
  }

  .theater-controls {
    width: max-content;
    max-width: 100%;
    justify-self: center;
    grid-column: 1 / -1;
  }
}

.fullscreen-mode .stage {
  padding: 0;
}

.fullscreen-mode .theater-card {
  width: 100vw;
  height: 100vh;
  width: 100dvw;
  height: 100dvh;
  max-width: none;
  margin: 0;
  border: 0;
  border-radius: 0;
}
</style>
