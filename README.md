# ui_web_browser

Web-based UI for remote browser control via Chrome DevTools Protocol (CDP).

## API

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/config` | Stream URL config |
| `GET` | `/api/stream-status` | Stream health check |
| `GET` | `/api/tabs` | List open tabs |
| `GET` | `/api/favicon?url=` | Cached tab icon |
| `POST` | `/api/new-tab` | Open new tab |
| `POST` | `/api/switch-tab/:id` | Switch to tab |
| `POST` | `/api/close-tab/:id` | Close tab |
| `POST` | `/api/back/:id?` | Navigate back |
| `POST` | `/api/forward/:id?` | Navigate forward |
| `POST` | `/api/reload/:id?` | Restore the browser window and reload page |
| `POST` | `/api/color-scheme` | Set light/dark mode |
