/* Shared data layer for the bidder app, stage screen and admin panel. */
(function () {
  const cfg = window.AUCTION_CONFIG || {};
  const A = (window.Auction = {});

  A.configured = !!cfg.supabaseUrl && !/YOUR-PROJECT/.test(cfg.supabaseUrl);
  A.sb = A.configured
    ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: { persistSession: true, storageKey: 'aahan-auction-admin' },
      })
    : null;

  // ---------- small helpers ----------
  A.esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  // The Item ID bidders see (e.g. KR-482). Falls back to the order number until the database has IDs.
  // null when the amount fits the steps, otherwise [lower, higher] allowed amounts around it.
  A.offStep = (item, amount) => {
    const st = Number(item.starting_bid), inc = Number(item.min_increment);
    if (!(inc > 0) || (amount - st) % inc === 0) return null;
    const low = st + Math.floor((amount - st) / inc) * inc;
    return [low, low + inc];
  };
  A.code = (item) => (item && item.item_code) || (item ? '#' + item.item_no : '');
  // Optional custom line shown under the title on phones and the stage (Item IDs are admin-only).
  A.line = (item) => ((item && item.custom_line_1) || '').trim();
  A.photoIcon = '<svg viewBox="0 0 24 24" width="40%" height="40%" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-8 8"/></svg>';
  A.money = (n) => (n == null ? '—' : '$' + Number(n).toLocaleString('en-US'));
  A.$ = (sel, root) => (root || document).querySelector(sel);
  A.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  A.logoHtml = (cls) => `<img class="logo-full ${cls || ''}" src="img/logo.png" alt="Aahan Foundation">`;
  A.errMsg = (error) => {
    if (!error) return 'Something went wrong. Please try again.';
    const m = error.message || String(error);
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'No connection. Check your signal and try again.';
    return m;
  };

  let toastTimer;
  A.toast = (msg, kind) => {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg;
    t.className = 'show ' + (kind || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = kind || ''), kind === 'err' ? 4500 : 3000);
  };

  // ---------- time ----------
  const S = (A.state = {
    settings: null, items: [], itemsById: new Map(), bids: new Map(), byItem: new Map(),
    lastBidId: 0, version: null, offset: 0, online: true, loaded: false,
  });
  A.now = () => Date.now() + S.offset;

  A.phase = () => {
    const s = S.settings;
    if (!s) return 'loading';
    const now = A.now();
    const open = Date.parse(s.open_at), close = Date.parse(s.close_at);
    // Bidding always follows the open and close times. Test mode is only a practice label.
    if (now < open) return 'before';
    if (now < close) return 'open';
    return 'closed';
  };

  A.countdown = (ms) => {
    if (ms <= 0) return '0:00';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (d > 0) return `${d}d ${h}h ${String(m).padStart(2, '0')}m`;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
    return `${m}:${String(sec).padStart(2, '0')}`;
  };

  A.fmtTime = (iso, withDay) =>
    new Date(iso).toLocaleString('en-US', withDay
      ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { hour: 'numeric', minute: '2-digit' });

  // Text for the bar at the top of every screen.
  A.phaseText = () => {
    const s = S.settings; if (!s) return '';
    const p = A.phase(), now = A.now();
    if (p === 'before') return `Bidding opens in ${A.countdown(Date.parse(s.open_at) - now)}`;
    if (p === 'open') return `Bidding closes in ${A.countdown(Date.parse(s.close_at) - now)}`;
    return 'Bidding has closed';
  };

  // ---------- live item state, derived from bids ----------
  A.live = (item) => {
    const list = S.byItem.get(item.id) || [];
    const top = list[0];
    const sold = list.some((b) => b.is_buy_now);
    const current = top ? top.amount : null;
    let minNext = current == null ? item.starting_bid : current + item.min_increment;
    // Bids go up in steps of the minimum increment, counted from the starting bid.
    const st = Number(item.starting_bid), inc = Number(item.min_increment);
    if (inc > 0 && minNext > st) minNext = st + Math.ceil((minNext - st) / inc) * inc;
    const buyNowAvail = !sold && item.buy_now != null && (current == null || current < item.buy_now);
    return { bids: list, current, leader: top ? top.bidder_no : null, count: list.length, sold, minNext, buyNowAvail };
  };

  // status key + label, from one bidder's point of view (myNo may be null)
  A.itemStatus = (item, myNo) => {
    const L = A.live(item), p = A.phase();
    const iBid = myNo != null && L.bids.some((b) => b.bidder_no === myNo);
    const lead = myNo != null && L.leader === myNo;
    if (L.sold) return lead ? { key: 'win', label: 'You bought it' } : { key: 'sold', label: 'Sold' };
    if (p === 'closed') {
      if (!L.count) return { key: 'closed', label: 'No bids' };
      return lead ? { key: 'win', label: 'You won' } : { key: 'closed', label: 'Closed' };
    }
    if (p === 'before') return { key: 'soon', label: 'Opens soon' };
    if (iBid) return lead ? { key: 'win', label: 'Winning' } : { key: 'outbid', label: 'Outbid' };
    return { key: 'open', label: 'Open' };
  };

  function rebuildIndex() {
    S.byItem = new Map();
    for (const b of S.bids.values()) {
      if (!S.byItem.has(b.item_id)) S.byItem.set(b.item_id, []);
      S.byItem.get(b.item_id).push(b);
    }
    for (const list of S.byItem.values()) list.sort((a, b) => b.amount - a.amount || a.id - b.id);
  }

  // ---------- loading & polling ----------
  const listeners = [];
  A.onChange = (fn) => listeners.push(fn);
  const emit = (info) => listeners.forEach((fn) => { try { fn(info || {}); } catch (e) { console.error(e); } });

  async function fetchItems() {
    const { data, error } = await A.sb.from('items').select('*').order('item_no', { ascending: true }).order('id');
    if (error) throw error;
    S.items = data;
    S.itemsById = new Map(data.map((i) => [i.id, i]));
  }

  let inFlight = null;
  async function pollOnce(full) {
    if (full) { S.bids = new Map(); S.lastBidId = 0; }
    const newBids = [];
    const before = JSON.stringify(S.settings);
    for (let guard = 0; guard < 50; guard++) {
      const t0 = Date.now();
      const { data, error } = await A.sb.rpc('poll', { p_since: S.lastBidId });
      if (error) throw error;
      const rtt = Date.now() - t0;
      S.offset = Date.parse(data.now) - (t0 + rtt / 2);
      S.settings = data.settings;
      try { if (data.settings.event_name) localStorage.setItem('aahan-event-name', data.settings.event_name); } catch (e) {}
      if (S.version !== data.settings.items_version) {
        S.version = data.settings.items_version;
        await fetchItems();
        if (!full) return pollOnce(true);
      }
      for (const b of data.bids) {
        if (!S.bids.has(b.id)) { S.bids.set(b.id, b); if (!full) newBids.push(b); }
        if (b.id > S.lastBidId) S.lastBidId = b.id;
      }
      // a deleted bid lowers the max id: reload everything
      if (data.max_bid_id < S.lastBidId) return pollOnce(true);
      if (data.bids.length < 500) break;
    }
    rebuildIndex();
    const changed = !!full || newBids.length > 0 || JSON.stringify(S.settings) !== before;
    return { newBids, full: !!full, changed };
  }

  A.refresh = async (full) => {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const info = await pollOnce(full || !S.loaded);
        S.loaded = true;
        if (!S.online) { S.online = true; info.reconnected = true; }
        emit(info);
      } catch (e) {
        console.warn('poll failed', e);
        if (S.online) { S.online = false; emit({ offline: true }); }
      } finally { inFlight = null; }
    })();
    return inFlight;
  };

  // Poll every `ms` while the page is visible; optionally also listen for live pushes.
  A.start = async ({ intervalMs = 3000, realtime = false } = {}) => {
    await A.refresh(true);
    let timer;
    const loop = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => { if (!document.hidden) await A.refresh(); loop(); }, intervalMs);
    };
    loop();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { A.refresh(); loop(); } });
    window.addEventListener('online', () => A.refresh());
    if (realtime) {
      let pending;
      const kick = () => { clearTimeout(pending); pending = setTimeout(() => A.refresh(), 150); };
      A.sb.channel('auction-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bids' }, kick)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, kick)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, kick)
        .subscribe();
    }
    // tick once a second so countdowns move
    setInterval(() => emit({ tick: true }), 1000);
  };

  A.publicUrl = () => {
    const u = new URL('./', location.href);
    return u.href;
  };

  A.notConfiguredHtml = `<div class="card pad" style="margin:24px">
    <h2 style="margin-top:0">Almost ready</h2>
    <p>This auction site isn't connected to its database yet. Fill in <code>config.js</code> with the Supabase project URL and anon key.</p></div>`;
})();
