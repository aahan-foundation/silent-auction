/* Admin panel: items, settings, bids, bidders/checkout, exports. */
(function () {
  const A = window.Auction, S = A.state, $ = A.$, $$ = A.$$, esc = A.esc, money = A.money;
  const app = $('#app');
  $('#logo').innerHTML = A.logoHtml();
  if (!A.configured) { app.innerHTML = A.notConfiguredHtml; return; }

  let tab = 'items', bidders = [], started = false, bidFilter = '', bidderSearch = '';

  // ---------- auth ----------
  async function boot() {
    const { data: { session } } = await A.sb.auth.getSession();
    if (!session) return showLogin();
    const { data: ok } = await A.sb.rpc('is_admin');
    if (!ok) {
      await A.sb.auth.signOut();
      return showLogin('This account is not set up as the auction admin.');
    }
    $('#logout').classList.remove('hidden');
    $('#logout').onclick = async () => { await A.sb.auth.signOut(); location.reload(); };
    startAdmin();
  }

  function showLogin(msg) {
    app.innerHTML = `<div class="login card pad">
      <h2 style="margin-top:0">Admin sign in</h2>
      <form id="lf">
        <label class="field"><span>Email</span><input class="input" name="email" type="email" autocomplete="username" required></label>
        <label class="field"><span>Password</span><input class="input" name="password" type="password" autocomplete="current-password" required></label>
        <div class="alert alert-red ${msg ? '' : 'hidden'}" id="lerr" style="background:var(--red-soft);color:var(--red);padding:10px;border-radius:10px;margin-bottom:12px">${esc(msg || '')}</div>
        <button class="btn btn-primary btn-block">Sign in</button>
      </form></div>`;
    $('#lf').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target, err = $('#lerr');
      f.querySelector('button').disabled = true;
      const { error } = await A.sb.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value });
      f.querySelector('button').disabled = false;
      if (error) { err.textContent = error.message; err.classList.remove('hidden'); return; }
      boot();
    };
  }

  // ---------- shell ----------
  async function loadBidders() {
    const { data, error } = await A.sb.from('bidders').select('*').order('bidder_no');
    if (!error) bidders = data;
  }

  async function startAdmin() {
    app.innerHTML = `<nav class="atabs"><div>
        <button data-t="items">Items</button><button data-t="settings">Settings &amp; links</button>
        <button data-t="bids">Bids</button><button data-t="checkout">Bidders &amp; checkout</button>
      </div></nav><main><div class="stats" id="stats"></div><div id="tabBody"></div></main>`;
    $$('nav.atabs button').forEach((b) => (b.onclick = () => { tab = b.dataset.t; renderTab(); }));
    await loadBidders();
    if (!started) {
      started = true;
      let lastPhase = null;
      A.onChange(async (info) => {
        if (info.tick) {
          renderPhase();
          if (tab === 'settings') updateBiddingStatus();
          const p = A.phase(); if (p !== lastPhase) { lastPhase = p; renderStats(); if (!isEditing()) renderTab(); }
          return;
        }
        if (!info.changed) return;
        lastPhase = A.phase();
        if (info.newBids && info.newBids.length) await loadBidders();
        renderStats();
        if (!isEditing()) renderTab();
      });
      await A.start({ intervalMs: 4000, realtime: true });
    }
    renderStats(); renderTab();
  }

  const isEditing = () => !!document.querySelector('.overlay') || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && tab === 'settings');

  function renderPhase() {
    const pill = $('#phasePill'); pill.classList.remove('hidden');
    pill.textContent = A.phaseText();
    pill.classList.toggle('open', A.phase() === 'open');
  }

  function results() {
    // one row per item that has a leader
    return S.items.filter((i) => i.active).map((i) => ({ item: i, L: A.live(i) })).filter((r) => r.L.count);
  }

  function renderStats() {
    renderPhase();
    const res = results();
    const raised = res.reduce((s, r) => s + r.L.current, 0);
    $('#stats').innerHTML = [
      ['Items', S.items.filter((i) => i.active).length],
      ['Bidders', bidders.length],
      ['Bids', S.bids.size],
      [A.phase() === 'closed' ? 'Total raised' : 'Total so far', money(raised)],
    ].map(([k, v]) => `<div class="stat"><small>${k}</small><b class="num">${v}</b></div>`).join('');
  }

  function renderTab() {
    $$('nav.atabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    ({ items: renderItems, settings: renderSettings, bids: renderBids, checkout: renderCheckout })[tab]();
  }

  // ---------- sheets ----------
  function sheet(html, onMount, wide) {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(ov);
    const close = () => { ov.remove(); renderTab(); };
    onMount && onMount(ov, close);
    return close;
  }
  function confirmBox(title, text, okLabel, danger, typed) {
    return new Promise((resolve) => {
      sheet(`<h2>${esc(title)}</h2><p>${text}</p>
        ${typed ? `<label class="field"><span>Type <b>${esc(typed)}</b> to confirm</span><input class="input" id="typed" autocomplete="off"></label>` : ''}
        <div class="grid2"><button class="btn btn-ghost" id="no">Cancel</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="yes" ${typed ? 'disabled' : ''}>${esc(okLabel)}</button></div>`,
        (ov, close) => {
          const t = $('#typed', ov);
          if (t) t.oninput = () => ($('#yes', ov).disabled = t.value.trim().toUpperCase() !== typed);
          $('#no', ov).onclick = () => { close(); resolve(false); };
          $('#yes', ov).onclick = () => { close(); resolve(true); };
        });
    });
  }

  // ---------- items ----------
  function renderItems() {
    const items = S.items;
    $('#tabBody').innerHTML = `
      <div class="toolbar"><button class="btn btn-primary" id="add">+ Add item</button><span class="sp"></span>
        <span class="muted small">${items.length} item${items.length === 1 ? '' : 's'} · hidden items don't show to bidders</span></div>
      <div class="tw"><table><thead><tr><th></th><th>#</th><th>Title</th><th class="r">Start</th><th class="r">Step</th><th class="r">Buy now</th><th class="r">Current</th><th class="r">Bids</th><th>Status</th><th></th></tr></thead>
      <tbody>${items.map((i) => {
        const L = A.live(i), st = A.itemStatus(i, null);
        return `<tr class="${i.active ? '' : 'inactive'}">
          <td>${i.images && i.images[0] ? `<img class="tthumb" src="${esc(i.images[0])}" alt="">` : '<div class="tthumb"></div>'}</td>
          <td>${esc(i.item_no)}</td><td><b>${esc(i.title)}</b>${i.donor ? `<div class="muted small">${esc(i.donor)}</div>` : ''}</td>
          <td class="r num">${money(i.starting_bid)}</td><td class="r num">${money(i.min_increment)}</td><td class="r num">${i.buy_now ? money(i.buy_now) : '—'}</td>
          <td class="r num"><b>${L.current != null ? money(L.current) : '—'}</b>${L.leader ? `<div class="muted small">#${esc(L.leader)}</div>` : ''}</td>
          <td class="r num">${L.count}</td>
          <td>${i.active ? `<span class="chip chip-${st.key}">${esc(st.label)}</span>` : '<span class="chip chip-closed">Hidden</span>'}</td>
          <td style="white-space:nowrap"><button class="btn btn-ghost btn-sm" data-edit="${i.id}">Edit</button> <button class="btn btn-ghost btn-sm" data-copyitem="${i.id}">Copy</button> <button class="btn btn-ghost btn-sm" data-del="${i.id}" style="color:var(--red)">Delete</button></td></tr>`;
      }).join('') || `<tr><td colspan="10" class="muted" style="text-align:center;padding:30px">No items yet. Click “Add item”.</td></tr>`}</tbody></table></div>`;
    $('#add').onclick = () => editItem(null);
    $$('[data-edit]').forEach((b) => (b.onclick = () => editItem(S.itemsById.get(Number(b.dataset.edit)))));
    $$('[data-del]').forEach((b) => (b.onclick = () => deleteItem(S.itemsById.get(Number(b.dataset.del)))));
    $$('[data-copyitem]').forEach((b) => (b.onclick = () => editItem(null, { copyFrom: S.itemsById.get(Number(b.dataset.copyitem)) })));
  }

  async function deleteItem(item) {
    const L = A.live(item);
    const ok = await confirmBox('Delete item?', `Delete <b>#${esc(item.item_no)} ${esc(item.title)}</b>?${L.count ? ` Its <b>${L.count} bid${L.count > 1 ? 's' : ''}</b> will be deleted too.` : ''} This can't be undone. To just hide it from bidders, use Edit and untick “Show to bidders”.`, 'Delete item', true);
    if (!ok) return;
    const { error } = await A.sb.from('items').delete().eq('id', item.id);
    if (error) return A.toast(A.errMsg(error), 'err');
    removeImages(item.images || []);
    A.toast('Item deleted.', 'ok'); A.refresh(true);
  }

  function pathFromUrl(u) { const m = String(u).match(/\/item-images\/(.+)$/); return m ? decodeURIComponent(m[1]) : null; }
  function removeImages(urls) {
    const paths = urls.map(pathFromUrl).filter(Boolean);
    if (paths.length) A.sb.storage.from('item-images').remove(paths);
  }

  // Copies a photo into a new, separate file, so deleting one item never removes another item's photos.
  async function copyPhoto(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error("Couldn't copy one of the photos.");
    const blob = await r.blob();
    const path = `items/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await A.sb.storage.from('item-images').upload(path, blob, { contentType: blob.type || 'image/jpeg', cacheControl: '31536000' });
    if (error) throw error;
    return A.sb.storage.from('item-images').getPublicUrl(path).data.publicUrl;
  }

  async function resizeImage(file) {
    const max = 1400;
    let bmp;
    try { bmp = await createImageBitmap(file); }
    catch (e) {
      bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('That image format isn\'t supported. Please use JPG or PNG.')); im.src = URL.createObjectURL(file); });
    }
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.82));
  }

  function editItem(item, opts) {
    const isNew = !item;
    const copyFrom = (opts && opts.copyFrom) || null;
    const nextNo = S.items.reduce((m, i) => Math.max(m, i.item_no), 0) + 1;
    const it = item || { item_no: nextNo, title: '', description: '', donor: '', starting_bid: '', min_increment: 5, buy_now: '', images: [], active: true };
    let images = (it.images || []).slice();
    const removed = [];
    sheet(`<h2>${isNew ? (copyFrom ? 'Copy item' : 'Add item') : 'Edit item #' + esc(it.item_no)}</h2>
      <form id="itf" novalidate style="margin-top:14px">
        ${isNew && S.items.length ? `<label class="field"><span>Start from an existing item (optional)</span>
          <select class="input" id="srcSel"><option value="">— Blank item —</option>${S.items.map((x) => `<option value="${x.id}" ${copyFrom && copyFrom.id === x.id ? 'selected' : ''}>#${esc(x.item_no)} ${esc(x.title)}</option>`).join('')}</select>
          <div class="tiny muted" style="margin-top:4px">Copies the title, description, donor, prices and photos (as separate copies). Bids are never copied.</div></label>` : ''}
        <div class="grid3">
          <label class="field"><span>Item #</span><input class="input" name="item_no" type="number" min="1" value="${esc(it.item_no)}" required></label>
          <label class="field" style="grid-column:span 2"><span>Title</span><input class="input" name="title" maxlength="200" value="${esc(it.title)}" required></label>
        </div>
        <label class="field"><span>Description</span><textarea class="input" name="description">${esc(it.description)}</textarea></label>
        <label class="field"><span>Donated by (optional)</span><input class="input" name="donor" value="${esc(it.donor)}"></label>
        <div class="grid3">
          <label class="field"><span>Starting bid ($)</span><input class="input" name="starting_bid" type="number" min="1" step="1" value="${esc(it.starting_bid)}" required></label>
          <label class="field"><span>Min. increment ($)</span><input class="input" name="min_increment" type="number" min="1" step="1" value="${esc(it.min_increment)}" required></label>
          <label class="field"><span>Buy now ($, optional)</span><input class="input" name="buy_now" type="number" min="1" step="1" value="${esc(it.buy_now == null ? '' : it.buy_now)}"></label>
        </div>
        <div class="field"><span>Photos (up to 3)</span>
          <div class="imgs" id="imgs"></div>
          <input type="file" id="file" accept="image/*" multiple>
          <div class="tiny muted" style="margin-top:4px">Photos are resized automatically. The first photo is the main one.</div>
        </div>
        <label class="switch" style="margin:6px 0 16px"><input type="checkbox" name="active" ${it.active ? 'checked' : ''}> Show to bidders</label>
        <div class="alert hidden" id="ierr" style="background:var(--red-soft);color:var(--red);padding:10px;border-radius:10px;margin-bottom:12px"></div>
        <div class="grid2"><button type="button" class="btn btn-ghost" id="cancel">Cancel</button><button class="btn btn-primary" id="save">${isNew ? 'Add item' : 'Save changes'}</button></div>
      </form>`, (ov, close) => {
      const drawImgs = () => {
        $('#imgs', ov).innerHTML = images.map((u, k) => `<div class="im"><img src="${esc(u)}" alt=""><button type="button" data-k="${k}" aria-label="Remove photo">×</button></div>`).join('');
        $$('#imgs button', ov).forEach((b) => (b.onclick = () => { removed.push(images[Number(b.dataset.k)]); images.splice(Number(b.dataset.k), 1); drawImgs(); }));
        $('#file', ov).disabled = images.length >= 3;
      };
      drawImgs();
      const uploaded = [];
      $('#file', ov).onchange = async (e) => {
        const files = Array.from(e.target.files).slice(0, 3 - images.length);
        e.target.value = '';
        for (const f of files) {
          A.toast('Uploading photo…');
          try {
            const blob = await resizeImage(f);
            const path = `items/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
            const { error } = await A.sb.storage.from('item-images').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
            if (error) throw error;
            const url = A.sb.storage.from('item-images').getPublicUrl(path).data.publicUrl;
            images.push(url); uploaded.push(url); drawImgs();
            A.toast('Photo added.', 'ok');
          } catch (err) { A.toast(A.errMsg(err), 'err'); }
        }
      };
      // ----- start from an existing item -----
      let copyRun = 0;
      const fillFrom = async (src) => {
        const run = ++copyRun, f = $('#itf', ov), save = $('#save', ov);
        // drop photos copied for an earlier choice
        const old = images.filter((u) => uploaded.includes(u));
        images = images.filter((u) => !uploaded.includes(u)); removeImages(old);
        uploaded.splice(0, uploaded.length, ...uploaded.filter((u) => !old.includes(u)));
        f.title.value = src ? `${src.title} (copy)` : '';
        f.description.value = src ? src.description || '' : '';
        f.donor.value = src ? src.donor || '' : '';
        f.starting_bid.value = src ? src.starting_bid : '';
        f.min_increment.value = src ? src.min_increment : 5;
        f.buy_now.value = src && src.buy_now != null ? src.buy_now : '';
        f.item_no.value = nextNo; f.active.checked = true;
        drawImgs();
        const srcImgs = src ? (src.images || []).filter(Boolean).slice(0, 3) : [];
        if (!srcImgs.length) return;
        save.disabled = true;
        for (let k = 0; k < srcImgs.length; k++) {
          save.textContent = `Copying photos… ${k + 1} of ${srcImgs.length}`;
          try {
            const url = await copyPhoto(srcImgs[k]);
            if (run !== copyRun || !document.body.contains(ov)) { removeImages([url]); return; }
            images.push(url); uploaded.push(url); drawImgs();
          } catch (err) { A.toast(A.errMsg(err), 'err'); }
        }
        if (run === copyRun) { save.disabled = false; save.textContent = 'Add item'; }
      };
      const srcSel = $('#srcSel', ov);
      if (srcSel) srcSel.onchange = () => fillFrom(srcSel.value ? S.itemsById.get(Number(srcSel.value)) : null);
      if (copyFrom) fillFrom(copyFrom);

      $('#cancel', ov).onclick = () => { copyRun++; removeImages(uploaded); close(); };
      $('#itf', ov).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target, err = $('#ierr', ov);
        const row = {
          item_no: parseInt(f.item_no.value, 10), title: f.title.value.trim(), description: f.description.value.trim(),
          donor: f.donor.value.trim(), starting_bid: parseInt(f.starting_bid.value, 10), min_increment: parseInt(f.min_increment.value, 10),
          buy_now: f.buy_now.value ? parseInt(f.buy_now.value, 10) : null, images, active: f.active.checked,
        };
        const problems = [];
        if (!row.item_no || row.item_no < 1) problems.push('Item # is required.');
        if (!row.title) problems.push('Title is required.');
        if (!row.starting_bid || row.starting_bid < 1) problems.push('Starting bid must be at least $1.');
        if (!row.min_increment || row.min_increment < 1) problems.push('Minimum increment must be at least $1.');
        if (row.buy_now != null && row.buy_now <= row.starting_bid) problems.push('Buy now price should be higher than the starting bid.');
        if (problems.length) { err.innerHTML = problems.map(esc).join('<br>'); err.classList.remove('hidden'); return; }
        $('#save', ov).disabled = true;
        const q = isNew ? A.sb.from('items').insert(row) : A.sb.from('items').update(row).eq('id', it.id);
        const { error } = await q;
        $('#save', ov).disabled = false;
        if (error) { err.textContent = A.errMsg(error); err.classList.remove('hidden'); return; }
        removeImages(removed);
        close(); A.toast(isNew ? 'Item added.' : 'Item saved.', 'ok'); A.refresh(true);
      };
    }, true);
  }

  // ---------- settings ----------
  const toLocalInput = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

  // Text for the Bidding panel, e.g. "Open · closes Fri 9:30 PM (in 45:12)"
  function biddingStatus() {
    const st = S.settings, p = A.phase(), now = A.now();
    const opens = Date.parse(st.open_at), closes = Date.parse(st.close_at);
    if (p === 'before') return { key: 'before', label: 'Not open yet', text: `Opens ${A.fmtTime(st.open_at, true)} (in ${A.countdown(opens - now)}) · closes ${A.fmtTime(st.close_at, true)}` };
    if (p === 'open') return { key: 'open', label: 'Open', text: `Closes ${A.fmtTime(st.close_at, true)} (in ${A.countdown(closes - now)})` };
    return { key: 'closed', label: 'Closed', text: `Closed ${A.fmtTime(st.close_at, true)}` };
  }
  function updateBiddingStatus() {
    const el = $('#bidStatusText'); if (!el || !S.settings) return;
    el.textContent = biddingStatus().text;
  }

  // Ask for a new closing time: quick choices or a custom time. Resolves to a Date, or null if cancelled.
  function chooseCloseTime(title, intro) {
    return new Promise((resolve) => {
      const inMin = (m) => new Date(A.now() + m * 60000);
      sheet(`<h2>${esc(title)}</h2><p class="muted small">${intro}</p>
        <div class="grid2" style="margin:12px 0">
          <button class="btn btn-ghost" data-m="15">15 minutes from now</button><button class="btn btn-ghost" data-m="30">30 minutes from now</button>
          <button class="btn btn-ghost" data-m="60">1 hour from now</button><button class="btn btn-ghost" data-m="120">2 hours from now</button>
        </div>
        <label class="field"><span>Or a specific closing time</span><input class="input" type="datetime-local" id="ct" value="${toLocalInput(inMin(60).toISOString())}"></label>
        <div class="grid2"><button class="btn btn-ghost" id="no">Cancel</button><button class="btn btn-primary" id="yes">Use this time</button></div>`,
        (ov, close) => {
          $$('[data-m]', ov).forEach((b) => (b.onclick = () => { close(); resolve(inMin(Number(b.dataset.m))); }));
          $('#no', ov).onclick = () => { close(); resolve(null); };
          $('#yes', ov).onclick = () => {
            const d = new Date($('#ct', ov).value);
            if (isNaN(d) || d.getTime() <= A.now()) { A.toast('Pick a closing time in the future.', 'err'); return; }
            close(); resolve(d);
          };
        });
    });
  }

  async function saveSettings(patch, okMsg) {
    const { error } = await A.sb.from('settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) { A.toast(A.errMsg(error), 'err'); return false; }
    A.toast(okMsg, 'ok'); await A.refresh(); renderTab(); return true;
  }

  function renderSettings() {
    const s = S.settings, base = A.publicUrl();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const b = biddingStatus();
    const pill = { before: 'chip-soon', open: 'chip-open', closed: 'chip-closed' }[b.key];
    $('#tabBody').innerHTML = `
      <div class="section"><h3>Bidding <span class="chip ${pill}" style="vertical-align:3px;margin-left:6px">${esc(b.label)}</span></h3>
        <p class="small" id="bidStatusText" style="margin-bottom:14px">${esc(b.text)}</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          ${b.key === 'before' ? `<button class="btn btn-primary" id="openNow">Open bidding now</button>` : ''}
          ${b.key === 'open' ? `<button class="btn btn-dark" id="closeNow">Close bidding now</button>
             <button class="btn btn-ghost" id="addTime">Change closing time</button>` : ''}
          ${b.key === 'closed' ? `<button class="btn btn-primary" id="reopen">Reopen bidding</button>` : ''}
        </div>
        <p class="muted small" style="margin:12px 0 0">Bidding always follows the opening and closing times below, in test mode too. These buttons just change those times for you.</p></div>

      <div class="section"><h3>Times and event name</h3><p class="muted small">Times are in this computer's time zone (${esc(tz)}). Before the opening time, bidders can look at items and see "Bidding opens in…".</p>
        <form id="sf">
          <label class="field"><span>Event name</span><input class="input" name="event_name" value="${esc(s.event_name)}"></label>
          <div class="grid2">
            <label class="field"><span>Bidding opens</span><input class="input" name="open_at" type="datetime-local" value="${toLocalInput(s.open_at)}"></label>
            <label class="field"><span>Bidding closes</span><input class="input" name="close_at" type="datetime-local" value="${toLocalInput(s.close_at)}"></label>
          </div>
          <button class="btn btn-primary">Save times</button>
        </form></div>

      <div class="section" style="${s.test_mode ? 'border:2px solid var(--gold)' : ''}"><h3>Test mode: ${s.test_mode ? 'ON' : 'OFF'}</h3>
        <p class="small" style="margin-bottom:12px">${s.test_mode
          ? 'This is a <b>practice auction</b>. Every screen shows a “TEST MODE” banner, and Claude\'s automated tests may run. Bidding still follows the times above. Erase the test data before the gala.'
          : 'This is the <b>real auction</b>. No banner is shown, and Claude\'s automated tests refuse to run.'}</p>
        <button class="btn ${s.test_mode ? 'btn-dark' : 'btn-gold'}" id="tmBtn">${s.test_mode ? 'Turn test mode off' : 'Turn test mode on'}</button></div>

      <div class="section"><h3>Links</h3>
        <div class="copy"><span style="width:110px" class="small"><b>Bidders</b></span><code>${esc(base)}</code><button class="btn btn-ghost btn-sm" data-copy="${esc(base)}">Copy</button><a class="btn btn-ghost btn-sm" href="${esc(base)}" target="_blank" rel="noopener">Open</a></div>
        <div class="copy"><span style="width:110px" class="small"><b>Stage screen</b></span><code>${esc(base)}stage.html</code><button class="btn btn-ghost btn-sm" data-copy="${esc(base)}stage.html">Copy</button><a class="btn btn-ghost btn-sm" href="stage.html" target="_blank" rel="noopener">Open</a></div>
        <div class="copy"><span style="width:110px" class="small"><b>Table cards</b></span><code>${esc(base)}print.html</code><a class="btn btn-ghost btn-sm" href="print.html" target="_blank" rel="noopener">Open &amp; print</a></div>
        <div style="display:flex;gap:16px;align-items:center;margin-top:12px"><div id="qr"></div><div class="small muted">QR code for the bidder link.<br><a href="#" id="dlqr">Download QR image</a></div></div>
      </div>

      <div class="section" style="border:2px solid var(--red-soft)"><h3 style="color:var(--red)">Erase data</h3>
        <p class="muted small">Use after a test run or the practice run. Items stay; their bids are removed.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn btn-ghost" id="wipeBids" style="color:var(--red)">Erase all bids</button>
        <button class="btn btn-danger" id="wipeAll">Erase all bids and bidders</button></div></div>`;

    $('#sf').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      const open = new Date(f.open_at.value), close = new Date(f.close_at.value);
      if (isNaN(open) || isNaN(close)) return A.toast('Please set both times.', 'err');
      if (close <= open) return A.toast('Closing time must be after opening time.', 'err');
      document.activeElement && document.activeElement.blur();
      await saveSettings({ event_name: f.event_name.value.trim() || s.event_name, open_at: open.toISOString(), close_at: close.toISOString() }, 'Times saved.');
    };

    const openNow = $('#openNow');
    if (openNow) openNow.onclick = async () => {
      const ok = await confirmBox('Open bidding now?', `Bidding opens on <b>all items</b> right away. It will close at the closing time, ${esc(A.fmtTime(s.close_at, true))}.`, 'Open bidding', false);
      if (!ok) return;
      const now = A.now();
      const patch = { open_at: new Date(now - 5000).toISOString() };
      if (Date.parse(s.close_at) <= now) {
        const c = await chooseCloseTime('When should bidding close?', 'The saved closing time has already passed.');
        if (!c) return;
        patch.close_at = c.toISOString();
      }
      await saveSettings(patch, 'Bidding is open.');
    };

    const closeNow = $('#closeNow');
    if (closeNow) closeNow.onclick = async () => {
      const ok = await confirmBox('Close bidding now?', 'Bidding ends on <b>all items</b> right away and current leaders win. You can reopen it afterwards if you need to.', 'Close bidding', true);
      if (!ok) return;
      await saveSettings({ close_at: new Date(A.now()).toISOString() }, 'Bidding is closed.');
    };

    const addTime = $('#addTime');
    if (addTime) addTime.onclick = async () => {
      const c = await chooseCloseTime('Change the closing time', `Bidding currently closes ${esc(A.fmtTime(s.close_at, true))}.`);
      if (!c) return;
      await saveSettings({ close_at: c.toISOString() }, `Bidding now closes ${A.fmtTime(c.toISOString(), true)}.`);
    };

    const reopen = $('#reopen');
    if (reopen) reopen.onclick = async () => {
      const c = await chooseCloseTime('Reopen bidding', 'Bidding opens again right away. Bids and leaders are kept. When should it close?');
      if (!c) return;
      const patch = { close_at: c.toISOString() };
      if (Date.parse(s.open_at) > A.now()) patch.open_at = new Date(A.now() - 5000).toISOString();
      await saveSettings(patch, `Bidding is open again until ${A.fmtTime(c.toISOString(), true)}.`);
    };

    $('#tmBtn').onclick = async () => {
      const on = !s.test_mode;
      let ok;
      if (on) ok = await confirmBox('Turn test mode on?', 'Every screen will show a “TEST MODE” banner, and Claude\'s automated tests may run. Bidding still follows the opening and closing times.', 'Turn on', false);
      else ok = await confirmBox('Turn test mode off?', (S.bids.size || bidders.length)
        ? `There are still <b>${S.bids.size} bids</b> and <b>${bidders.length} bidders</b>. If they're practice data, erase them first (Erase data, below). Turn test mode off anyway?`
        : 'The banner disappears and this becomes the real auction. Claude\'s automated tests will refuse to run.', 'Turn off', !!(S.bids.size || bidders.length));
      if (!ok) return;
      await saveSettings({ test_mode: on }, on ? 'Test mode is on.' : 'Test mode is off. This is the real auction.');
    };

    const wipe = async (all) => {
      const ok = await confirmBox(all ? 'Erase all bids and bidders?' : 'Erase all bids?',
        all ? 'Every bid and every bidder (names, emails, numbers) will be permanently deleted. Bidders will need to join again. Items are kept.' : 'Every bid will be permanently deleted. Bidders keep their numbers. Items are kept.',
        'Erase', true, 'ERASE');
      if (!ok) return;
      const { error } = await A.sb.rpc('admin_reset', { p_include_bidders: all });
      if (error) return A.toast(A.errMsg(error), 'err');
      await loadBidders(); A.toast('Erased.', 'ok'); A.refresh(true);
    };
    $('#wipeBids').onclick = () => wipe(false);
    $('#wipeAll').onclick = () => wipe(true);
    $$('[data-copy]').forEach((btn) => (btn.onclick = () => { navigator.clipboard.writeText(btn.dataset.copy).then(() => A.toast('Copied.', 'ok')); }));
    const qr = qrcode(0, 'M'); qr.addData(base); qr.make();
    $('#qr').innerHTML = qr.createImgTag(4, 8);
    $('#dlqr').onclick = (e) => {
      e.preventDefault();
      const big = qrcode(0, 'M'); big.addData(base); big.make();
      const a = document.createElement('a'); a.href = big.createDataURL(16, 32); a.download = 'auction-qr.gif'; a.click();
    };
  }

  // ---------- bids ----------
  function bidderByNo(no) { return bidders.find((b) => b.bidder_no === no); }

  function renderBids() {
    const all = Array.from(S.bids.values()).sort((a, b) => b.id - a.id);
    const list = bidFilter ? all.filter((b) => String(b.item_id) === bidFilter) : all;
    $('#tabBody').innerHTML = `
      <div class="toolbar"><select class="input" id="bf"><option value="">All items</option>${S.items.map((i) => `<option value="${i.id}" ${String(i.id) === bidFilter ? 'selected' : ''}>#${esc(i.item_no)} ${esc(i.title)}</option>`).join('')}</select>
        <span class="sp"></span><button class="btn btn-ghost btn-sm" id="expBids">Export bids (CSV)</button></div>
      <div class="tw"><table><thead><tr><th>Time</th><th>Item</th><th>Bidder</th><th class="r">Amount</th><th></th></tr></thead><tbody>
      ${list.map((b) => {
        const it = S.itemsById.get(b.item_id), bd = bidderByNo(b.bidder_no), L = it ? A.live(it) : null;
        const leading = L && L.bids[0] && L.bids[0].id === b.id;
        return `<tr><td class="small">${esc(A.fmtTime(b.created_at, true))}</td><td>#${esc(it ? it.item_no : '?')} ${esc(it ? it.title : '')}</td>
          <td>#${esc(b.bidder_no)} <span class="muted small">${esc(bd ? bd.name : '')}</span></td>
          <td class="r num"><b>${money(b.amount)}</b>${b.is_buy_now ? ' <span class="chip chip-buy">Buy now</span>' : ''}${leading ? ' <span class="chip chip-win">Top</span>' : ''}</td>
          <td class="r"><button class="btn btn-ghost btn-sm" data-delbid="${b.id}" style="color:var(--red)">Delete</button></td></tr>`;
      }).join('') || '<tr><td colspan="5" class="muted" style="text-align:center;padding:30px">No bids yet.</td></tr>'}</tbody></table></div>`;
    $('#bf').onchange = (e) => { bidFilter = e.target.value; renderBids(); };
    $('#expBids').onclick = exportBids;
    $$('[data-delbid]').forEach((btn) => (btn.onclick = async () => {
      const b = S.bids.get(Number(btn.dataset.delbid)), it = S.itemsById.get(b.item_id);
      const ok = await confirmBox('Delete this bid?', `Delete bidder #${esc(b.bidder_no)}'s bid of <b>${money(b.amount)}</b> on #${esc(it ? it.item_no : '')} ${esc(it ? it.title : '')}? The next highest bid becomes the leader${b.is_buy_now ? ', and the item opens for bidding again' : ''}.`, 'Delete bid', true);
      if (!ok) return;
      const { error } = await A.sb.rpc('admin_delete_bid', { p_bid_id: b.id });
      if (error) return A.toast(A.errMsg(error), 'err');
      A.toast('Bid deleted.', 'ok'); A.refresh(true);
    }));
  }

  // ---------- bidders & checkout ----------
  function wonBy() {
    const m = new Map();
    for (const r of results()) {
      if (!m.has(r.L.leader)) m.set(r.L.leader, []);
      m.get(r.L.leader).push(r);
    }
    return m;
  }

  function renderCheckout() {
    const won = wonBy(), closed = A.phase() === 'closed';
    const q = bidderSearch.trim().toLowerCase();
    const list = bidders.filter((b) => !q || `${b.bidder_no} ${b.name} ${b.email} ${b.phone}`.toLowerCase().includes(q));
    $('#tabBody').innerHTML = `
      <div class="toolbar"><input class="input" id="bs" type="search" placeholder="Search name, email, phone or #" value="${esc(bidderSearch)}">
        <span class="sp"></span><button class="btn btn-ghost btn-sm" id="expRes">Export results (CSV)</button><button class="btn btn-ghost btn-sm" id="expBidders">Export bidders (CSV)</button></div>
      <p class="muted small" style="margin-top:-4px">${closed ? 'Final results.' : 'Bidding is not closed yet, so “Winning” shows current leaders.'}</p>
      <div class="tw"><table><thead><tr><th>#</th><th>Name</th><th>Contact</th><th>${closed ? 'Won' : 'Winning'}</th><th class="r">Total</th><th>Paid</th><th>Picked up</th></tr></thead><tbody>
      ${list.map((b) => {
        const w = won.get(b.bidder_no) || [];
        const total = w.reduce((s, r) => s + r.L.current, 0);
        return `<tr><td><b>${esc(b.bidder_no)}</b></td><td>${esc(b.name)}</td><td class="small">${esc(b.email)}<br>${esc(b.phone)}</td>
          <td class="won-list">${w.map((r) => `#${esc(r.item.item_no)} ${esc(r.item.title)} (${money(r.L.current)})`).join('<br>') || '—'}</td>
          <td class="r num"><b>${total ? money(total) : '—'}</b></td>
          <td><input type="checkbox" class="big" data-paid="${b.id}" ${b.paid ? 'checked' : ''} aria-label="Paid"></td>
          <td><input type="checkbox" class="big" data-pick="${b.id}" ${b.picked_up ? 'checked' : ''} aria-label="Picked up"></td></tr>`;
      }).join('') || '<tr><td colspan="7" class="muted" style="text-align:center;padding:30px">No bidders yet.</td></tr>'}</tbody></table></div>`;
    const bs = $('#bs');
    bs.oninput = () => { bidderSearch = bs.value; const pos = bs.selectionStart; renderCheckout(); const n = $('#bs'); n.focus(); n.setSelectionRange(pos, pos); };
    $('#expRes').onclick = exportResults;
    $('#expBidders').onclick = exportBidders;
    const flag = (attr, col) => $$(`[data-${attr}]`).forEach((c) => (c.onchange = async () => {
      const { error } = await A.sb.from('bidders').update({ [col]: c.checked }).eq('id', c.dataset[attr]);
      if (error) { c.checked = !c.checked; return A.toast(A.errMsg(error), 'err'); }
      const b = bidders.find((x) => x.id === c.dataset[attr]); if (b) b[col] = c.checked;
    }));
    flag('paid', 'paid'); flag('pick', 'picked_up');
  }

  // ---------- CSV ----------
  function csv(rows) {
    return rows.map((r) => r.map((v) => {
      const s = v == null ? '' : String(v);
      const safe = /^[=+\-@]/.test(s) ? "'" + s : s;   // keep spreadsheets from running formulas
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    }).join(',')).join('\r\n');
  }
  function download(name, rows) {
    const blob = new Blob(['﻿' + csv(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  function exportResults() {
    const rows = [['Item #', 'Item', 'Status', 'Winning amount', 'Bidder #', 'Name', 'Email', 'Phone', 'Bought with Buy Now', 'Number of bids', 'Paid', 'Picked up']];
    for (const i of S.items.filter((x) => x.active)) {
      const L = A.live(i), b = L.leader != null ? bidderByNo(L.leader) : null;
      rows.push([i.item_no, i.title, L.count ? (A.phase() === 'closed' || L.sold ? 'Won' : 'Leading') : 'No bids', L.current || '', L.leader || '', b ? b.name : '', b ? b.email : '', b ? b.phone : '', L.sold ? 'Yes' : 'No', L.count, b ? (b.paid ? 'Yes' : 'No') : '', b ? (b.picked_up ? 'Yes' : 'No') : '']);
    }
    download(`auction-results-${stamp()}.csv`, rows);
  }
  function exportBids() {
    const rows = [['Time', 'Item #', 'Item', 'Bidder #', 'Name', 'Amount', 'Buy Now']];
    for (const b of Array.from(S.bids.values()).sort((a, c) => a.id - c.id)) {
      const i = S.itemsById.get(b.item_id), bd = bidderByNo(b.bidder_no);
      rows.push([new Date(b.created_at).toLocaleString(), i ? i.item_no : '', i ? i.title : '', b.bidder_no, bd ? bd.name : '', b.amount, b.is_buy_now ? 'Yes' : 'No']);
    }
    download(`auction-bids-${stamp()}.csv`, rows);
  }
  function exportBidders() {
    const won = wonBy();
    const rows = [['Bidder #', 'Name', 'Email', 'Phone', 'Items won', 'Total', 'Paid', 'Picked up', 'Joined']];
    for (const b of bidders) {
      const w = won.get(b.bidder_no) || [];
      rows.push([b.bidder_no, b.name, b.email, b.phone, w.map((r) => `#${r.item.item_no} ${r.item.title}`).join('; '), w.reduce((s, r) => s + r.L.current, 0), b.paid ? 'Yes' : 'No', b.picked_up ? 'Yes' : 'No', new Date(b.created_at).toLocaleString()]);
    }
    download(`auction-bidders-${stamp()}.csv`, rows);
  }

  boot();
})();
