import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import CDP from 'chrome-remote-interface';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const port = process.env.PORT || 8080;

const BROWSER_HOST = process.env.BROWSER_HOST || 'web_browser';
const BROWSER_PORT = parseInt(process.env.BROWSER_PORT || '9223', 10);
const STREAM_URL = process.env.BROWSER_STREAM_URL || '../web-browser-webrtc/?usr=admin&pwd=admin&cast=1&mute_chat=1';
const STREAM_HEALTH_URL = process.env.BROWSER_STREAM_HEALTH_URL || `http://${BROWSER_HOST}:8080/web-browser-webrtc/health`;
let browserColorScheme = 'light';
let browserLanguage = 'en-US';

app.use(express.json());

const getClient = async (target) => {
  if (target) {
    return await CDP({ host: BROWSER_HOST, port: BROWSER_PORT, target });
  }
  return await CDP({ host: BROWSER_HOST, port: BROWSER_PORT });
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

const setTargetColorScheme = async (id, scheme = browserColorScheme, reload = false) => {
  let client;
  try {
    client = await getClient(id);
    // Pass the user's dark/light preference to the webpage's
    // prefers-color-scheme media query.
    await client.Emulation.setEmulatedMedia({
      features: [
        { name: 'prefers-color-scheme', value: scheme }
      ]
    });
    if (reload) {
      await client.Page.reload({ ignoreCache: false });
    }
    return { id, status: 'ok' };
  } catch (err) {
    console.error('API Error (color-scheme):', err);
    return { id, status: 'error', error: err.message };
  } finally {
    if (client) await client.close();
  }
};

const languageSettings = (language = browserLanguage) => {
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

const setTargetLanguage = async (id, language = browserLanguage, reload = false) => {
  const { locale, acceptLanguage } = languageSettings(language);
  let client;
  try {
    client = await getClient(id);
    // Keep language emulation header-based and separate from color-scheme
    // emulation. Using setUserAgentOverride here would reset dark tabs to light.
    await client.Network.enable();
    await client.Network.setExtraHTTPHeaders({
      headers: { 'Accept-Language': acceptLanguage }
    });
    await client.Emulation.setLocaleOverride({ locale });
    if (reload) {
      await client.Page.reload({ ignoreCache: false });
    }
    return { id, status: 'ok' };
  } catch (err) {
    console.error('API Error (language):', err);
    return { id, status: 'error', error: err.message };
  } finally {
    if (client) await client.close();
  }
};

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
    res.json(await listTabs());
  } catch (err) {
    console.error('API Error (tabs):', err);
    res.status(500).json({ error: err.message });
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
    const target = await CDP.New({ host: BROWSER_HOST, port: BROWSER_PORT, url: 'about:blank' });
    let client;
    try {
      client = await getClient(target.id);
      const { locale, acceptLanguage } = languageSettings();
      // Apply the saved theme explicitly before the first navigation. Language
      // is applied below via request headers because setUserAgentOverride cannot
      // include prefers-color-scheme and would reset this dark/light override.
      await client.Emulation.setEmulatedMedia({
        features: [
          { name: 'prefers-color-scheme', value: browserColorScheme }
        ]
      });
      await client.Network.enable();
      await client.Network.setExtraHTTPHeaders({
        headers: { 'Accept-Language': acceptLanguage }
      });
      await client.Emulation.setLocaleOverride({ locale });
      await client.Page.navigate({ url });
    } finally {
      if (client) await client.close();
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
    const { Page } = client;
    const { currentIndex, entries } = await Page.getNavigationHistory();
    if (currentIndex > 0) {
      await Page.navigateToHistoryEntry({ entryId: entries[currentIndex - 1].id });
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
    const { Page } = client;
    const { currentIndex, entries } = await Page.getNavigationHistory();
    if (currentIndex < entries.length - 1) {
      await Page.navigateToHistoryEntry({ entryId: entries[currentIndex + 1].id });
    }
    res.json({ status: 'ok' });
  } catch (err) {
    console.error('API Error (forward):', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (client) await client.close();
  }
});

app.post('/api/reload/:id?', async (req, res) => {
  let client;
  try {
    client = await getClient(req.params.id);
    await client.Page.reload({ ignoreCache: false });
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

    client = await getClient(req.params.id);
    await client.Input.insertText({ text });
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
    await client.Input.dispatchKeyEvent({ type: 'keyDown', ...event });
    await client.Input.dispatchKeyEvent({ type: 'keyUp', ...event });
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
