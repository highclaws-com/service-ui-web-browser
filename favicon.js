// Favicons are sent to the UI as 'cache:<url>'. The sandboxed browser downloads
// them, because the user's own browser often cannot: the site may refuse
// cross-site image loads, need the tab's cookies, or only be reachable from
// inside the sandbox.

const FAVICON_MAX_BYTES = 32 * 1024;
// 1.4 allows for base64 being about a third larger than the file itself.
const FAVICON_DATA_STR_MAX_BYTES = FAVICON_MAX_BYTES * 1.4;
const FAVICON_CACHE_SIZE = 200;
const FAVICON_RETRY_MS = 30 * 1000;
const FAVICON_TIMEOUT_MS = 10 * 1000;

// getClient(targetId) and sendCommand(client, method, params) are the
// DevTools helpers from server.js, passed in so this module needs no
// connection settings of its own.
export const createFaviconLoader = ({ getClient, sendCommand }) => {
  // faviconUrl -> { dataUrl, retryAt }. An empty dataUrl is a failed download,
  // kept until retryAt so a broken icon is not downloaded again on every poll.
  const cache = new Map();
  const pending = new Map();

  const sendWithFaviconTimeout = (client, method, params) =>
    sendCommand(client, method, params, FAVICON_TIMEOUT_MS);

  // Reads a DevTools stream into a buffer. Returns null when it is larger
  // than maxBytes.
  const readStream = async (client, handle, maxBytes) => {
    const chunks = [];
    let size = 0;
    try {
      for (;;) {
        const { data, base64Encoded, eof } = await sendWithFaviconTimeout(client, 'IO.read', { handle, size: 65536 });
        const chunk = Buffer.from(data, base64Encoded ? 'base64' : 'utf8');
        size += chunk.length;
        if (size > maxBytes) return null;
        chunks.push(chunk);
        if (eof) return Buffer.concat(chunks);
      }
    } finally {
      await sendWithFaviconTimeout(client, 'IO.close', { handle }).catch(() => {});
    }
  };

  const fetchDataUrl = async (tabId, url) => {
    let client;
    try {
      client = await getClient(tabId);
      const { frameTree } = await sendWithFaviconTimeout(client, 'Page.getFrameTree');
      // Loads the icon as the tab itself would, with its cookies and network
      // access, and without the cross-site checks that apply to the UI.
      const { resource } = await sendWithFaviconTimeout(client, 'Network.loadNetworkResource', {
        frameId: frameTree.frame.id,
        url,
        options: { disableCache: false, includeCredentials: true }
      });
      if (!resource.success || !resource.stream) return '';

      const body = await readStream(client, resource.stream, FAVICON_MAX_BYTES);
      const status = resource.httpStatusCode;
      if (!body || !body.length || (status && (status < 200 || status > 299))) return '';

      const contentType = Object.entries(resource.headers || {})
        .find(([name]) => name.toLowerCase() === 'content-type')?.[1];
      let type = (contentType || '').split(';')[0].trim().toLowerCase();
      if (!type.startsWith('image/')) type = 'image/x-icon';

      return `data:${type};base64,${body.toString('base64')}`;
    } catch (err) {
      console.error('API Error (favicon):', err.message);
      return '';
    } finally {
      if (client) await client.close().catch(() => {});
    }
  };

  // Returns 'cache:<url>'; /api/favicon waits for the icon while it downloads.
  const cacheFavicon = (tabId, url) => {
    if (url.startsWith('data:')) {
      return (url.startsWith('data:image/') && url.length <= FAVICON_DATA_STR_MAX_BYTES) ? url : '';
    }
    // Cannot download, e.g. chrome://newtab/icon.png or ''.
    if (!/^https?:/i.test(url)) return '';

    const cached = cache.get(url);
    // Download failed less than FAVICON_RETRY_MS ago; wait before retrying.
    if (cached && !cached.dataUrl && Date.now() < cached.retryAt) return '';

    // Not cached yet, download it now.
    if (!cached?.dataUrl && !pending.has(url)) {
      pending.set(url, fetchDataUrl(tabId, url)
        /* dataUrl is the downloaded icon, e.g. data:image/x-icon;base64,AAABAA... */
        .then((dataUrl) => {
          cache.delete(url);
          if (cache.size >= FAVICON_CACHE_SIZE) {
            cache.delete(cache.keys().next().value);
          }
          cache.set(url, {
            dataUrl,
            retryAt: Date.now() + FAVICON_RETRY_MS
          });
        })
        .finally(() =>
          pending.delete(url)
        ));
    }
    // Already cached or downloading, use url as the key.
    return `cache:${url}`;
  };

  // Returns the downloaded icon as a data: URL, waiting while it downloads,
  // or '' if it is not cached.
  const getCachedFaviconDataUrl = async (url) => {
    await pending.get(url);
    return cache.get(url)?.dataUrl || '';
  };
  return { cacheFavicon, getCachedFaviconDataUrl };
};
