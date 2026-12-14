/* Bidder app: browse, join, bid, buy now, my bids, winners. */
(function () {
  const A = window.Auction, S = A.state, $ = A.$, esc = A.esc, money = A.money;
  const KEY = 'aahan-bidder';
  let me = null;               // { token, bidder_no, name }
  let lastPhase = null;
  let route = { name: 'items' };
  let search = '';
  let prevLeader = new Map();  // item_id -> leader (for outbid alerts)
  const FLASH_MS = 6000;
  const flashUntil = new Map(); // item_id -> when its NEW BID highlight ends (Live board)

  try { me = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { me = null; }
  const saveMe = (m) => { me = m; try { m ? localStorage.setItem(KEY, JSON.stringify(m)) : localStorage.removeItem(KEY); } catch (e) {} };
  const myNo = () => (me ? me.bidder_no : null);

  $('#logo').innerHTML = A.logoHtml();

  if (!A.configured) { $('#view').innerHTML = A.notConfiguredHtml; $('#phasebar').textContent = ''; return; }

  // ---------- header ----------
  function renderHeader() {
    $('#meBadge').classList.toggle('hidden', !me);
    $('#joinTop').classList.toggle('hidden', !!me);
    if (me) $('#meNo').textContent = me.bidder_no;
    const s = S.settings;
    if (s) {
      document.title = s.event_name;
      $('#testBanner').classList.toggle('hidden', !s.test_mode);
      const p = A.phase(), bar = $('#phasebar');
      bar.textContent = A.phaseText();
      bar.className = 'phasebar ' + (p === 'open' ? 'open' : p === 'closed' ? 'closed' : '');
    }
    $('#offline').classList.toggle('hidden', S.online);
    // outbid count on My Bids tab
    const n = outbidItems().length;
    const dot = $('#outDot');
    dot.textContent = n; dot.classList.toggle('hidden', !n);
    A.$$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === (route.name === 'item' ? 'items' : route.name)));
  }
  $('#joinTop').onclick = () => openJoin();
  $('#meBadge').onclick = () => showMyNumber();

  const activeItems = () => S.items.filter((i) => i.active);
  const outbidItems = () => (me ? activeItems().filter((i) => A.itemStatus(i, myNo()).key === 'outbid') : []);

  // ---------- routing ----------
  function parseRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const m = h.match(/^item\/(\d+)/);
    if (m) return { name: 'item', id: Number(m[1]) };
    if (h.startsWith('mine')) return { name: 'mine' };
    if (h.startsWith('winners')) return { name: 'winners' };
    if (h.startsWith('board')) return { name: 'board' };
    return { name: 'items' };
  }
  window.addEventListener('hashchange', () => { route = parseRoute(); render(true); window.scrollTo(0, 0); });

  function render(full) {
    renderHeader();
    if (!S.loaded) return;
    if (route.name === 'item') return renderItem(full);
    if (route.name === 'mine') return renderMine();
    if (route.name === 'winners') return renderWinners();
    if (route.name === 'board') return renderBoard();
    return renderItems(full);
  }

  // ---------- items list ----------
  function thumbHtml(item) {
    const src = item.images && item.images[0];
    return src ? `<img class="thumb" src="${esc(src)}" alt="" loading="lazy">` : `<div class="thumb ph">${A.photoIcon}</div>`;
  }
  function chipHtml(st) { return `<span class="chip chip-${st.key}">${esc(st.label)}</span>`; }

  function rowHtml(item) {
    const L = A.live(item), st = A.itemStatus(item, myNo());
    const priceLabel = L.sold ? 'Sold for' : A.phase() === 'closed' && L.count ? 'Winning bid' : L.count ? 'Current bid' : 'Starting bid';
    const price = L.current != null ? L.current : item.starting_bid;
    return `<a class="row" href="#/item/${item.id}">
      ${thumbHtml(item)}
      <div class="row-body">
        <div class="row-title">${esc(item.title)}</div>
        ${A.line(item) ? `<div class="cline">${esc(A.line(item))}</div>` : ''}
        <div class="row-foot">
          <div class="row-price"><small>${priceLabel}</small><b class="num">${money(price)}</b></div>
          <div class="row-chips">${chipHtml(st)}${L.buyNowAvail && A.phase() !== 'closed' ? `<span class="chip chip-buy">Buy now ${money(item.buy_now)}</span>` : ''}</div>
        </div>
      </div></a>`;
  }

  function renderItems(full) {
    const view = $('#view');
    if (full || !$('#itemsList')) {
      view.innerHTML = `
        <div id="joinSlot"></div>
        <div id="alertSlot"></div>
        <label class="search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input class="input" id="q" type="search" placeholder="Search items" autocomplete="off" aria-label="Search items"></label>
        <div class="list" id="itemsList"></div>`;
      const q = $('#q'); q.value = search;
      q.oninput = () => { search = q.value; renderItems(false); };
    }
    $('#joinSlot').innerHTML = me ? '' : `<div class="join-card"><h2>Join to start bidding</h2>
      <p>Enter your name, email and phone once. You'll get a bidder number.</p>
      <button class="btn btn-white btn-block" id="joinBig">Get my bidder number →</button></div>`;
    if (!me) $('#joinBig').onclick = () => openJoin();
    const out = outbidItems();
    $('#alertSlot').innerHTML = out.length
      ? `<a href="#/mine" style="text-decoration:none"><div class="alert alert-red">You've been outbid on ${out.length} item${out.length > 1 ? 's' : ''}. Tap to bid again →</div></a>`
      : A.phase() === 'before' ? `<div class="alert alert-gold">Look around now. Bidding opens ${esc(A.fmtTime(S.settings.open_at, true))}.</div>` : '';
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    // Items bought with Buy Now leave the bidding list while bidding runs (they stay in My Bids, Winners and the Live board).
    const closedNow = A.phase() === 'closed';
    const biddable = activeItems().filter((i) => closedNow || !A.live(i).sold);
    const items = biddable.filter((i) => {
      const hay = `${i.title} ${A.line(i)} ${i.description} ${i.donor}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
    const soldCount = activeItems().length - biddable.length;
    $('#itemsList').innerHTML = (items.length ? items.map(rowHtml).join('')
      : `<div class="empty">${!activeItems().length ? 'Items will appear here soon.' : !biddable.length ? 'Every item has been sold. Thank you!' : 'No items match your search.'}</div>`)
      + (soldCount ? `<div class="tiny muted" style="text-align:center;padding:6px 0 2px">${soldCount} item${soldCount > 1 ? 's' : ''} sold with Buy Now. See <a href="#/winners">Winners</a>.</div>` : '');
  }

  // ---------- item detail ----------
  let bidAmount = null, bidItemId = null;

  function renderItem(full) {
    const item = S.itemsById.get(route.id);
    const view = $('#view');
    if (!item || !item.active) { view.innerHTML = `<a class="back" href="#/">← All items</a><div class="empty">This item isn't available.</div>`; return; }
    if (full || bidItemId !== item.id || !$('#dyn')) {
      bidItemId = item.id; bidAmount = null;
      const imgs = (item.images || []).filter(Boolean);
      view.innerHTML = `
        <a class="back" href="#/">← All items</a>
        <div class="detail">
          <div class="gallery">${imgs.length
            ? `<div class="slides" id="slides">${imgs.map((s) => `<img src="${esc(s)}" alt="${esc(item.title)}">`).join('')}</div>
               ${imgs.length > 1 ? `<div class="dots">${imgs.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}`
            : `<div class="noimg">${A.photoIcon}</div>`}</div>
          <h1>${esc(item.title)}</h1>
          ${A.line(item) ? `<div class="cline">${esc(A.line(item))}</div>` : ''}
          ${item.donor ? `<div class="donor">Donated by ${esc(item.donor)}</div>` : ''}
          <div id="dyn"></div>
          ${item.description ? `<p class="desc">${esc(item.description)}</p>` : ''}
          <div class="history" id="hist"></div>
        </div>`;
      const sl = $('#slides');
      if (sl) sl.addEventListener('scroll', () => {
        const i = Math.round(sl.scrollLeft / sl.clientWidth);
        A.$$('.dots i').forEach((d, j) => d.classList.toggle('on', i === j));
      }, { passive: true });
    }
    renderItemDynamic(item);
  }

  function renderItemDynamic(item) {
    const L = A.live(item), st = A.itemStatus(item, myNo()), p = A.phase();
    const dyn = $('#dyn');
    const canBid = p === 'open' && !L.sold;
    const leading = !!(me && L.count && L.leader === myNo());
    let head = `<div class="bid-now"><div>
        <small>${L.sold ? 'Sold with Buy Now' : p === 'closed' && L.count ? 'Winning bid' : L.count ? 'Current bid' : 'Starting bid'}</small>
        <div class="big num">${money(L.current != null ? L.current : item.starting_bid)}</div>
        <div class="bid-sub">${L.count ? `${L.count} bid${L.count > 1 ? 's' : ''} · leader #${esc(L.leader)}` : 'No bids yet'}</div>
      </div>${chipHtml(st)}</div>`;

    let body = '';
    if (L.sold) body = `<div class="alert ${L.leader === myNo() ? 'alert-green' : 'alert-gold'}" style="margin:14px 0 0">${L.leader === myNo() ? 'You bought this item. Thank you!' : 'This item was sold with Buy Now, so it\'s closed for bidding.'}</div>`;
    else if (p === 'closed') body = `<div class="alert ${L.leader === myNo() && L.count ? 'alert-green' : 'alert-gold'}" style="margin:14px 0 0">${L.leader === myNo() && L.count ? 'You won this item! Please visit the checkout table.' : 'Bidding has closed.'}</div>`;
    else if (p === 'before') body = `<div class="alert alert-gold" style="margin:14px 0 0">Bidding opens ${esc(A.fmtTime(S.settings.open_at, true))}.</div>`;
    else {
      if (bidAmount == null || bidAmount < L.minNext) bidAmount = L.minNext;
      const inc = item.min_increment;
      const quick = [L.minNext, L.minNext + inc, L.minNext + inc * 2];
      body = `
        ${st.key === 'outbid' ? `<div class="alert alert-red" style="margin:14px 0 0">You've been outbid. Bid again to take the lead.</div>` : ''}
        ${leading ? `<div class="alert alert-green" style="margin:14px 0 0">You're the highest bidder at ${money(L.current)}. We'll show it here if someone outbids you.</div>
          <div class="tiny muted" style="margin:12px 2px 0">To be safe, you can raise your own bid${L.buyNowAvail ? ' or buy it now' : ''}:</div>` : ''}
        <div class="quick">${quick.map((v) => `<button type="button" data-v="${v}" class="${v === bidAmount ? 'sel' : ''}">${money(v)}</button>`).join('')}</div>
        <div class="amount">
          <button class="step" type="button" id="minus" aria-label="Lower by ${inc}">−</button>
          <div class="dollar"><input class="input num" id="amt" type="number" inputmode="numeric" pattern="[0-9]*" min="${L.minNext}" step="${inc}" value="${bidAmount}" aria-label="Your bid in dollars"></div>
          <button class="step" type="button" id="plus" aria-label="Raise by ${inc}">+</button>
        </div>
        <div class="tiny muted" style="text-align:center;margin:-2px 0 10px">Minimum bid ${money(L.minNext)} · bids go up in ${money(inc)} steps</div>
        <button class="btn btn-primary btn-block" id="placeBid">${leading ? 'Raise my bid' : 'Place bid'}</button>
        ${L.buyNowAvail ? `<div class="or">or</div><button class="btn btn-gold btn-block" id="buyNow">Buy now for ${money(item.buy_now)}</button>` : ''}`;
    }

    // don't wipe the amount box while someone is typing in it
    const typing = document.activeElement && document.activeElement.id === 'amt';
    if (typing && canBid) {
      const head0 = dyn.querySelector('.bid-now');
      if (head0) head0.outerHTML = head;
      const amt = $('#amt'); amt.min = L.minNext;
    } else {
      dyn.innerHTML = `<div class="bidbox">${head}${body}</div>`;
      wireBid(item);
    }

    const mine = myNo();
    $('#hist').innerHTML = L.count ? `<h3>Bid history</h3>` + L.bids.map((b) =>
      `<div class="hrow ${b.bidder_no === mine ? 'me' : ''}"><span>#${esc(b.bidder_no)}${b.bidder_no === mine ? ' (you)' : ''}${b.is_buy_now ? ' · Buy Now' : ''}</span><span class="num">${money(b.amount)} <span class="muted small">${esc(A.fmtTime(b.created_at))}</span></span></div>`).join('') : '';
  }

  function wireBid(item) {
    const amt = $('#amt'); if (!amt) { const bn = $('#buyNow'); if (bn) bn.onclick = () => confirmBuyNow(item); return; }
    const sync = () => A.$$('.quick button').forEach((b) => b.classList.toggle('sel', Number(b.dataset.v) === bidAmount));
    A.$$('.quick button').forEach((b) => (b.onclick = () => { bidAmount = Number(b.dataset.v); amt.value = bidAmount; sync(); }));
    amt.oninput = () => { bidAmount = Math.floor(Number(amt.value) || 0); sync(); };
    const step = (dir) => {
      const L = A.live(item); const v = Number(amt.value) || L.minNext; const off = A.offStep(item, v);
      bidAmount = Math.max(L.minNext, off ? off[dir > 0 ? 1 : 0] : v + dir * item.min_increment); amt.value = bidAmount; sync();
    };
    $('#minus').onclick = () => step(-1);
    $('#plus').onclick = () => step(1);
    $('#placeBid').onclick = () => confirmBid(item);
    const bn = $('#buyNow'); if (bn) bn.onclick = () => confirmBuyNow(item);
  }

  // ---------- sheets ----------
  function sheet(html, onMount) {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
    onMount && onMount(ov, close);
    return close;
  }

  function needMe(then) { if (me) return then(); openJoin(then); }

  function confirmBid(item) {
    needMe(() => {
      const L = A.live(item);
      const amount = Math.floor(Number($('#amt') && $('#amt').value) || 0);
      if (!amount || amount < L.minNext) { A.toast(`The lowest bid you can place is ${money(L.minNext)}.`, 'err'); return; }
      const off = A.offStep(item, amount);
      if (off) { A.toast(`Bids go up in ${money(item.min_increment)} steps. Try ${money(Math.max(off[0], L.minNext))} or ${money(Math.max(off[1], L.minNext + item.min_increment))}.`, 'err'); return; }
      const raising = !!(L.count && L.leader === me.bidder_no);
      // A bid at or above the Buy Now price: offer Buy Now (win now at the Buy Now price) or bid anyway.
      const overBuy = L.buyNowAvail && amount >= Number(item.buy_now);
      const big = !overBuy && amount >= L.minNext * 3 && amount - L.minNext >= 200;
      const placeBid = async (e, close) => {
        e.target.disabled = true; e.target.textContent = 'Placing bid…';
        const { error } = await A.sb.rpc('place_bid', { p_token: me.token, p_item_id: item.id, p_amount: amount });
        close();
        if (error) { await handleTokenError(error); A.toast(A.errMsg(error), 'err'); }
        else { bidAmount = null; A.toast(`You're the highest bidder at ${money(amount)}!`, 'ok'); }
        await A.refresh();
      };
      if (overBuy) {
        const same = amount === Number(item.buy_now);
        sheet(`<h2>${same ? "That's the Buy Now price" : "That's above the Buy Now price"}</h2>
          <p class="muted" style="margin:0 0 14px">${esc(item.title)}</p>
          <div class="alert alert-gold">You typed ${money(amount)}. This item has a Buy Now price of <b>${money(item.buy_now)}</b>: buy it now and it's yours right away, and bidding ends for everyone.
            ${same ? 'A bid of the same amount could still be outbid.' : `A bid of ${money(amount)} could still be outbid, and you'd pay ${money(amount)} if you win.`}</div>
          <button class="btn btn-gold btn-block" id="buy">Buy now for ${money(item.buy_now)}</button>
          <button class="btn btn-ghost btn-block" id="go" style="margin-top:8px">Bid ${money(amount)} anyway</button>
          <button class="btn btn-ghost btn-block" id="cancel" style="margin-top:8px;border:0">Cancel</button>
          <p class="small muted" style="text-align:center;margin-bottom:0">Bidder #${esc(me.bidder_no)} · Bids and purchases can't be taken back.</p>`, (ov, close) => {
          $('#cancel', ov).onclick = close;
          $('#go', ov).onclick = (e) => placeBid(e, close);
          $('#buy', ov).onclick = async (e) => {
            e.target.disabled = true; e.target.textContent = 'Buying…';
            const { error } = await A.sb.rpc('buy_now', { p_token: me.token, p_item_id: item.id });
            close();
            if (error) { await handleTokenError(error); A.toast(A.errMsg(error), 'err'); }
            else { bidAmount = null; A.toast('It\'s yours! Thank you for your support.', 'ok'); }
            await A.refresh();
          };
        });
        return;
      }
      sheet(`<h2>${raising ? 'Raise your own bid?' : 'Confirm your bid'}</h2>
        <p class="muted" style="margin:0 0 14px">${esc(item.title)}</p>
        <div class="bigno num" style="font-size:44px">${money(amount)}</div>
        ${raising ? `<div class="alert alert-gold">You're already winning at ${money(L.current)}. This raises your own bid to ${money(amount)}, so you'd pay more if you win.</div>` : ''}
        ${big ? `<div class="alert alert-gold">That's a lot more than the minimum of ${money(L.minNext)}. Please double-check.</div>` : ''}
        <p class="small muted" style="text-align:center">Bidder #${esc(me.bidder_no)} · Bids can't be taken back.</p>
        <button class="btn btn-primary btn-block" id="go">${raising ? `Raise my bid to ${money(amount)}` : `Confirm bid of ${money(amount)}`}</button>
        <button class="btn btn-ghost btn-block" id="cancel" style="margin-top:8px">Cancel</button>`, (ov, close) => {
        $('#cancel', ov).onclick = close;
        $('#go', ov).onclick = (e) => placeBid(e, close);
      });
    });
  }

  function confirmBuyNow(item) {
    needMe(() => {
      sheet(`<h2>Buy it now?</h2>
        <p class="muted" style="margin:0 0 14px">${esc(item.title)}</p>
        <div class="bigno num" style="font-size:44px">${money(item.buy_now)}</div>
        <p class="small" style="text-align:center">This ends bidding on this item for everyone, and it's yours.</p>
        <button class="btn btn-gold btn-block" id="go">Buy now for ${money(item.buy_now)}</button>
        <button class="btn btn-ghost btn-block" id="cancel" style="margin-top:8px">Cancel</button>`, (ov, close) => {
        $('#cancel', ov).onclick = close;
        $('#go', ov).onclick = async (e) => {
          e.target.disabled = true; e.target.textContent = 'Buying…';
          const { error } = await A.sb.rpc('buy_now', { p_token: me.token, p_item_id: item.id });
          close();
          if (error) { await handleTokenError(error); A.toast(A.errMsg(error), 'err'); }
          else A.toast('It\'s yours! Thank you for your support.', 'ok');
          await A.refresh();
        };
      });
    });
  }

  async function handleTokenError(error) {
    if (/sign in again/i.test(error.message || '')) { saveMe(null); render(true); }
  }

  function openJoin(then) {
    sheet(`<div id="joinForm">
        <h2>Get your bidder number</h2>
        <p class="muted" style="margin:0 0 16px">No account or password needed.</p>
        <form id="jf" novalidate>
          <label class="field"><span>Full name</span><input class="input" name="name" autocomplete="name" required></label>
          <label class="field"><span>Email</span><input class="input" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" required></label>
          <label class="field"><span>Mobile phone</span><input class="input" name="phone" type="tel" inputmode="tel" autocomplete="tel" required></label>
          <p class="tiny muted" style="margin:-4px 0 14px">We use your email and phone only for this auction.</p>
          <div class="alert alert-red hidden" id="jerr"></div>
          <button class="btn btn-primary btn-block" type="submit">Get my bidder number</button>
        </form>
        <button class="linkbtn" id="toRecover" style="display:block;margin:12px auto 0">Already joined on another phone? Get your number back</button>
      </div>
      <div id="recForm" class="hidden">
        <h2>Get your number back</h2>
        <p class="muted" style="margin:0 0 16px">Use the email you joined with and the last 4 digits of your phone.</p>
        <form id="rf" novalidate>
          <label class="field"><span>Email</span><input class="input" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" required></label>
          <label class="field"><span>Last 4 digits of your phone</span><input class="input num" name="last4" inputmode="numeric" pattern="[0-9]*" maxlength="4" required></label>
          <div class="alert alert-red hidden" id="rerr"></div>
          <button class="btn btn-primary btn-block" type="submit">Find my number</button>
        </form>
        <button class="linkbtn" id="toJoin" style="display:block;margin:12px auto 0">New here? Join instead</button>
      </div>`, (ov, close) => {
      $('#toRecover', ov).onclick = () => { $('#joinForm', ov).classList.add('hidden'); $('#recForm', ov).classList.remove('hidden'); };
      $('#toJoin', ov).onclick = () => { $('#recForm', ov).classList.add('hidden'); $('#joinForm', ov).classList.remove('hidden'); };
      const done = (data) => {
        saveMe({ token: data.token, bidder_no: data.bidder_no, name: data.name });
        close(); render(true); showMyNumber(data.returning, then);
      };
      $('#jf', ov).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target, btn = f.querySelector('button'), err = $('#jerr', ov);
        btn.disabled = true; err.classList.add('hidden');
        const { data, error } = await A.sb.rpc('join_auction', { p_name: f.name.value, p_email: f.email.value, p_phone: f.phone.value });
        btn.disabled = false;
        if (error) { err.textContent = A.errMsg(error); err.classList.remove('hidden'); return; }
        done(data);
      };
      $('#rf', ov).onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target, btn = f.querySelector('button'), err = $('#rerr', ov);
        btn.disabled = true; err.classList.add('hidden');
        const { data, error } = await A.sb.rpc('recover_bidder', { p_email: f.email.value, p_last4: f.last4.value });
        btn.disabled = false;
        if (error) { err.textContent = A.errMsg(error); err.classList.remove('hidden'); return; }
        done(data);
      };
    });
  }

  function showMyNumber(returning, then) {
    if (!me) return openJoin();
    sheet(`<div style="text-align:center">
        <h2>${returning === true ? 'Welcome back' : returning === false ? 'You\'re all set!' : 'Your bidder number'}${me.name ? ', ' + esc(me.name.split(' ')[0]) : ''}</h2>
        <p class="muted" style="margin:0">Your bidder number is</p>
        <div class="bigno num">${esc(me.bidder_no)}</div>
        <p class="small">Please remember it or take a screenshot. You'll need it at checkout.</p>
        <button class="btn btn-primary btn-block" id="ok">${then ? 'Continue' : 'Got it'}</button>
        ${returning === undefined ? `<button class="linkbtn" id="notme" style="display:block;margin:12px auto 0">Not ${esc(me.name)}? Sign out on this phone</button>` : ''}
      </div>`, (ov, close) => {
      $('#ok', ov).onclick = () => { close(); then && then(); };
      const nm = $('#notme', ov);
      if (nm) nm.onclick = () => { saveMe(null); close(); render(true); A.toast('Signed out on this phone.'); };
    });
  }

  // ---------- my bids ----------
  function renderMine() {
    const view = $('#view');
    if (!me) {
      view.innerHTML = `<div class="join-card"><h2>Join to start bidding</h2><p>Items you bid on will show up here.</p>
        <button class="btn btn-white btn-block" id="joinBig">Get my bidder number →</button></div>`;
      $('#joinBig').onclick = () => openJoin();
      return;
    }
    const mine = activeItems().filter((i) => A.live(i).bids.some((b) => b.bidder_no === me.bidder_no));
    const winning = mine.filter((i) => A.live(i).leader === me.bidder_no);
    const total = winning.reduce((s, i) => s + A.live(i).current, 0);
    const closed = A.phase() === 'closed';
    view.innerHTML = `
      <div class="summary">
        <div><b class="num">${mine.length}</b><small>Bid on</small></div>
        <div><b class="num">${winning.length}</b><small>${closed ? 'Won' : 'Winning'}</small></div>
        <div><b class="num">${money(total)}</b><small>${closed ? 'Total due' : 'If you win'}</small></div>
      </div>
      ${closed && winning.length ? `<div class="alert alert-green">Thank you! Please visit the checkout table with bidder #${esc(me.bidder_no)}.</div>` : ''}
      <div class="list">${mine.length ? mine.map(rowHtml).join('') : `<div class="empty">You haven't bid on anything yet.<br><a href="#/">Browse items →</a></div>`}</div>`;
  }

  // ---------- winners ----------
  function renderWinners() {
    const view = $('#view'), closed = A.phase() === 'closed';
    const items = activeItems().filter((i) => closed || A.live(i).sold);
    const rows = items.map((i) => {
      const L = A.live(i), mine = L.leader === myNo() && L.count;
      return `<a class="row" href="#/item/${i.id}" style="${mine ? 'outline:2px solid var(--green)' : ''}">
        ${thumbHtml(i)}<div class="row-body"><div class="row-title">${esc(i.title)}</div>${A.line(i) ? `<div class="cline">${esc(A.line(i))}</div>` : ''}
        <div class="row-foot"><div class="row-price"><small>${L.count ? (L.sold ? 'Sold · Buy Now' : 'Winning bid') : 'No bids'}</small><b class="num">${L.count ? money(L.current) : '—'}</b></div>
        <div class="row-chips">${L.count ? `<span class="chip ${mine ? 'chip-win' : 'chip-sold'}">${mine ? 'You!' : 'Bidder #' + esc(L.leader)}</span>` : ''}</div></div></div></a>`;
    }).join('');
    view.innerHTML = `${closed ? '' : `<div class="alert alert-gold">Final winners appear here when bidding closes at ${esc(A.fmtTime(S.settings.close_at, true))}. Items sold with Buy Now are shown below.</div>`}
      <div class="list">${rows || `<div class="empty">${closed ? 'No items.' : 'Nothing sold yet.'}</div>`}</div>`;
  }

  // ---------- live board (same view as the stage screen, inside the app) ----------
  function renderBoard() {
    const items = activeItems(), p = A.phase(), mine = myNo(), now = Date.now();
    const total = items.reduce((s, i) => { const L = A.live(i); return s + (L.count ? L.current : 0); }, 0);
    const cards = items.map((i) => {
      const L = A.live(i), st = A.itemStatus(i, mine);
      const flashing = !L.sold && (flashUntil.get(i.id) || 0) > now;
      const line = L.sold ? `Bought by #${esc(L.leader)} for ${money(L.current)}`
        : L.count ? `${p === 'closed' ? 'Won by' : 'Leader'} #${esc(L.leader)} · ${L.count} bid${L.count > 1 ? 's' : ''}` : 'Starting bid';
      return `<a class="row bcard ${L.sold ? 'sold' : ''} ${flashing ? 'newbid' : ''}" href="#/item/${i.id}">
        ${flashing ? '<span class="nb">NEW BID</span>' : ''}
        ${thumbHtml(i)}
        <div class="row-body"><div class="row-title">${esc(i.title)}</div>${A.line(i) ? `<div class="cline">${esc(A.line(i))}</div>` : ''}
          <div class="row-foot"><div class="row-price"><b class="num">${money(L.current != null ? L.current : i.starting_bid)}</b><small style="text-transform:none;letter-spacing:0;font-size:12.5px">${line}</small></div>
          ${L.sold ? '' : `<div class="row-chips">${chipHtml(st)}</div>`}</div></div>
        ${L.sold ? '<span class="stamp">SOLD</span>' : ''}</a>`;
    }).join('');
    const recent = Array.from(S.bids.values()).sort((a, b) => b.id - a.id).slice(0, 10).map((b) => {
      const it = S.itemsById.get(b.item_id);
      return `<div class="f"><span><b>#${esc(b.bidder_no)}</b> ${b.is_buy_now ? 'bought' : 'on'} ${esc(it ? it.title : '')}</span><span class="num">${money(b.amount)} · ${esc(A.fmtTime(b.created_at))}</span></div>`;
    }).join('');
    $('#view').innerHTML = `<div class="total-card"><small>Total Raised</small><b>${money(total)}</b></div>
      <div class="list">${cards || '<div class="empty">Items will appear here soon.</div>'}</div>
      <div class="sect">Latest bids</div><div class="feed">${recent || '<div class="muted small" style="padding:8px 2px">No bids yet.</div>'}</div>`;
  }

  // ---------- outbid alerts ----------
  function checkOutbid(info) {
    if (!me) return;
    for (const item of activeItems()) {
      const L = A.live(item);
      const was = prevLeader.get(item.id);
      if (!info.full && was === me.bidder_no && L.leader !== me.bidder_no && L.leader != null) {
        A.toast(`You've been outbid on ${item.title}`, 'err');
        if (navigator.vibrate) try { navigator.vibrate(200); } catch (e) {}
      }
      prevLeader.set(item.id, L.leader);
    }
  }

  // ---------- start ----------
  A.onChange((info) => {
    if (info.tick) {
      const p = A.phase();
      if (p !== lastPhase) { lastPhase = p; render(false); } else renderHeader();
      // end NEW BID highlights on the Live board
      if (route.name === 'board') {
        let ended = false; const now = Date.now();
        for (const [id, until] of flashUntil) if (until <= now) { flashUntil.delete(id); ended = true; }
        if (ended) renderBoard();
      }
      return;
    }
    lastPhase = A.phase();
    if (!info.changed && !info.offline && !info.reconnected) return;
    if (!info.full) for (const b of info.newBids || []) flashUntil.set(b.item_id, Date.now() + FLASH_MS);
    checkOutbid(info);
    render(false);
  });

  route = parseRoute();
  (async () => {
    if (me) {
      const { data, error } = await A.sb.rpc('whoami', { p_token: me.token });
      if (!error && !data) saveMe(null); // erased (e.g. after a test reset)
      else if (data) saveMe({ ...me, bidder_no: data.bidder_no, name: data.name });
    }
    await A.start({ intervalMs: 3000 });
    if (!S.loaded) $('#view').innerHTML = `<div class="empty">Can't reach the auction right now. Check your connection. We'll keep trying.</div>`;
    render(true);
  })();
})();
