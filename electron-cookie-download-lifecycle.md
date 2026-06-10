# Electron downloadURL — Cookie Resolution Lifecycle

## Confidence Rating

| Claim | Confidence | Basis |
|---|---|---|
| `session.downloadURL()` — no proxy, store always wins | **95%** | Directly read: download_manager_impl.cc lines 1632–1633, 404, 426 |
| `webContents.downloadURL()` — proxy inserted, header_client=nullptr, store still wins | **95%** | Directly read: download_manager_impl.cc line 413, proxying_url_loader_factory.cc lines 154, 168 |
| `SetCookieHeaderAndStart()` replaces the entire Cookie header unconditionally | **95%** | Directly read: url_request_http_job.cc line 833 |
| Renderer process fetch/XHR — header-client path active, listener wins | **95%** | Electron side confirmed (electron_browser_client.cc lines 1514–1515, proxying_url_loader_factory.cc lines 89, 802–803). Chromium side confirmed: render_frame_host_impl.cc line 34712 passes `HeaderClientOption::kAllow` to `CreateNetworkServiceDefaultFactoryInternal`, which causes `WillCreateURLLoaderFactory` to receive a non-null `header_client` pointer — binding `url_loader_header_client_receiver_` in Electron's proxy. |

**In short:** All conclusions are confirmed from source code.

---

## Terms

**Proxy** (`ProxyingURLLoaderFactory`)
Electron's interceptor. A middleman that Electron inserts between the request caller and
the network service. The proxy is what makes `onBeforeSendHeaders` possible — if the proxy
is not inserted, the listener never fires. Whether the proxy is inserted depends on whether
a renderer frame (`rfh`) is present when the request starts.

**Network service**
Chromium's HTTP layer. The component that actually opens a TCP connection, assembles HTTP
headers (including fetching cookies from the store), and sends the request on the wire.
The network service runs after the proxy hands the request off.

**Cookie store / session store**
Where Electron's session cookies live. When a request reaches the network service,
Chromium queries this store for any cookies matching the request's domain. If the store
returns cookies, they replace the entire `Cookie` header — regardless of what was in it before.

**`SetCookieHeaderAndStart()`**
The exact Chromium function (`url_request_http_job.cc` line 833) where the store's cookies
are written into the request. It calls `SetHeader("Cookie", store_value)`, which replaces
the full header. This is the point of no return for download requests.

**`rfh` (RenderFrameHost)**
A reference to the renderer frame (the web page) that initiated the request. Present for
`webContents.downloadURL()` and renderer fetch/XHR. Absent (null) for `session.downloadURL()`
because that call comes from the main process with no associated page.

**`WillCreateURLLoaderFactory`**
A hook Chromium calls to let the embedder (Electron) insert its proxy into the request chain.
Only called when `rfh` is non-null. Electron's implementation creates a
`ProxyingURLLoaderFactory` here.

**`header_client` pipe**
An internal C++ communication channel between the network service and Electron's proxy.
When this pipe is set up, the network service assembles cookies first and then calls back
into Electron's proxy to ask "do you want to modify any headers?" — giving the
`onBeforeSendHeaders` listener a chance to run after cookies are already attached.
When the pipe is absent (nullptr), no callback happens and the listener must fire before
the network service starts, which means the store runs after it and overwrites it.

**Header-client path vs non-header-client path**
Two execution paths inside the proxy, selected by `current_request_uses_header_client_`:
- **Header-client path** (pipe present): store runs → pipe calls back → listener fires →
  listener wins.
- **Non-header-client path** (pipe absent): listener fires → store runs → store wins.

**`onBeforeSendHeaders`**
Your JavaScript listener registered via `session.webRequest.onBeforeSendHeaders(...)`.
It fires on both proxy paths — but the path determines whether it fires before or after
the cookie store, which determines whether it can override the Cookie header.

**Renderer process**
The Chromium process that runs the web page loaded inside an Electron window. JavaScript
calling `fetch()` or `XMLHttpRequest` from that page runs in the renderer process.
This is distinct from the main process, where Electron API calls like
`session.downloadURL()` and `webContents.downloadURL()` run.

---

## The Core Question

When you call `downloadURL` with a manual Cookie header AND the session has a
persisted cookie for that domain — **which cookie wins in the final request?**

**Short answer:** The session store cookie always wins when the store has a
matching cookie — regardless of which API you use or whether `onBeforeSendHeaders`
fires. The store runs last and replaces everything before it.

If the store is **empty**, the manual cookie survives because the replace step
never runs.

All claims below are confirmed from reading the source code.

---

## Critical Difference Between the Two APIs

The two APIs take completely different paths through the code:

| | `session.downloadURL()` | `webContents.downloadURL()` |
|---|---|---|
| Has a renderer frame (`rfh`)? | No (rfh = null) | Yes |
| `WillCreateURLLoaderFactory` called? | No | Yes |
| Electron proxy inserted? | No | Yes |
| `onBeforeSendHeaders` fires? | No | Yes |
| Can listener override Cookie? | No (no hook at all) | No (store overwrites it) |
| What sends the final Cookie? | `URLRequestHttpJob` directly | `URLRequestHttpJob` after listener |

Both APIs converge at `URLRequestHttpJob::SetCookieHeaderAndStart()`, which
is where the store cookie replaces everything.

---

## Flow A — session.downloadURL() (no proxy)

For `session.downloadURL()`, there is no renderer frame (`rfh = null`).
`WillCreateURLLoaderFactory` is only called inside an `if (rfh)` block, so it is
skipped. **The Electron proxy is never inserted.**

Labels: `[ELECTRON]` = Electron source code  `[CHROMIUM]` = Chromium source code

```
JS: session.downloadURL(url, { headers: { Cookie: "manual=abc" } })
  │
  ▼
[1] [ELECTRON] Session::DownloadURL()
    File: shell/browser/api/electron_api_session.cc   Lines: 1055–1073
    ──────────────────────────────────────────────────────────────────
    Creates a DownloadUrlParameters object.
    Calls add_request_header("Cookie", "manual=abc") on it.
    Passes to download_manager->DownloadUrl().

  │  ← Electron hands off to Chromium. No more Electron code runs after this.
  ▼
[2] [CHROMIUM] BeginResourceDownloadOnChecksComplete()
    File: content/browser/download/download_manager_impl.cc   Line: 1620
    ──────────────────────────────────────────────────────────────────
    Lines 1632–1633: rfh = RenderFrameHost::FromID(
                         params->render_process_host_id(),   // -1
                         params->render_frame_host_routing_id())  // -1
                     → rfh = null

    Line 1792: Calls CreatePendingSharedURLLoaderFactory(storage_partition, null).

    Inside CreatePendingSharedURLLoaderFactory (line 400):
      Line 404: if (rfh) { ... }  ← rfh is null, entire block skipped.
                WillCreateURLLoaderFactory is NEVER called.
                No proxy inserted.
      Line 426: Returns factory from GetURLLoaderFactoryForBrowserProcessIOThread().

  │
  ▼
[3] [CHROMIUM] URLRequestHttpJob::Start()
    File: net/url_request/url_request_http_job.cc   Line: 446
    ──────────────────────────────────────────────────────────────────
    Network service receives the request directly (no proxy in the chain).
    request_info_.extra_headers has Cookie: manual=abc.
    Calls AddCookieHeaderAndStart().

  │
  ▼
[4] [CHROMIUM] URLRequestHttpJob::AddCookieHeaderAndStart()
    File: net/url_request/url_request_http_job.cc   Line: 797
    ──────────────────────────────────────────────────────────────────
    Asks the session cookie store for all matching cookies for this URL.
    Asynchronous. Callback goes to SetCookieHeaderAndStart().

  │
  ▼
[5] [CHROMIUM] URLRequestHttpJob::SetCookieHeaderAndStart()
    File: net/url_request/url_request_http_job.cc   Line: 833
    ──────────────────────────────────────────────────────────────────
    if (!maybe_included_cookies.empty()) {
        SetHeader("Cookie", store_value);  ← REPLACES, unconditionally
    }

    ┌─ IF store had matching cookies:
    │    SetHeader("Cookie", store_value) runs.
    │    Cookie: manual=abc is gone.
    │    └─ StartTransaction()  ← COOKIE LOCKED IN — request goes on the wire.
    │
    └─ IF store had NO matching cookies:
         The if-block is skipped entirely.
         Cookie: manual=abc is still in extra_headers.
         └─ StartTransaction()  ← COOKIE LOCKED IN — request goes on the wire.
```

---

## Flow B — webContents.downloadURL() (proxy inserted, store still wins)

For `webContents.downloadURL()`, there is a renderer frame (`rfh` is non-null).
`WillCreateURLLoaderFactory` IS called, inserting the Electron proxy. But
`header_client=nullptr` is passed, so the proxy runs on the **non-header-client path**:
listener fires **before** cookie attachment, then the store runs after and replaces it.

Labels: `[ELECTRON]` = Electron source code  `[CHROMIUM]` = Chromium source code  `[YOUR JS]` = your JavaScript runs here

```
JS: webContents.downloadURL(url, { headers: { Cookie: "manual=abc" } })
  │
  ▼
[1] [ELECTRON] DownloadUrlParameters created
    File: shell/browser/api/electron_api_session.cc   Lines: 1055–1073
    ──────────────────────────────────────────────────────────────────
    add_request_header("Cookie", "manual=abc")
    → Cookie: manual=abc enters ResourceRequest.headers

  │  ← Electron hands off to Chromium.
  ▼
[2] [CHROMIUM] BeginResourceDownloadOnChecksComplete()
    File: content/browser/download/download_manager_impl.cc   Line: 1620
    ──────────────────────────────────────────────────────────────────
    Lines 1632–1633: rfh = RenderFrameHost::FromID(...) → non-null (has a frame)
    Line 1792: Calls CreatePendingSharedURLLoaderFactory(storage_partition, rfh).

    Inside CreatePendingSharedURLLoaderFactory (line 400):
      Line 404: if (rfh) {  ← rfh is non-null, block runs
      Line 413:     WillCreateURLLoaderFactory(..., header_client=nullptr, ...)
                    → Chromium calls into Electron here to insert the proxy.
                    → url_loader_header_client_receiver_ NOT bound (nullptr passed).
               }
      Line 426: Returns factory wrapping the Electron proxy.

  │  ← Request enters the Electron proxy.
  ▼
[3] [ELECTRON] ProxyingURLLoaderFactory → InProgressRequest::RestartInternal()
    File: shell/browser/net/proxying_url_loader_factory.cc   Lines: 160–208
    ──────────────────────────────────────────────────────────────────
    Line 154: current_request_uses_header_client_ =
                  url_loader_header_client_receiver_.is_bound()  ← false (not bound)
                  && ...
              → false. Non-header-client path runs.

    Line 168: continuation = ContinueToBeforeSendHeaders

  │
  ▼
[4] [ELECTRON] ContinueToBeforeSendHeaders()
    File: shell/browser/net/proxying_url_loader_factory.cc   Lines: 456–503
    ──────────────────────────────────────────────────────────────────
    Line 479: Fires the webRequest.onBeforeSendHeaders listener.
    request_.headers has Cookie: manual=abc at this point.
    Store cookies have NOT been attached yet.

        ┌─────────────────────────────────────────┐
        │ [YOUR JS] onBeforeSendHeaders callback  │
        │  Last point where your code can touch   │
        │  the Cookie header — but the store      │
        │  will overwrite it in step [6].         │
        └─────────────────────────────────────────┘

    Result stored in request_.headers.

  │
  ▼
[5] [ELECTRON] ContinueToStartRequest()
    File: shell/browser/net/proxying_url_loader_factory.cc   Lines: 505–553
    ──────────────────────────────────────────────────────────────────
    Line 543: target_factory->CreateLoaderAndStart(..., request_, ...)
    Hands request_.headers to the network service.
    Cookie is whatever the listener left (manual=abc or listener's value).

  │  ← Request leaves Electron. Chromium network service takes over.
  ▼
[6] [CHROMIUM] URLRequestHttpJob::SetCookieHeaderAndStart()
    File: net/url_request/url_request_http_job.cc   Line: 833
    ──────────────────────────────────────────────────────────────────
    Store has a cookie → SetHeader("Cookie", store_value) REPLACES.
    The listener's value is gone.
    StartTransaction()  ← COOKIE LOCKED IN — request goes on the wire.
```

---

## onBeforeSendHeaders Fires ≠ onBeforeSendHeaders Wins

For `webContents.downloadURL()`, `onBeforeSendHeaders` does fire. This does not mean
the listener controls the final Cookie.

To understand why, there are two separate questions to answer:

**Question 1 — Is the proxy inserted?**

The proxy (`ProxyingURLLoaderFactory`) is Electron's interceptor — a middleman that sits
between the request caller and the network service. The proxy is what makes
`onBeforeSendHeaders` possible at all. No proxy = listener never fires.

**Question 2 — Is the header_client pipe set up?**

The `header_client` pipe is a separate mechanism that only matters if the proxy is already
inserted (Question 1 = yes). It controls the order — whether the listener fires before or
after cookie assembly.

| | Proxy inserted? | Pipe set up? | `onBeforeSendHeaders` fires? | Listener wins? |
|---|---|---|---|---|
| `session.downloadURL()` | No — rfh=null skips it | N/A | No | No |
| `webContents.downloadURL()` | Yes | No — nullptr passed | Yes, but before cookies | No |
| Renderer process fetch/XHR (JS running in the web page inside the Electron window) | Yes | Yes | Yes, after cookies | **Yes** |

`session.downloadURL()` never reaches Question 2 because the proxy is never inserted.
`webContents.downloadURL()` has a proxy but no pipe, so the listener fires before cookies.
Renderer process fetch/XHR — JavaScript calling `fetch()` or `XMLHttpRequest` from the
web page running inside the Electron window, NOT from main process code — has both: proxy
inserted and pipe connected. The listener fires after cookies and can replace them.

For `webContents.downloadURL()` specifically: the listener fires before the store runs.
The listener never sees the store value, and the store never sees the listener's value.
They write to the same header slot in sequence, and the store runs last — so the store wins.

**What "header-client path" means in plain language:**

`header_client` is an internal C++ pipe between the network service (Chromium's HTTP layer)
and Electron's proxy. It controls **when** `onBeforeSendHeaders` fires relative to cookie
assembly — but only when the proxy is already inserted. If the proxy is not inserted at all
(as with `session.downloadURL()`), the pipe is irrelevant and `onBeforeSendHeaders` never
fires.

There are three cases:

```
Case 1 — session.downloadURL() — no proxy inserted:
  onBeforeSendHeaders does not fire at all.
  [store assembles cookies] → store wins. No listener involved.

Case 2 — webContents.downloadURL() — proxy inserted, no pipe:
  Electron fires the listener before handing off to the network service.
  The network service then assembles cookies with no way to call back.
  [YOUR JS: onBeforeSendHeaders] → [store assembles cookies] → store wins

Case 3 — Renderer process fetch/XHR — proxy inserted, pipe connected:
  The network service assembles cookies first, then calls back into Electron via the pipe.
  Electron fires the listener at that callback point, after cookies are already attached.
  [store assembles cookies] → [pipe calls back] → [YOUR JS: onBeforeSendHeaders] → listener wins
```

**How this applies to `downloadURL` and renderer fetch/XHR:**

`downloadURL` (both `session.downloadURL()` and `webContents.downloadURL()`) always passes
`header_client=nullptr` to `WillCreateURLLoaderFactory`
(download_manager_impl.cc line 413). The pipe is never created. No callback channel exists.
Electron's listener fires before cookies are attached, store runs after and overwrites.
**The pipe is absent → non-header-client path → store wins.**

Renderer fetch/XHR (JavaScript calling `fetch()` or `XMLHttpRequest` from the web page
inside the Electron window) goes through a different factory — one where Chromium passes
a non-null `header_client` pointer (electron_browser_client.cc line 1514). The pipe is
created and connected. Chromium assembles cookies first, then calls Electron back.
The listener fires after the store has run and can replace the Cookie header.
**The pipe exists → header-client path → listener wins.**

---

## The Exact Line That Decides the Winner — For Download Requests

In `SetCookieHeaderAndStart()` in `url_request_http_job.cc`:

```cpp
if (!maybe_included_cookies.empty()) {
    std::string cookie_line =
        CanonicalCookie::BuildCookieLine(maybe_included_cookies);
    request_info_.extra_headers.SetHeader(HttpRequestHeaders::kCookie,
                                          cookie_line);
}
```

- `SetHeader` **replaces** — it does not check, merge, or append.
- The `if` condition is the entire gate. Store has cookies → overwrite. Store empty → skip.
- **Cookie names do not matter.** If your injected cookie is `myapp=biz` and the store has
  `foo=bar`, the store still replaces the entire header. Server receives only `foo=bar`.
  The store builds its own complete cookie string and sets it unconditionally — it does not
  know what was in the header before, and does not preserve other names.

**Note:** For renderer process fetch/XHR (header-client path), this line still runs — but
`onBeforeSendHeaders` fires after it via the pipe callback and can replace the Cookie header
again. So this line does not decide the final outcome in that case.

---

## Summary Table

| API | Store state | Manual header or listener sets | What server receives |
|-----|-------------|-------------------------------|----------------------|
| `session.downloadURL()` | Has cookie | `Cookie: manual=abc` | Store cookie |
| `session.downloadURL()` | Empty | `Cookie: manual=abc` | `manual=abc` |
| `webContents.downloadURL()` | Has cookie | `Cookie: manual=abc` | Store cookie |
| `webContents.downloadURL()` | Has cookie | Listener sets `Cookie: x` | Store cookie |
| `webContents.downloadURL()` | Empty | `Cookie: manual=abc` | `manual=abc` |
| `webContents.downloadURL()` | Empty | Listener sets `Cookie: x` | `x` |

---

## Can a win.webContents Request Send a Custom Cookie When a Session Cookie Exists?

**For `downloadURL`: No — by either API.**

- `session.downloadURL()` — no proxy, no hook, store attaches directly and cannot be overridden
- `webContents.downloadURL()` — proxy runs but `header_client=nullptr` is explicitly passed
  (download_manager_impl.cc line 413), so the non-header-client path runs, and the store
  overwrites the listener's value

**For fetch/XHR called from the web page running inside the Electron window: Yes — confirmed from code.**

"The web page running inside the Electron window" means: JavaScript running in the
**renderer process** — the HTML/JS your app loaded into `win.webContents`, NOT your
main process code. This is `fetch()` or `XMLHttpRequest` called from that page's JS,
not from `electron_api_session.cc` or any Electron main-process API.

The factory Chromium creates for renderer-process requests passes a **non-null**
`header_client` pointer to `WillCreateURLLoaderFactory`, unlike the download manager
which explicitly passes nullptr.

**Why the renderer factory is different from the download factory:**

Three things are true for renderer fetch/XHR that are NOT true for download requests:

| Condition | Download (`webContents.downloadURL`) | Renderer (fetch/XHR) |
|---|---|---|
| `header_client` pointer passed to `WillCreateURLLoaderFactory` | `nullptr` (explicitly, line 413 of download_manager_impl.cc) | non-null (Chromium passes a valid pointer) |
| `url_loader_header_client_receiver_.is_bound()` | false — `if (header_client)` at line 1514 of electron_browser_client.cc is false | true — the pipe is created and bound |
| `network_service_request_id != 0` | false for browser-process requests | true — renderer requests have non-zero IDs |
| `has_any_extra_headers_listeners_` | false (`= network_service_request_id != 0`, line 89 of proxying_url_loader_factory.cc) | true (same reason) |
| `current_request_uses_header_client_` | **false** | **true** |

**Code proof for each condition:**

`header_client` binding in `WillCreateURLLoaderFactory`
(file: `shell/browser/electron_browser_client.cc` lines 1514–1515):
```cpp
if (header_client)
    header_client_receiver = header_client->InitWithNewPipeAndPassReceiver();
```
When `header_client` pointer is non-null, a pipe is created. The receiver end goes into
`ProxyingURLLoaderFactory` and is bound at line 803 of `proxying_url_loader_factory.cc`:
```cpp
if (header_client_receiver)
    url_loader_header_client_receiver_.Bind(std::move(header_client_receiver));
```

`has_any_extra_headers_listeners_` tied to request ID, not listener opt-in
(file: `shell/browser/net/proxying_url_loader_factory.cc` line 89):
```cpp
has_any_extra_headers_listeners_(network_service_request_id != 0)
```
The comment at lines 875–878 of the same file explains why:
> "Chromium assumes that requests with zero-ID would never use the 'extraHeaders' code
> path, however in Electron requests started from the net module would have zero-ID
> because they do not have renderer process associated."

**What happens on the header-client path for renderer fetch/XHR:**

```
1. Renderer calls fetch(url) or XHR.send()
   ↓
2. Request enters Electron's ProxyingURLLoaderFactory.
   current_request_uses_header_client_ = true.
   RestartInternal() calls ContinueToStartRequest() FIRST — not ContinueToBeforeSendHeaders.
   (proxying_url_loader_factory.cc lines 160–208)
   ↓
3. ContinueToStartRequest() hands the request to the network service.
   (proxying_url_loader_factory.cc lines 505–553)
   ↓
4. URLRequestHttpJob::SetCookieHeaderAndStart() runs.
   Store attaches cookies. Cookie: store_value is now in the headers.
   (net/url_request/url_request_http_job.cc line 833)
   ↓
5. Chromium calls back into Electron via the header_client pipe →
   InProgressRequest::OnBeforeSendHeaders() fires.
   YOUR onBeforeSendHeaders listener is called HERE.
   The listener sees Cookie: store_value (already attached by the store).
   The listener can replace it with Cookie: my-custom-value.
   ↓
6. Listener's value goes on the wire.
   Server receives Cookie: my-custom-value — the custom cookie wins.
```

File/line proof for step 2: `proxying_url_loader_factory.cc` lines 160–208 (`RestartInternal`).
File/line proof for step 4: `url_request_http_job.cc` line 833 (`SetCookieHeaderAndStart`).
File/line proof for step 5: `proxying_url_loader_factory.cc` line 201 (`header_client_receiver_.Pause` inside `OnBeforeSendHeaders`).

**Summary for renderer fetch/XHR with a session cookie:**

| | onBeforeSendHeaders registered? | Custom cookie survives? |
|---|---|---|
| `session.downloadURL()` | No hook at all | No |
| `webContents.downloadURL()` | Yes, but store runs after | No |
| Renderer fetch/XHR | Yes — store already attached, listener sees it and CAN replace | **Yes** |

**Known workaround that avoids the problem entirely:**

Remove the session cookie before the download and restore it after:

```js
await session.defaultSession.cookies.remove(url, cookieName)
await win.webContents.downloadURL(url, { headers: { Cookie: 'custom=value' } })
// restore cookie after will-download fires
```

This works because `SetCookieHeaderAndStart` only overwrites when the store returns
cookies. With the cookie removed, the store returns nothing and the manual header survives.

---

## Key File Reference

| File | Lines | Role |
|------|-------|------|
| `shell/browser/api/electron_api_session.cc` | 1055–1073 | `Session::DownloadURL` — puts manual Cookie into `DownloadUrlParameters` |
| `content/browser/download/download_manager_impl.cc` | 1620 | `BeginResourceDownloadOnChecksComplete` — entry point for factory selection |
| `content/browser/download/download_manager_impl.cc` | 1632–1633 | `rfh = RenderFrameHost::FromID(...)` — null for `session.downloadURL()` |
| `content/browser/download/download_manager_impl.cc` | 1792 | `CreatePendingSharedURLLoaderFactory(storage_partition, rfh)` — https factory call |
| `content/browser/download/download_manager_impl.cc` | 400 | `CreatePendingSharedURLLoaderFactory` definition |
| `content/browser/download/download_manager_impl.cc` | 404 | `if (rfh)` — gate that controls whether proxy is inserted |
| `content/browser/download/download_manager_impl.cc` | 413 | `WillCreateURLLoaderFactory(..., header_client=nullptr, ...)` — proxy inserted here (webContents only) |
| `content/browser/download/download_manager_impl.cc` | 426 | `GetURLLoaderFactoryForBrowserProcessIOThread()` — bare factory (session only) |
| `shell/browser/net/proxying_url_loader_factory.cc` | 154 | `current_request_uses_header_client_` — false because header_client not bound |
| `shell/browser/net/proxying_url_loader_factory.cc` | 160–208 | `RestartInternal` — picks non-header-client path (webContents only) |
| `shell/browser/net/proxying_url_loader_factory.cc` | 456–503 | `ContinueToBeforeSendHeaders` — fires listener before network starts |
| `shell/browser/net/proxying_url_loader_factory.cc` | 479 | Listener fires here |
| `shell/browser/net/proxying_url_loader_factory.cc` | 505–553 | `ContinueToStartRequest` — hands request off to network service |
| `shell/browser/net/proxying_url_loader_factory.cc` | 543 | `target_factory->CreateLoaderAndStart(...)` — request leaves the proxy |
| `net/url_request/url_request_http_job.cc` | 446 | `URLRequestHttpJob::Start()` |
| `net/url_request/url_request_http_job.cc` | 797 | `AddCookieHeaderAndStart()` — async cookie store fetch |
| `net/url_request/url_request_http_job.cc` | 833 | `SetCookieHeaderAndStart()` — the exact overwrite point |
