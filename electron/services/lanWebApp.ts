function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderJoinHtml(params: {
  title: string;
  deviceName: string;
  errorMessage?: string;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeDevice = escapeHtml(params.deviceName);
  const errorHtml = params.errorMessage
    ? `<div class="err">${escapeHtml(params.errorMessage)}</div>`
    : '<div class="err" id="errBox" hidden></div>';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1" />
<title>Gallery Share — Enter Code</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    background: #09090b; color: #f4f4f5; min-height: 100vh;
    display: flex; align-items: center; justify-content: center; padding: 20px;
  }
  .card {
    width: 100%; max-width: 390px; background: #18181b;
    border: 1px solid #27272a; border-radius: 18px; padding: 24px;
    box-shadow: 0 20px 50px rgba(0,0,0,0.55);
  }
  .badge {
    display: inline-block; font-size: 11px; color: #38bdf8;
    background: rgba(14,165,233,0.14); border: 1px solid rgba(14,165,233,0.3);
    padding: 3px 10px; border-radius: 999px; margin-bottom: 10px;
  }
  h1 { margin: 0 0 6px; font-size: 19px; }
  p { margin: 0 0 18px; font-size: 13px; color: #a1a1aa; line-height: 1.45; }
  input {
    width: 100%; padding: 14px 16px; font-size: 24px; letter-spacing: 0.35em;
    text-align: center; font-weight: 700; border-radius: 12px;
    border: 1px solid #3f3f46; background: #09090b; color: #f4f4f5;
    outline: none;
  }
  input:focus { border-color: #0ea5e9; }
  button {
    width: 100%; margin-top: 12px; padding: 12px 16px; border: 0; border-radius: 12px;
    background: #0284c7; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer;
  }
  button:disabled { opacity: 0.6; cursor: wait; }
  .err {
    margin-bottom: 12px; padding: 10px 12px; border-radius: 10px; font-size: 12px;
    background: rgba(244,63,94,0.14); border: 1px solid rgba(244,63,94,0.35); color: #fda4af;
  }
</style>
</head>
<body>
  <div class="card">
    <span class="badge">Local Wi-Fi Share</span>
    <h1>${safeTitle}</h1>
    <p>Shared from <strong>${safeDevice}</strong>. Enter the 6-digit code shown on screen to view &amp; exchange media.</p>
    ${errorHtml}
    <form id="joinForm">
      <input id="codeInput" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="482 917" autofocus required />
      <button id="submitBtn" type="submit">Connect</button>
    </form>
  </div>
  <script>
    const form = document.getElementById('joinForm');
    const input = document.getElementById('codeInput');
    const btn = document.getElementById('submitBtn');
    const errBox = document.getElementById('errBox') || document.querySelector('.err');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = input.value.replace(/\\s+/g, '');
      if (!/^\\d{6}$/.test(code)) {
        errBox.hidden = false;
        errBox.textContent = 'Please enter a valid 6-digit code.';
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Connecting...';
      try {
        const res = await fetch('/api/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          errBox.hidden = false;
          errBox.textContent = data.error || 'Incorrect code.';
          btn.disabled = false;
          btn.textContent = 'Connect';
          return;
        }
        window.location.href = '/gallery';
      } catch {
        errBox.hidden = false;
        errBox.textContent = 'Network error reaching host device.';
        btn.disabled = false;
        btn.textContent = 'Connect';
      }
    });
  </script>
</body>
</html>`;
}

export function renderWebGalleryHtml(params: {
  title: string;
  deviceName: string;
  itemCount: number;
  allowUpload: boolean;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeDevice = escapeHtml(params.deviceName);
  const uploadSection = params.allowUpload
    ? `<label class="btn btn-primary" for="uploadInput">
         <span>Upload to PC</span>
         <input id="uploadInput" type="file" accept="image/*,video/*" multiple hidden />
       </label>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${safeTitle} — Gallery LAN Share</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: #09090b; color: #f4f4f5; }
  header {
    position: sticky; top: 0; z-index: 20; background: rgba(9,9,11,0.92); backdrop-filter: blur(10px);
    border-bottom: 1px solid #27272a; padding: 12px 16px; display: flex; flex-wrap: wrap;
    align-items: center; justify-content: space-between; gap: 10px;
  }
  .meta h1 { margin: 0; font-size: 16px; }
  .meta p { margin: 2px 0 0; font-size: 12px; color: #a1a1aa; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .btn {
    display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; border-radius: 10px;
    border: 1px solid #3f3f46; background: #18181b; color: #e4e4e7; font-size: 12px; font-weight: 600;
    cursor: pointer; text-decoration: none;
  }
  .btn-primary { background: #0284c7; border-color: #0284c7; color: #fff; }
  .upload-status {
    margin: 12px 16px 0; padding: 10px 14px; border-radius: 10px; font-size: 12px;
    background: rgba(14,165,233,0.12); border: 1px solid rgba(14,165,233,0.35); color: #bae6fd;
  }
  .grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 10px; padding: 16px;
  }
  .tile {
    position: relative; aspect-ratio: 1; border-radius: 12px; overflow: hidden;
    background: #18181b; border: 1px solid #27272a; cursor: pointer;
  }
  .tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .tile-foot {
    position: absolute; inset: auto 0 0 0; padding: 6px 8px;
    background: linear-gradient(transparent, rgba(0,0,0,0.85));
    font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .vid-badge {
    position: absolute; top: 6px; right: 6px; padding: 2px 6px; border-radius: 6px;
    background: rgba(0,0,0,0.75); font-size: 10px; font-weight: 600; color: #38bdf8;
  }
  .more-wrap { padding: 8px 16px 32px; display: flex; justify-content: center; }
  .lightbox {
    position: fixed; inset: 0; z-index: 50; background: rgba(0,0,0,0.94);
    display: flex; flex-direction: column;
  }
  .lightbox[hidden] { display: none; }
  .lb-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 12px 16px; border-bottom: 1px solid #27272a;
  }
  .lb-stage {
    flex: 1; display: flex; align-items: center; justify-content: center;
    padding: 16px; min-height: 0; position: relative;
  }
  .lb-stage img, .lb-stage video { max-width: 100%; max-height: 100%; border-radius: 8px; }
  .nav-btn {
    position: absolute; top: 50%; transform: translateY(-50%);
    background: rgba(24,24,27,0.8); border: 1px solid #3f3f46; color: #fff;
    width: 40px; height: 40px; border-radius: 999px; font-size: 18px; cursor: pointer;
  }
  .nav-prev { left: 12px; }
  .nav-next { right: 12px; }
</style>
</head>
<body>
  <header>
    <div class="meta">
      <h1>${safeTitle}</h1>
      <p>From ${safeDevice} • <span id="countLabel">${params.itemCount}</span> shared item(s)</p>
    </div>
    <div class="actions">
      ${uploadSection}
      ${params.itemCount > 0 ? '<a class="btn" href="/api/download-zip">Download All (.zip)</a>' : ''}
    </div>
  </header>

  <div id="uploadStatus" class="upload-status" hidden></div>
  <main class="grid" id="grid"></main>
  <div class="more-wrap"><button id="loadMoreBtn" class="btn" hidden>Load more</button></div>

  <div class="lightbox" id="lightbox" hidden>
    <div class="lb-bar">
      <span id="lbName" style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>
      <div class="actions">
        <a id="lbDownload" class="btn btn-primary" href="#" download>Save File</a>
        <button id="lbClose" class="btn" type="button">Close</button>
      </div>
    </div>
    <div class="lb-stage">
      <button id="lbPrev" class="nav-btn nav-prev" type="button">&#8249;</button>
      <div id="lbMedia" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;"></div>
      <button id="lbNext" class="nav-btn nav-next" type="button">&#8250;</button>
    </div>
  </div>

  <script>
    let items = [];
    let total = 0;
    let currentIdx = -1;
    const grid = document.getElementById('grid');
    const loadMoreBtn = document.getElementById('loadMoreBtn');
    const lightbox = document.getElementById('lightbox');
    const lbMedia = document.getElementById('lbMedia');
    const lbName = document.getElementById('lbName');
    const lbDownload = document.getElementById('lbDownload');

    async function loadPage(offset) {
      const res = await fetch('/api/items?offset=' + offset + '&limit=80');
      if (res.status === 401) { window.location.href = '/'; return; }
      const data = await res.json();
      total = data.totalCount || 0;
      document.getElementById('countLabel').textContent = String(total);
      const start = items.length;
      items = items.concat(data.items || []);
      for (let i = start; i < items.length; i++) {
        const it = items[i];
        const card = document.createElement('div');
        card.className = 'tile';
        card.innerHTML =
          '<img loading="lazy" src="/api/thumb/' + it.id + '" alt="" />' +
          (it.mediaType === 'video' ? '<span class="vid-badge">VIDEO</span>' : '') +
          '<div class="tile-foot">' + it.fileName.replace(/</g, '&lt;') + '</div>';
        card.addEventListener('click', () => openLightbox(i));
        grid.appendChild(card);
      }
      loadMoreBtn.hidden = items.length >= total;
    }

    function openLightbox(idx) {
      if (idx < 0 || idx >= items.length) return;
      currentIdx = idx;
      const it = items[idx];
      lbName.textContent = it.fileName;
      lbDownload.href = '/api/media/' + it.id + '?download=1';
      lbDownload.setAttribute('download', it.fileName);
      if (it.mediaType === 'video') {
        lbMedia.innerHTML = '<video controls autoplay playsinline src="/api/media/' + it.id + '"></video>';
      } else {
        lbMedia.innerHTML = '<img src="/api/media/' + it.id + '" alt="" />';
      }
      lightbox.hidden = false;
    }

    document.getElementById('lbClose').addEventListener('click', () => {
      lbMedia.innerHTML = '';
      lightbox.hidden = true;
    });
    document.getElementById('lbPrev').addEventListener('click', () => openLightbox(currentIdx - 1));
    document.getElementById('lbNext').addEventListener('click', () => openLightbox(currentIdx + 1));
    loadMoreBtn.addEventListener('click', () => loadPage(items.length));

    const uploadInput = document.getElementById('uploadInput');
    const uploadStatus = document.getElementById('uploadStatus');
    if (uploadInput) {
      uploadInput.addEventListener('change', async () => {
        const files = Array.from(uploadInput.files || []);
        if (files.length === 0) return;
        uploadStatus.hidden = false;
        let ok = 0;
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          uploadStatus.textContent = 'Sending ' + (i + 1) + ' / ' + files.length + ': ' + f.name + '...';
          try {
            const res = await fetch('/api/upload?filename=' + encodeURIComponent(f.name), {
              method: 'POST',
              body: f
            });
            if (res.ok) ok++;
          } catch {}
        }
        uploadStatus.textContent = 'Sent ' + ok + ' of ' + files.length + ' file(s) to ${safeDevice}!';
        uploadInput.value = '';
      });
    }

    loadPage(0);
  </script>
</body>
</html>`;
}
