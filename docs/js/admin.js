/* Admin panel: items, settings, bids, bidders/checkout, exports. */
(function () {
  const A = window.Auction, S = A.state, $ = A.$, $$ = A.$$, esc = A.esc, money = A.money;
  const app = $('#app');
  $('#logo').innerHTML = A.logoHtml();
  if (!A.configured) { app.innerHTML = A.notConfiguredHtml; return; }

  const TABS = ['items', 'settings', 'bids', 'checkout'];
  let tab = 'items', bidders = [], started = false, bidFilter = '', bidderSearch = '';
  try { const t = localStorage.getItem('aahan-admin-tab'); if (TABS.includes(t)) tab = t; } catch (e) {}

  // ---------- auth ----------
  async function boot() {
    const { data: { session } } = await A.sb.auth.getSession();
    if (!session) { $('#logout').classList.add('hidden'); return showLogin(); }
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
    document.documentElement.classList.remove('noauth');
    $('#phasePill').classList.add('wait');
    $('#logout').classList.add('hidden');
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
    document.documentElement.classList.remove('noauth');
    if (!$('nav.atabs')) {  // after signing in on this page: build the same shell the page starts with
      app.innerHTML = `<nav class="atabs"><div>
          <button data-t="items">Items</button><button data-t="settings">Settings &amp; Links</button>
          <button data-t="bids">Bids</button><button data-t="checkout">Bidders &amp; Checkout</button>
        </div></nav><main><div class="stats" id="stats"></div><div id="tabBody"><div class="spinner"></div></div></main>`;
    }
    $$('nav.atabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === tab));
    $$('nav.atabs button').forEach((b) => (b.onclick = () => {
      tab = b.dataset.t; try { localStorage.setItem('aahan-admin-tab', tab); } catch (e) {}
      renderTab();
    }));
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

  const isEditing = () => !!document.querySelector('.overlay, .imenu') || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && tab === 'settings');

  function renderPhase() {
    const pill = $('#phasePill'); pill.classList.remove('wait');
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
  let menuEl = null;
  function closeItemMenu() {
    if (!menuEl) return;
    menuEl.remove(); menuEl = null;
    $$('.dots.on').forEach((d) => d.classList.remove('on'));
    document.removeEventListener('click', closeItemMenu); document.removeEventListener('keydown', menuKey); window.removeEventListener('scroll', closeItemMenu, true); window.removeEventListener('resize', closeItemMenu);
  }
  function menuKey(e) { if (e.key === 'Escape') closeItemMenu(); }
  function openItemMenu(btn, item) {
    const was = menuEl && menuEl.dataset.id === String(item.id);
    closeItemMenu();
    if (was || !item) return;
    const n = A.live(item).count;
    menuEl = document.createElement('div');
    menuEl.className = 'imenu'; menuEl.dataset.id = item.id; menuEl.setAttribute('role', 'menu');
    menuEl.innerHTML = `<button role="menuitem" data-a="edit"><span class="i">✎</span>Edit</button>
      <button role="menuitem" data-a="copy"><span class="i">⧉</span>Copy as new item</button>
      <button role="menuitem" data-a="hist"><span class="i">↺</span>Bid history (${n})</button>
      <hr><button role="menuitem" data-a="del" class="del"><span class="i">🗑</span>Delete…</button>`;
    document.body.appendChild(menuEl);
    btn.classList.add('on');
    const r = btn.getBoundingClientRect(), mh = menuEl.offsetHeight, mw = menuEl.offsetWidth;
    const top = r.bottom + 6 + mh > window.innerHeight ? Math.max(8, r.top - 6 - mh) : r.bottom + 6;
    menuEl.style.top = top + 'px'; menuEl.style.left = Math.max(8, r.right - mw) + 'px';
    menuEl.onclick = (e) => {
      e.stopPropagation();
      const a = e.target.closest('[data-a]'); if (!a) return;
      closeItemMenu();
      if (a.dataset.a === 'edit') editItem(item);
      else if (a.dataset.a === 'copy') editItem(null, { copyFrom: item });
      else if (a.dataset.a === 'hist') showHistory(item);
      else if (a.dataset.a === 'del') deleteItem(item);
    };
    setTimeout(() => { document.addEventListener('click', closeItemMenu); document.addEventListener('keydown', menuKey); window.addEventListener('scroll', closeItemMenu, true); window.addEventListener('resize', closeItemMenu); }, 0);
    const first = menuEl.querySelector('button'); if (first) first.focus();
  }

  function renderItems() {
    closeItemMenu();
    const items = S.items;
    $('#tabBody').innerHTML = `
      <div class="toolbar"><button class="btn btn-primary" id="add">+ Add item</button><span class="sp"></span>
        <span class="muted small">${items.length} item${items.length === 1 ? '' : 's'} · drag ⠿ or use ↑ ↓ to change the order · bidders see the Item ID</span></div>
      <div class="tw"><table><thead><tr><th></th><th>Order</th><th></th><th>Item ID</th><th>Title</th><th class="r">Start</th><th class="r">Step</th><th class="r">Buy now</th><th class="r">Current</th><th class="r">Bids</th><th>Status</th><th></th></tr></thead>
      <tbody id="itemRows">${items.map((i, k) => {
        const L = A.live(i), st = A.itemStatus(i, null);
        return `<tr class="${i.active ? '' : 'inactive'}" data-id="${i.id}">
          <td class="drag" draggable="true" title="Drag to move">⠿</td>
          <td class="num" style="white-space:nowrap"><b>${esc(i.item_no)}</b>
            <button class="arrow" data-up="${i.id}" ${k === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button class="arrow" data-down="${i.id}" ${k === items.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button></td>
          <td class="thc">${i.images && i.images[0] ? `<img class="tthumb" src="${esc(i.images[0])}" alt="">` : '<div class="tthumb"></div>'}</td>
          <td><span class="code">${esc(i.item_code || '—')}</span></td>
          <td><b>${esc(i.title)}</b>${A.line(i) ? `<div class="small" style="color:var(--orange-text);font-weight:700">${esc(A.line(i))}</div>` : ''}${i.donor ? `<div class="muted small">${esc(i.donor)}</div>` : ''}</td>
          <td class="r num">${money(i.starting_bid)}</td><td class="r num">${money(i.min_increment)}</td><td class="r num">${i.buy_now ? money(i.buy_now) : '—'}</td>
          <td class="r num"><b>${L.current != null ? money(L.current) : '—'}</b>${L.leader ? `<div class="muted small">#${esc(L.leader)}</div>` : ''}</td>
          <td class="r num">${L.count}</td>
          <td>${i.active ? `<span class="chip chip-${st.key}">${esc(st.label)}</span>` : '<span class="chip chip-closed">Hidden</span>'}</td>
          <td class="r"><button class="dots" data-more="${i.id}" aria-label="More actions for ${esc(i.title)}" aria-haspopup="menu">⋯</button></td></tr>`;
      }).join('') || `<tr><td colspan="12" class="muted" style="text-align:center;padding:30px">No items yet. Click “Add item”.</td></tr>`}</tbody></table></div>`;
    $('#add').onclick = () => editItem(null);
    $$('[data-more]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openItemMenu(b, S.itemsById.get(Number(b.dataset.more))); }));
    const ids = () => S.items.map((i) => i.id);
    const move = (id, delta) => {
      const order = ids(), k = order.indexOf(id), j = k + delta;
      if (k < 0 || j < 0 || j >= order.length) return;
      [order[k], order[j]] = [order[j], order[k]];
      saveOrder(order);
    };
    $$('[data-up]').forEach((b) => (b.onclick = () => move(Number(b.dataset.up), -1)));
    $$('[data-down]').forEach((b) => (b.onclick = () => move(Number(b.dataset.down), 1)));
    // drag and drop rows (by the ⠿ handle)
    let dragId = null;
    $$('#itemRows .drag').forEach((h) => {
      h.addEventListener('dragstart', (e) => { dragId = Number(h.parentElement.dataset.id); h.parentElement.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragId)); });
      h.addEventListener('dragend', () => { h.parentElement.classList.remove('dragging'); $$('#itemRows tr').forEach((r) => r.classList.remove('drop-above', 'drop-below')); });
    });
    $$('#itemRows tr[data-id]').forEach((row) => {
      row.addEventListener('dragover', (e) => {
        if (dragId == null) return; e.preventDefault();
        const r = row.getBoundingClientRect(), below = e.clientY > r.top + r.height / 2;
        $$('#itemRows tr').forEach((x) => x.classList.remove('drop-above', 'drop-below'));
        row.classList.add(below ? 'drop-below' : 'drop-above');
      });
      row.addEventListener('drop', (e) => {
        e.preventDefault(); if (dragId == null) return;
        const target = Number(row.dataset.id), below = row.classList.contains('drop-below');
        const order = ids().filter((x) => x !== dragId);
        let at = order.indexOf(target); if (below) at += 1;
        order.splice(at, 0, dragId); dragId = null;
        saveOrder(order);
      });
    });
  }

  // Save a new order; item numbers become 1, 2, 3... (Item IDs never change).
  async function saveOrder(order) {
    if (order.join(',') === S.items.map((i) => i.id).join(',')) return renderItems();
    const { error } = await A.sb.rpc('admin_reorder', { p_ids: order });
    if (error) { A.toast(A.errMsg(error), 'err'); return renderItems(); }
    A.toast('Order saved.', 'ok'); await A.refresh(true); renderTab();
  }

  // Bid history for one item, newest first.
  function showHistory(item) {
    const L = A.live(item);
    const list = Array.from(S.bids.values()).filter((b) => b.item_id === item.id).sort((a, b) => b.id - a.id);
    const top = L.bids[0];
    sheet(`<h2>Bid history</h2>
      <p class="muted" style="margin:0 0 12px"><span class="code">${esc(A.code(item))}</span> ${esc(item.title)} · ${list.length} bid${list.length === 1 ? '' : 's'}${L.sold ? ' · <b>bought with Buy Now</b>' : ''}</p>
      ${list.length ? `<div class="tw"><table><thead><tr><th>Time</th><th>Bidder</th><th class="r">Amount</th></tr></thead><tbody>
        ${list.map((b) => { const bd = bidderByNo(b.bidder_no); return `<tr${top && b.id === top.id ? ' style="background:var(--green-soft)"' : ''}><td class="small">${esc(A.fmtTime(b.created_at, true))}</td>
          <td>#${esc(b.bidder_no)} <span class="muted small">${esc(bd ? bd.name : '')}</span></td>
          <td class="r num"><b>${money(b.amount)}</b>${b.is_buy_now ? ' <span class="chip chip-buy">Buy now</span>' : ''}${top && b.id === top.id ? ` <span class="chip chip-win">${A.phase() === 'closed' || L.sold ? 'Winner' : 'Leading'}</span>` : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : '<p class="muted">No bids yet.</p>'}
      <button class="btn btn-ghost btn-block" id="closeH" style="margin-top:14px">Close</button>`, (ov, close) => { $('#closeH', ov).onclick = close; }, true);
  }

  async function deleteItem(item) {
    const L = A.live(item);
    const ok = await confirmBox('Delete item?', `Delete <b>${esc(A.code(item))} ${esc(item.title)}</b>?${L.count ? ` Its <b>${L.count} bid${L.count > 1 ? 's' : ''}</b> will be deleted too.` : ''} This can't be undone. To just hide it from bidders, use Edit and untick “Show to bidders”.`, 'Delete item', true);
    if (!ok) return;
    const { error } = await A.sb.from('items').delete().eq('id', item.id);
    if (error) return A.toast(A.errMsg(error), 'err');
    removeImages(item.images || []);
    // close the gap in the numbering (1, 2, 3...)
    await A.sb.rpc('admin_reorder', { p_ids: S.items.filter((i) => i.id !== item.id).map((i) => i.id) });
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
    sheet(`<h2>${isNew ? (copyFrom ? 'Copy item' : 'Add item') : 'Edit item ' + esc(A.code(it))}</h2>
      <p class="muted small" style="margin:0">${isNew ? `Goes to the end of the list (position ${nextNo}). The Item ID is assigned automatically when you save.` : `Item ID <b>${esc(it.item_code || '—')}</b> · position ${esc(it.item_no)} (change the order in the Items list)`}</p>
      <form id="itf" novalidate style="margin-top:14px">
        ${isNew && S.items.length ? `<label class="field"><span>Start from an existing item (optional)</span>
          <select class="input" id="srcSel"><option value="">— Blank item —</option>${S.items.map((x) => `<option value="${x.id}" ${copyFrom && copyFrom.id === x.id ? 'selected' : ''}>${esc(A.code(x))} ${esc(x.title)}</option>`).join('')}</select>
          <div class="tiny muted" style="margin-top:4px">Copies the title, custom line, description, donor, prices and photos (as separate copies). Bids are never copied.</div></label>` : ''}
        <label class="field"><span>Title</span><input class="input" name="title" maxlength="200" value="${esc(it.title)}" required></label>
        <label class="field"><span>Custom line (optional)</span><input class="input" name="custom_line_1" maxlength="80" value="${esc(it.custom_line_1 || '')}" placeholder="e.g. Includes 2 nights + breakfast"><small class="muted" style="display:block;margin-top:4px">Shown under the title on phones and the stage. About 30 characters fit on one line on the stage; longer lines end with "…". Leave blank for none.</small></label>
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
        f.custom_line_1.value = src ? src.custom_line_1 || '' : '';
        f.donor.value = src ? src.donor || '' : '';
        f.starting_bid.value = src ? src.starting_bid : '';
        f.min_increment.value = src ? src.min_increment : 5;
        f.buy_now.value = src && src.buy_now != null ? src.buy_now : '';
        f.active.checked = true;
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
          item_no: isNew ? nextNo : it.item_no, title: f.title.value.trim(), description: f.description.value.trim(),
          custom_line_1: f.custom_line_1.value.trim() || null,
          donor: f.donor.value.trim(), starting_bid: parseInt(f.starting_bid.value, 10), min_increment: parseInt(f.min_increment.value, 10),
          buy_now: f.buy_now.value ? parseInt(f.buy_now.value, 10) : null, images, active: f.active.checked,
        };
        const problems = [];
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
      <div class="toolbar"><select class="input" id="bf"><option value="">All items</option>${S.items.map((i) => `<option value="${i.id}" ${String(i.id) === bidFilter ? 'selected' : ''}>${esc(A.code(i))} ${esc(i.title)}</option>`).join('')}</select>
        <span class="sp"></span><button class="btn btn-ghost btn-sm" id="expBids">Export bids (CSV)</button></div>
      <div class="tw"><table><thead><tr><th>Time</th><th>Item</th><th>Bidder</th><th class="r">Amount</th><th></th></tr></thead><tbody>
      ${list.map((b) => {
        const it = S.itemsById.get(b.item_id), bd = bidderByNo(b.bidder_no), L = it ? A.live(it) : null;
        const leading = L && L.bids[0] && L.bids[0].id === b.id;
        return `<tr><td class="small">${esc(A.fmtTime(b.created_at, true))}</td><td><span class="code">${esc(it ? A.code(it) : '?')}</span> ${esc(it ? it.title : '')}</td>
          <td>#${esc(b.bidder_no)} <span class="muted small">${esc(bd ? bd.name : '')}</span></td>
          <td class="r num"><b>${money(b.amount)}</b>${b.is_buy_now ? ' <span class="chip chip-buy">Buy now</span>' : ''}${leading ? ' <span class="chip chip-win">Top</span>' : ''}</td>
          <td class="r"><button class="btn btn-ghost btn-sm" data-delbid="${b.id}" style="color:var(--red)">Delete</button></td></tr>`;
      }).join('') || '<tr><td colspan="5" class="muted" style="text-align:center;padding:30px">No bids yet.</td></tr>'}</tbody></table></div>`;
    $('#bf').onchange = (e) => { bidFilter = e.target.value; renderBids(); };
    $('#expBids').onclick = exportBids;
    $$('[data-delbid]').forEach((btn) => (btn.onclick = async () => {
      const b = S.bids.get(Number(btn.dataset.delbid)), it = S.itemsById.get(b.item_id);
      const ok = await confirmBox('Delete this bid?', `Delete bidder #${esc(b.bidder_no)}'s bid of <b>${money(b.amount)}</b> on ${esc(it ? A.code(it) : '')} ${esc(it ? it.title : '')}? The next highest bid becomes the leader${b.is_buy_now ? ', and the item opens for bidding again' : ''}.`, 'Delete bid', true);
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
        <span class="sp"></span><button class="btn btn-primary btn-sm" id="expWin">Download winners (Excel)</button><button class="btn btn-ghost btn-sm" id="expBidders">Export bidders (CSV)</button></div>
      <p class="muted small" style="margin-top:-4px">${closed ? 'Final results.' : 'Bidding is not closed yet, so “Winning” shows current leaders.'}</p>
      <div class="tw"><table><thead><tr><th>#</th><th>Name</th><th>Contact</th><th>${closed ? 'Won' : 'Winning'}</th><th class="r">Total</th><th>Paid</th><th>Picked up</th></tr></thead><tbody>
      ${list.map((b) => {
        const w = won.get(b.bidder_no) || [];
        const total = w.reduce((s, r) => s + r.L.current, 0);
        return `<tr><td><b>${esc(b.bidder_no)}</b></td><td>${esc(b.name)}</td><td class="small">${esc(b.email)}<br>${esc(b.phone)}</td>
          <td class="won-list">${w.map((r) => `${esc(A.code(r.item))} ${esc(r.item.title)} (${money(r.L.current)})`).join('<br>') || '—'}</td>
          <td class="r num"><b>${total ? money(total) : '—'}</b></td>
          <td><input type="checkbox" class="big" data-paid="${b.id}" ${b.paid ? 'checked' : ''} aria-label="Paid"></td>
          <td><input type="checkbox" class="big" data-pick="${b.id}" ${b.picked_up ? 'checked' : ''} aria-label="Picked up"></td></tr>`;
      }).join('') || '<tr><td colspan="7" class="muted" style="text-align:center;padding:30px">No bidders yet.</td></tr>'}</tbody></table></div>`;
    const bs = $('#bs');
    bs.oninput = () => { bidderSearch = bs.value; const pos = bs.selectionStart; renderCheckout(); const n = $('#bs'); n.focus(); n.setSelectionRange(pos, pos); };
    $('#expWin').onclick = exportWinners;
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
  function exportWinners() {
    if (!window.XLSXLite) return A.toast('Excel writer did not load. Reload the page.', 'err');
    const yn = (v) => (v ? 'Yes' : 'No');
    const res = results().slice().sort((a, b) => a.item.item_no - b.item.item_no);
    if (!res.length) return A.toast('No winning bids yet.', 'err');
    const winRows = res.map((r) => {
      const b = bidderByNo(r.L.leader);
      return [A.code(r.item), r.item.item_no, r.item.title, r.item.donor || '', Number(r.item.starting_bid) || '', r.L.current,
        yn(r.L.sold), r.L.leader, b ? b.name : '', b ? b.email : '', b ? b.phone : '', b ? yn(b.paid) : '', b ? yn(b.picked_up) : ''];
    });
    const total = res.reduce((s, r) => s + r.L.current, 0);
    const won = wonBy();
    const byRows = Array.from(won.entries()).sort((a, b) => a[0] - b[0]).map(([no, w]) => {
      const b = bidderByNo(no);
      return [no, b ? b.name : '', b ? b.email : '', b ? b.phone : '',
        w.slice().sort((x, y) => x.item.item_no - y.item.item_no).map((r) => `${A.code(r.item)} ${r.item.title} (${money(r.L.current)})`).join('\n'),
        w.length, w.reduce((s, r) => s + r.L.current, 0), b ? yn(b.paid) : '', b ? yn(b.picked_up) : ''];
    });
    const blob = XLSXLite.build([
      { name: 'Winning bids', columns: [
        { header: 'Item ID', width: 10 }, { header: 'Order', width: 7 }, { header: 'Item', width: 34 }, { header: 'Donor', width: 20 },
        { header: 'Starting bid', width: 12, money: true }, { header: 'Winning bid', width: 12, money: true }, { header: 'Bought with Buy Now', width: 12 },
        { header: 'Bidder #', width: 9 }, { header: 'Name', width: 22 }, { header: 'Email', width: 28 }, { header: 'Phone', width: 15 },
        { header: 'Paid', width: 7 }, { header: 'Picked up', width: 10 }],
        rows: winRows, total: ['Total', '', `${res.length} item${res.length === 1 ? '' : 's'}`, '', '', total, '', '', '', '', '', '', ''] },
      { name: 'By bidder', columns: [
        { header: 'Bidder #', width: 9 }, { header: 'Name', width: 22 }, { header: 'Email', width: 28 }, { header: 'Phone', width: 15 },
        { header: 'Items won', width: 50, wrap: true }, { header: 'Count', width: 7 }, { header: 'Total due', width: 12, money: true },
        { header: 'Paid', width: 7 }, { header: 'Picked up', width: 10 }],
        rows: byRows, total: ['Total', `${byRows.length} winner${byRows.length === 1 ? '' : 's'}`, '', '', '', res.length, total, '', ''] },
    ]);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `auction-winners-${stamp()}.xlsx`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    if (A.phase() !== 'closed') A.toast('Bidding is not closed yet, so this lists current leaders.', 'ok');
  }
  function exportBids() {
    const rows = [['Time', 'Item ID', 'Item', 'Bidder #', 'Name', 'Amount', 'Buy Now']];
    for (const b of Array.from(S.bids.values()).sort((a, c) => a.id - c.id)) {
      const i = S.itemsById.get(b.item_id), bd = bidderByNo(b.bidder_no);
      rows.push([new Date(b.created_at).toLocaleString(), i ? A.code(i) : '', i ? i.title : '', b.bidder_no, bd ? bd.name : '', b.amount, b.is_buy_now ? 'Yes' : 'No']);
    }
    download(`auction-bids-${stamp()}.csv`, rows);
  }
  function exportBidders() {
    const won = wonBy();
    const rows = [['Bidder #', 'Name', 'Email', 'Phone', 'Items won', 'Total', 'Paid', 'Picked up', 'Joined']];
    for (const b of bidders) {
      const w = won.get(b.bidder_no) || [];
      rows.push([b.bidder_no, b.name, b.email, b.phone, w.map((r) => `${A.code(r.item)} ${r.item.title}`).join('; '), w.reduce((s, r) => s + r.L.current, 0), b.paid ? 'Yes' : 'No', b.picked_up ? 'Yes' : 'No', new Date(b.created_at).toLocaleString()]);
    }
    download(`auction-bidders-${stamp()}.csv`, rows);
  }

  boot();
})();
