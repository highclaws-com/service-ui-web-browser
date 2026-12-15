import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import CDP from 'chrome-remote-interface';
import { createFaviconLoader } from './favicon.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const port = process.env.PORT || 8080;

const BROWSER_HOST = process.env.BROWSER_HOST || 'web_browser';
const BROWSER_PORT = parseInt(process.env.BROWSER_PORT || '9223', 10);
const STREAM_URL = process.env.BROWSER_STREAM_URL || '../web-browser-webrtc/?usr=admin&pwd=admin&cast=1&mute_chat=1';
const STREAM_HEALTH_URL = process.env.BROWSER_STREAM_HEALTH_URL || `http://${BROWSER_HOST}:8080/web-browser-webrtc/health`;

// Emulation settings are scoped to a DevTools session. Keep one session open
// per target so a newer Chromium does not discard the settings as soon as the
// request that applied them finishes.
const targetPreferenceSessions = new Map();
let browserColorScheme;
let browserLanguage;

app.use(express.json());

// Rejects when a DevTools step does not finish within 3 seconds by default, so
// one unresponsive tab cannot hold an API request open.
const withTimeout = async (promise, label, timeoutMs = 3000) => {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out`));
        }, timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
};

const getClient = async (target) => {
  const connecting = CDP({ host: BROWSER_HOST, port: BROWSER_PORT, target });
  try {
    return await withTimeout(connecting, 'DevTools connection');
  } catch (err) {
    // Close a connection that opens after its request already timed out.
    connecting.then((client) => client.close(), () => {});
    throw err;
  }
};

const sendCommand = (client, method, params = {}, timeoutMs) =>
  withTimeout(client.send(method, params), `DevTools command ${method}`, timeoutMs);

const closeTargetPreferenceSession = async (id) => {
  const session = targetPreferenceSessions.get(id);
  if (!session) return;

  targetPreferenceSessions.delete(id);
  await session.then(({ client }) => client.close()).catch(() => {});
};

const getTargetPreferenceSession = (id) => {
  if (!targetPreferenceSessions.has(id)) {
    const forget = () => {
      if (targetPreferenceSessions.get(id) === session) {
        targetPreferenceSessions.delete(id);
      }
    };
    const session = getClient(id).then((client) => {
      client.once('disconnect', forget);
      return { client };
    });
    session.catch(forget);
    targetPreferenceSessions.set(id, session);
  }
  return targetPreferenceSessions.get(id);
};

const listTabs = async () => {
  const targets = await CDP.List({ host: BROWSER_HOST, port: BROWSER_PORT });
  return targets
    .filter((t) => t.type === 'page' || !t.type)
    .map((t) => ({
      id: t.id,
      title: t.title || 'Untitled',
      url: t.url || '',
      faviconUrl: t.faviconUrl || '',
      type: t.type || 'page'
    }));
};

const { cacheFavicon, getCachedFaviconDataUrl } = createFaviconLoader({ getClient, sendCommand });

const setTargetColorScheme = async (id, scheme, reload = false) => {
  let state;
  try {
    state = await getTargetPreferenceSession(id);
    // Pass the user's dark/light preference to the webpage's
    // prefers-color-scheme media query.
    await sendCommand(state.client, 'Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme }
      ]
    });
    if (reload) {
      await sendCommand(state.client, 'Page.reload', { ignoreCache: false });
    }
    return { id, status: 'ok' };
  } catch (err) {
    console.error('API Error (color-scheme):', err);
    if (state) await closeTargetPreferenceSession(id);
    return { id, status: 'error', error: err.message };
  }
};

const languageSettings = (language) => {
  const settings = {
    'de-DE': { locale: 'de-DE', acceptLanguage: 'de-DE,de,en' },
    'fr-FR': { locale: 'fr-FR', acceptLanguage: 'fr-FR,fr,en' },
    'zh-CN': { locale: 'zh-CN', acceptLanguage: 'zh-CN,zh,en' },
    'zh-TW': { locale: 'zh-TW', acceptLanguage: 'zh-TW,zh,en' },
    'ja-JP': { locale: 'ja-JP', acceptLanguage: 'ja-JP,ja,en' },
    'ko-KR': { locale: 'ko-KR', acceptLanguage: 'ko-KR,ko,en' },
    'es-ES': { locale: 'es-ES', acceptLanguage: 'es-ES,es,en' },
    'pt-BR': { locale: 'pt-BR', acceptLanguage: 'pt-BR,pt,en' },
    'en-US': { locale: 'en-US', acceptLanguage: 'en-US,en' }
  };
  return settings[language] || settings['en-US'];
};

const setTargetLanguage = async (id, language, reload = false) => {
  const { locale, acceptLanguage } = languageSettings(language);
  let state;
  try {
    state = await getTargetPreferenceSession(id);
    // Keep language emulation header-based and separate from color-scheme
    // emulation. Using setUserAgentOverride here would reset dark tabs to light.
    await sendCommand(state.client, 'Network.enable');
    await sendCommand(state.client, 'Network.setExtraHTTPHeaders', {
      headers: { 'Accept-Language': acceptLanguage }
    });
    await sendCommand(state.client, 'Emulation.setLocaleOverride', { locale });
    if (reload) {
      await sendCommand(state.client, 'Page.reload', { ignoreCache: false });
    }
    return { id, status: 'ok' };
  } catch (err) {
    console.error('API Error (language):', err);
    if (state) await closeTargetPreferenceSession(id);
    return { id, status: 'error', error: err.message };
  }
};

const isTargetVisible = async (id) => {
  let client;
  try {
    client = await getClient(id);
    const { result } = await sendCommand(client, 'Runtime.evaluate', {
      expression: "document.visibilityState === 'visible'",
      returnByValue: true
    });
    return result.value === true;
  } catch (err) {
    console.error('API Error (tab visibility):', err);
    return false;
  } finally {
    if (client) await client.close();
  }
};

const getTabVisibilityStates = (tabs) =>
  Promise.all(tabs.map(({ id }) => isTargetVisible(id)));

app.get('/api/config', (req, res) => {
  res.json({ streamUrl: STREAM_URL });
});

app.get('/api/stream-status', async (req, res) => {
  try {
    const response = await fetch(STREAM_HEALTH_URL, { signal: AbortSignal.timeout(2000) });
    res.json({ streaming: response.ok });
  } catch (err) {
    res.json({ streaming: false, error: err.message });
  }
});

app.get('/api/tabs', async (req, res) => {
  try {
    const tabs = await listTabs();
    // Targets can also be created by browser automation. Apply the last UI
    // preferences when polling discovers one, without inventing defaults before
    // the UI has sent its resolved theme and language.
    if (browserColorScheme) {
      await Promise.all(tabs.map(({ id }) => setTargetColorScheme(id, browserColorScheme)));
    }
    if (browserLanguage) {
      await Promise.all(tabs.map(({ id }) => setTargetLanguage(id, browserLanguage)));
    }

    const visibleStates = await getTabVisibilityStates(tabs);
    res.json(tabs.map((tab, index) => ({
      ...tab,
      faviconUrl: cacheFavicon(tab.id, tab.faviconUrl),
      visible: visibleStates[index]
    })));
  } catch (err) {
    console.error('API Error (tabs):', err);
    res.status(500).json({ error: err.message });
  }
});

// e.g. url=https://github.com/favicon.ico -> the cached icon as an image.
app.get('/api/favicon', async (req, res) => {
  const dataUrl = await getCachedFaviconDataUrl(req.query.url);
  if (dataUrl) {
    const icon = await fetch(dataUrl);
    res.set({
      'Cache-Control': 'private, max-age=3600',
      'Content-Security-Policy': 'sandbox'
    });
    res.type(icon.headers.get('content-type'));
    res.send(Buffer.from(await icon.arrayBuffer()));
  } else {
    res.status(404).end();
  }
});

app.post('/api/switch-tab/:id', async (req, res) => {
  try {
    await CDP.Activate({ host: BROWSER_HOST, port: BROWSER_PORT, id: req.params.id });
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (switch-tab):', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/close-tab/:id', async (req, res) => {
  try {
    await closeTargetPreferenceSession(req.params.id);
    await CDP.Close({ host: BROWSER_HOST, port: BROWSER_PORT, id: req.params.id });
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (close-tab):', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/new-tab', async (req, res) => {
  try {
    const url = req.body?.url || 'https://www.google.com';
    const browserColorScheme = req.body?.colorScheme;
    const browserLanguage = req.body?.language;
    const target = await CDP.New({ host: BROWSER_HOST, port: BROWSER_PORT, url: 'about:blank' });
    let state;
    try {
      state = await getTargetPreferenceSession(target.id);
      const { locale, acceptLanguage } = languageSettings(browserLanguage);
      // Apply the preferences sent by the UI before the first navigation.
      await sendCommand(state.client, 'Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-color-scheme', value: browserColorScheme }
        ]
      });
      await sendCommand(state.client, 'Network.enable');
      await sendCommand(state.client, 'Network.setExtraHTTPHeaders', {
        headers: { 'Accept-Language': acceptLanguage }
      });
      await sendCommand(state.client, 'Emulation.setLocaleOverride', { locale });
      await sendCommand(state.client, 'Page.navigate', { url });
    } catch (err) {
      if (state) await closeTargetPreferenceSession(target.id);
      throw err;
    }
    res.json({ status: 'ok', id: target.id });
  } catch (err) {
    console.error('API Error (new-tab):', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/back/:id?', async (req, res) => {
  let client;
  try {
    client = await getClient(req.params.id);
    const { currentIndex, entries } = await sendCommand(client, 'Page.getNavigationHistory');
    if (currentIndex > 0) {
      await sendCommand(client, 'Page.navigateToHistoryEntry', {
        entryId: entries[currentIndex - 1].id
      });
    }
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (back):', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (client) await client.close();
  }
});

app.post('/api/forward/:id?', async (req, res) => {
  let client;
  try {
    client = await getClient(req.params.id);
    const { currentIndex, entries } = await sendCommand(client, 'Page.getNavigationHistory');
    if (currentIndex < entries.length - 1) {
      await sendCommand(client, 'Page.navigateToHistoryEntry', {
        entryId: entries[currentIndex + 1].id
      });
    }
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (forward):', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (client) await client.close();
  }
});

// Fixes a black viewer: sometimes the kiosk window gets minimized in X while
// Chromium still reports fullscreen. The first "normal" leaves
// fullscreen, the second un-minimizes, then "fullscreen" restores kiosk.
const restoreWindow = async (client) => {
  const { windowId } = await sendCommand(client, 'Browser.getWindowForTarget');
  const { bounds } = await sendCommand(client, 'Browser.getWindowBounds', { windowId });
  if (bounds.windowState !== 'fullscreen') {
    for (const windowState of ['normal', 'normal', 'fullscreen']) {
      await sendCommand(client, 'Browser.setWindowBounds', { windowId, bounds: { windowState } });
    }
  }
};

app.post('/api/reload/:id?', async (req, res) => {
  let client;
  try {
    client = await getClient(req.params.id);
    await restoreWindow(client);
    await sendCommand(client, 'Page.reload', { ignoreCache: false });
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (reload):', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (client) await client.close();
  }
});

app.post('/api/type/:id?', async (req, res) => {
  let client;
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    if (!text) {
      return res.json({ status: 'ok' });
    }

    let targetId = req.params.id;
    if (!targetId) {
      const tabs = await listTabs();
      const visibleStates = await getTabVisibilityStates(tabs);
      targetId = tabs.find((tab, index) => visibleStates[index])?.id;
    }
    client = await getClient(targetId);
    await sendCommand(client, 'Input.insertText', { text });
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (type):', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (client) await client.close();
  }
});

app.post('/api/key/:id?', async (req, res) => {
  let client;
  try {
    const key = req.body?.key;
    const keys = {
      Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
      Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
      Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
      ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
      ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
      ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
      ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
      Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }
    };
    const event = keys[key];

    if (!event) {
      return res.status(400).json({ error: 'Unsupported key' });
    }

    client = await getClient(req.params.id);
    await sendCommand(client, 'Input.dispatchKeyEvent', { type: 'keyDown', ...event });
    await sendCommand(client, 'Input.dispatchKeyEvent', { type: 'keyUp', ...event });
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (key):', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (client) await client.close();
  }
});

app.post('/api/color-scheme', async (req, res) => {
  const scheme = req.body?.scheme === 'dark' ? 'dark' : 'light';
  const reloadTargetId = req.body?.reloadTargetId;
  browserColorScheme = scheme;
  const targetIds = (await listTabs()).map((tab) => tab.id);
  const results = [];

  for (const id of targetIds) {
    results.push(await setTargetColorScheme(id, scheme, id === reloadTargetId));
  }

  res.json({ status: 'ok', scheme, results });
});

app.post('/api/language', async (req, res) => {
  const language = req.body.language;
  const reloadTargetId = req.body?.reloadTargetId;
  browserLanguage = language;
  const targetIds = (await listTabs()).map((tab) => tab.id);
  const results = [];

  for (const id of targetIds) {
    results.push(await setTargetLanguage(id, language, id === reloadTargetId));
  }

  res.json({ status: 'ok', language, ...languageSettings(language), results });
});

app.use(express.static(join(__dirname, 'dist')));

app.get('*', (req, res) => {
  res.sendFile(join(__dirname, 'dist', 'index.html'));
});

app.listen(port, () => {
  console.log(`ui_web_browser listening on port ${port}`);
});
