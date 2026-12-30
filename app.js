// Menü ve siparişler sunucudaki veritabanında tutulur; bu dosya yalnızca ekranı yönetir.
const NAME_KEY = 'musteri_adi';
const SHOP_POLL_MS = 5000;
const SHOP_POLL_HIDDEN_MS = 15000;
const CUSTOMER_POLL_MS = 10000;
const MENU_REFRESH_MS = 60000;

let menuItems = [];
let categories = [];
let menuState = 'loading'; // loading | ready | error
let myOrders = [];
let shopOrders = [];
let cart = [];
let pendingOrderId = null; // Bağlantı koparsa aynı sipariş iki kez kaydedilmesin diye korunur.

let isShop = false;
let currentTab = 'customer';
let selectedCategory = 'Tümü';
let kitchenFilter = 'all';
let soundEnabled = true;

let toastTimer = null;
let bannerTimer = null;

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    throw new Error('Bağlantı kurulamadı. İnternetinizi kontrol edip tekrar deneyin.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const fallback = res.status === 429 ? 'Çok fazla deneme yapıldı. Bir dakika sonra tekrar deneyin.' : 'Bir sorun oluştu. Tekrar deneyin.';
    const err = new Error(data.error || fallback);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function escapeHTML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatCurrency(val) {
  return Number(val || 0).toLocaleString('tr-TR') + ' ₺';
}

function formatTime(ms) {
  try {
    return new Date(ms).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  } catch (e) {
    return '';
  }
}

let audioCtx = null;

function playChime(type) {
  if (!soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    audioCtx = audioCtx || new AudioCtx();
    const ctx = audioCtx;
    if (ctx.state === 'suspended') ctx.resume();
    const now = ctx.currentTime;
    const tone = (freq, start, dur) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.1, now + start);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur);
    };
    if (type === 'new') {
      tone(587.33, 0, 0.18);
      tone(880, 0.14, 0.3);
    } else {
      tone(523.25, 0, 0.14);
      tone(659.25, 0.12, 0.14);
      tone(783.99, 0.24, 0.3);
    }
  } catch (e) {}
}

function toggleSound() {
  soundEnabled = !soundEnabled;
  const btn = document.getElementById('sound-btn');
  btn.innerHTML = soundEnabled ? '🔊<span class="hidden sm:inline"> Ses Açık</span>' : '🔇<span class="hidden sm:inline"> Sessiz</span>';
  btn.setAttribute('aria-label', soundEnabled ? 'Sesi kapat' : 'Sesi aç');
  if (soundEnabled) playChime('ok');
}

function showToast(msg, icon) {
  const toast = document.getElementById('toast');
  document.getElementById('toast-msg').textContent = msg;
  document.getElementById('toast-icon').textContent = icon || '✅';
  toast.classList.remove('translate-y-24', 'opacity-0');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('translate-y-24', 'opacity-0');
  }, 2800);
}

function showBanner(msg, icon, colorClass) {
  const banner = document.getElementById('live-banner');
  banner.className = colorClass + ' text-white px-4 py-3 shadow-md sticky top-0 z-40 lg:top-[70px] lg:z-20';
  document.getElementById('live-banner-icon').textContent = icon || '🎉';
  document.getElementById('live-banner-text').textContent = msg;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    banner.classList.add('hidden');
  }, 6500);
}

function hideBanner() {
  document.getElementById('live-banner').classList.add('hidden');
}

// Sekme Değiştirme
function switchTab(tab) {
  currentTab = tab;
  const base = 'flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer relative ';
  const on = base + 'bg-indigo-600 text-white shadow-sm';
  const off = base + 'text-slate-300 hover:text-white';
  const isCustomer = tab === 'customer';

  document.getElementById('tab-customer').className = isCustomer ? on : off;
  document.getElementById('tab-kitchen').className = isCustomer ? off : on;
  document.getElementById('view-customer').classList.toggle('hidden', !isCustomer);
  document.getElementById('view-login').classList.toggle('hidden', isCustomer || isShop);
  document.getElementById('view-kitchen').classList.toggle('hidden', isCustomer || !isShop);
  if (isCustomer) document.getElementById('customer-alert-dot').classList.add('hidden');

  // #dukkan adresi yer imlerine eklenebilir, doğrudan paneli açar.
  history.replaceState(null, '', isCustomer ? location.pathname : '#dukkan');
  renderCart();
  if (!isCustomer) {
    if (isShop) renderKitchenPanel();
    else document.getElementById('shop-password').focus();
  }
}

// Dükkan Oturumu
function setShop(value) {
  isShop = value;
  const menuBtn = document.getElementById('menu-edit-btn');
  menuBtn.classList.toggle('hidden', !value);
  menuBtn.classList.toggle('flex', value);
  document.getElementById('logout-btn').classList.toggle('hidden', !value);
  if (!value) {
    shopOrders = [];
    shopLoaded = false;
    closeMenuModal();
    closeCopyModal();
    document.getElementById('kitchen-pending-badge').classList.add('hidden');
  }
  switchTab(currentTab);
}

async function loginShop(event) {
  event.preventDefault();
  const input = document.getElementById('shop-password');
  const btn = document.getElementById('login-btn');
  const error = document.getElementById('login-error');
  error.classList.add('hidden');
  btn.disabled = true;
  try {
    await api('/api/shop/login', { method: 'POST', body: { password: input.value } });
    input.value = '';
    setShop(true);
    await pollShop();
  } catch (e) {
    error.textContent = e.message;
    error.classList.remove('hidden');
    input.select();
  } finally {
    btn.disabled = false;
  }
}

async function logoutShop() {
  try {
    await api('/api/shop/session', { method: 'DELETE' });
    setShop(false);
    showToast('Dükkan oturumu kapatıldı', '👋');
  } catch (e) {
    showToast(e.message, '⚠️');
  }
}

// Dükkan isteklerinde oturum düşmüşse giriş ekranına döner.
function handleShopError(e) {
  if (e.status === 401 && isShop) setShop(false);
  showToast(e.message, '⚠️');
}

// Kategori Filtrelerini Oluştur
function renderCategoryFilters() {
  const container = document.getElementById('category-filters');
  const cats = ['Tümü'];
  menuItems.forEach(item => {
    if (item.category && !cats.includes(item.category)) {
      cats.push(item.category);
    }
  });

  container.innerHTML = cats.map(cat => {
    const active = cat === selectedCategory;
    const cls = active
      ? 'bg-slate-900 text-white border-slate-900'
      : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200';
    return `<button type="button" onclick="setCategory('${escapeHTML(cat)}')" class="px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${cls}">${escapeHTML(cat)}</button>`;
  }).join('');
}

function setCategory(cat) {
  selectedCategory = cat;
  renderCategoryFilters();
  renderCustomerMenu();
}

// Kompakt Menü Kartları (+ Ekle butonu fiyatın altında)
function renderCustomerMenu() {
  const grid = document.getElementById('customer-menu-grid');
  if (menuState !== 'ready') {
    grid.innerHTML = `<div class="col-span-full bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">${menuState === 'loading' ? 'Menü yükleniyor...' : 'Menü yüklenemedi. <button type="button" onclick="loadMenu()" class="font-semibold text-indigo-700 underline cursor-pointer">Tekrar dene</button>'}</div>`;
    return;
  }
  const q = (document.getElementById('menu-search').value || '').trim().toLocaleLowerCase('tr-TR');

  const filtered = menuItems.filter(item => {
    const matchCat = selectedCategory === 'Tümü' || item.category === selectedCategory;
    const matchQ = !q || item.name.toLocaleLowerCase('tr-TR').includes(q) || (item.category || '').toLocaleLowerCase('tr-TR').includes(q);
    return matchCat && matchQ;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="col-span-full bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-400">${menuItems.length ? 'Aramanıza uygun ürün bulunamadı.' : 'Menüde henüz ürün yok.'}</div>`;
    return;
  }

  grid.innerHTML = filtered.map(item => {
    const inCart = cart.find(c => c.menuId === item.id);
    const qty = inCart ? inCart.qty : 0;
    const actionHTML = qty > 0
      ? `<div class="w-full flex items-center justify-between bg-indigo-50 border border-indigo-200 rounded-lg p-0.5">
           <button type="button" onclick="updateCartQty('${escapeHTML(item.id)}', -1)" aria-label="Azalt" class="w-8 h-8 bg-white rounded text-slate-700 hover:text-rose-600 font-bold text-xs shadow-sm cursor-pointer">-</button>
           <span class="text-xs font-extrabold text-indigo-700">${qty}</span>
           <button type="button" onclick="updateCartQty('${escapeHTML(item.id)}', 1)" aria-label="Artır" class="w-8 h-8 bg-white rounded text-slate-700 hover:text-emerald-600 font-bold text-xs shadow-sm cursor-pointer">+</button>
         </div>`
      : `<button type="button" onclick="addToCart('${escapeHTML(item.id)}')" class="w-full py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold rounded-lg transition cursor-pointer">+ Ekle</button>`;

    return `
      <div class="bg-white rounded-xl border ${qty > 0 ? 'border-indigo-300 ring-1 ring-indigo-100' : 'border-slate-200'} p-2.5 shadow-sm flex flex-col justify-between gap-2 transition hover:border-indigo-300">
        <div>
          <div class="text-[10px] font-medium text-slate-400 truncate">${escapeHTML(item.category)}</div>
          <div class="text-xs font-bold text-slate-900 leading-snug mt-0.5 line-clamp-2">${escapeHTML(item.name)}</div>
        </div>
        <div class="space-y-1.5 pt-1">
          <div class="text-xs font-extrabold text-emerald-600">${formatCurrency(item.price)}</div>
          ${actionHTML}
        </div>
      </div>
    `;
  }).join('');
}

// Müşteri Ekranındaki "Siparişlerim": bu cihazdan verilen siparişler, isme göre gruplanmış
function renderCustomerOrders() {
  const container = document.getElementById('customer-orders-list');
  const list = myOrders;
  document.getElementById('customer-orders-badge').textContent = `${list.length} sipariş`;

  if (list.length === 0) {
    container.innerHTML = `<div class="py-6 text-center text-xs text-slate-500">Bu cihazdan henüz sipariş verilmedi. Sipariş verdiğinizde durumu burada görünür.</div>`;
    return;
  }

  // Aynı isme ait birden fazla siparişi tek kartta grupla
  const groups = new Map();
  list.forEach(o => {
    const displayName = (o.customerName || 'İsimsiz').trim();
    const key = displayName.toLocaleLowerCase('tr-TR');
    if (!groups.has(key)) {
      groups.set(key, { name: displayName, orders: [], total: 0 });
    }
    const g = groups.get(key);
    g.orders.push(o);
    if (o.status !== 'cancelled') g.total += Number(o.total || 0);
  });

  container.innerHTML = Array.from(groups.values()).map(group => {
    const hasPending = group.orders.some(o => o.status === 'pending');
    const rowsHTML = group.orders.map(o => {
      const st = getStatusBadge(o.status);
      const itemsStr = o.items.map(i => `${i.qty}x ${escapeHTML(i.name)}`).join(', ');
      return `
        <div class="pt-2.5 mt-2.5 border-t border-slate-100 first:pt-0 first:mt-0 first:border-t-0 space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-400">Saat: ${formatTime(o.createdAtMs)}</span>
            <span class="font-bold text-xs text-slate-800">${formatCurrency(o.total)}</span>
          </div>
          <div class="text-xs text-slate-600">${itemsStr}</div>
          ${o.note ? `<div class="text-[11px] text-amber-800 bg-amber-50 px-2 py-1 rounded-md">📝 ${escapeHTML(o.note)}</div>` : ''}
          <div>
            <span class="inline-block px-2 py-0.5 text-[10px] font-bold rounded-full border ${st.cls}">${st.text}</span>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="rounded-xl border ${hasPending ? 'border-amber-300' : 'border-slate-200'} bg-white overflow-hidden shadow-sm">
        <div class="px-3 py-2 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="font-bold text-xs truncate">${escapeHTML(group.name)}</div>
            <div class="text-[10px] text-slate-300">${group.orders.length} sipariş</div>
          </div>
          <div class="text-right shrink-0">
            <span class="block text-[9px] uppercase text-slate-400 leading-none">Toplam</span>
            <span class="font-extrabold text-xs text-emerald-400">${formatCurrency(group.total)}</span>
          </div>
        </div>
        <div class="p-3">${rowsHTML}</div>
      </div>
    `;
  }).join('');
}

// Sepet İşlemleri
function addToCart(menuId) {
  const item = menuItems.find(m => m.id === menuId);
  if (!item) return;
  const existing = cart.find(c => c.menuId === menuId);
  pendingOrderId = null;
  if (existing) existing.qty = Math.min(existing.qty + 1, 50);
  else cart.push({ menuId: item.id, name: item.name, price: item.price, qty: 1 });
  renderCustomerMenu();
  renderCart();
}

function updateCartQty(menuId, delta) {
  const idx = cart.findIndex(c => c.menuId === menuId);
  if (idx === -1) return;
  cart[idx].qty = Math.min(cart[idx].qty + delta, 50);
  pendingOrderId = null;
  if (cart[idx].qty <= 0) cart.splice(idx, 1);
  renderCustomerMenu();
  renderCart();
}

// Kuruş üzerinden toplanır; sunucudaki hesapla birebir aynı olmalıdır.
function cartTotal() {
  return cart.reduce((s, i) => s + Math.round(i.price * 100) * i.qty, 0) / 100;
}

function goToCart() {
  document.getElementById('cart-card').scrollIntoView({ behavior: 'smooth' });
}

function renderCart() {
  const container = document.getElementById('cart-items-list');
  const totalQty = cart.reduce((s, i) => s + i.qty, 0);
  const totalPrice = cartTotal();
  const bar = document.getElementById('mobile-cart-bar');
  const showBar = totalQty > 0 && currentTab === 'customer';
  bar.classList.toggle('hidden', !showBar);
  bar.classList.toggle('flex', showBar);
  document.getElementById('mobile-cart-text').textContent = `🛍️ ${totalQty} ürün · ${formatCurrency(totalPrice)}`;

  document.getElementById('cart-count-badge').textContent = `${totalQty} ürün`;
  document.getElementById('cart-total-amount').textContent = formatCurrency(totalPrice);

  if (cart.length === 0) {
    container.innerHTML = `<div class="py-6 text-center text-xs text-slate-500">Sepetiniz boş. Menüden ürün ekleyin.</div>`;
    return;
  }

  container.innerHTML = cart.map(item => `
    <div class="py-2.5 flex items-center justify-between gap-2 text-xs">
      <div class="min-w-0 flex-1">
        <div class="font-semibold text-slate-800 truncate">${escapeHTML(item.name)}</div>
        <div class="text-slate-400">${formatCurrency(item.price)} / adet</div>
      </div>
      <div class="flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
        <button type="button" onclick="updateCartQty('${escapeHTML(item.menuId)}', -1)" aria-label="Azalt" class="w-8 h-8 bg-white rounded text-slate-700 hover:text-rose-600 font-bold shadow-sm cursor-pointer">-</button>
        <span class="w-5 text-center font-bold">${item.qty}</span>
        <button type="button" onclick="updateCartQty('${escapeHTML(item.menuId)}', 1)" aria-label="Artır" class="w-8 h-8 bg-white rounded text-slate-700 hover:text-emerald-600 font-bold shadow-sm cursor-pointer">+</button>
      </div>
      <div class="w-16 text-right font-bold text-slate-900">${formatCurrency(item.price * item.qty)}</div>
    </div>
  `).join('');
}

// Siparişi Gönder
async function submitOrder() {
  const nameInput = document.getElementById('customer-name');
  const noteInput = document.getElementById('customer-note');
  const btn = document.getElementById('submit-order-btn');
  const customerName = nameInput.value.trim();
  if (btn.disabled) return;

  if (!customerName) {
    nameInput.scrollIntoView({ block: 'center' });
    nameInput.focus({ preventScroll: true });
    showToast('Lütfen sipariş veren kişinin adını yazın', '⚠️');
    return;
  }
  if (cart.length === 0) {
    showToast('Lütfen sepete en az 1 ürün ekleyin', '⚠️');
    return;
  }

  btn.disabled = true;
  pendingOrderId = pendingOrderId || crypto.randomUUID();
  try {
    const { order } = await api('/api/orders', {
      method: 'POST',
      body: {
        id: pendingOrderId,
        customerName,
        note: noteInput.value.trim(),
        items: cart.map(i => ({ menuId: i.menuId, qty: i.qty })),
        expectedTotal: cartTotal()
      }
    });
    customerVersion++;
    myOrders = [order, ...myOrders.filter(o => o.id !== order.id)];
    cart = [];
    pendingOrderId = null;
    noteInput.value = '';
    try { localStorage.setItem(NAME_KEY, customerName); } catch (e) {}
    renderAll();
    playChime('ok');
    showToast('Siparişiniz dükkana iletildi!', '🚀');
    showBanner(`Siparişiniz alındı: ${customerName} (${formatCurrency(order.total)}). Dükkanın onayı bekleniyor.`, '🔔', 'bg-amber-700');
    if (isShop) pollShop();
  } catch (e) {
    if (e.status === 409 && e.data.menu) applyMenu(e.data.menu);
    showToast(e.message, '⚠️');
  } finally {
    btn.disabled = false;
  }
}

// Durum Etiketi Yardımcıları
function getStatusBadge(status) {
  switch (status) {
    case 'pending':
      return { text: '⏳ Onay Bekliyor', cls: 'bg-amber-100 text-amber-800 border-amber-200', border: 'border-amber-300 animate-pending' };
    case 'approved':
      return { text: '🔥 Hazırlanıyor', cls: 'bg-indigo-100 text-indigo-800 border-indigo-200', border: 'border-indigo-300' };
    case 'ready':
      return { text: '✅ Hazır / Teslim Edildi', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200', border: 'border-emerald-300' };
    case 'cancelled':
      return { text: '❌ İptal', cls: 'bg-rose-100 text-rose-800 border-rose-200', border: 'border-rose-200 opacity-75' };
    default:
      return { text: 'Bekliyor', cls: 'bg-slate-100 text-slate-700 border-slate-200', border: 'border-slate-200' };
  }
}

// Dükkan / Mutfak Filtresi
function setKitchenFilter(f) {
  kitchenFilter = f;
  ['all', 'pending', 'approved', 'ready'].forEach(key => {
    const btn = document.getElementById('kfilter-' + key);
    if (key === f) {
      btn.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white cursor-pointer';
    } else {
      btn.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer';
    }
  });
  renderKitchenPanel();
}

// Sipariş Durum Güncelleme
async function updateOrderStatus(orderId, newStatus) {
  if (newStatus === 'cancelled' && !confirm('Bu sipariş iptal edilsin mi?')) return;
  shopVersion++;
  try {
    const { order } = await api(`/api/shop/orders/${orderId}`, { method: 'PATCH', body: { status: newStatus } });
    shopOrders = shopOrders.map(o => (o.id === order.id ? order : o));
    renderKitchenPanel();
    if (newStatus === 'approved') {
      playChime('ok');
      showToast(`${order.customerName} siparişi onaylandı`, '✅');
    } else if (newStatus === 'ready') {
      playChime('ok');
      showToast(`${order.customerName} siparişi hazır!`, '🍽️');
    } else {
      showToast('Sipariş iptal edildi', '❌');
    }
  } catch (e) {
    handleShopError(e);
    if (e.status === 409) pollShop();
  } finally {
    shopVersion++;
  }
}

async function removeOrders(ids, message, icon) {
  shopVersion++;
  try {
    await api('/api/shop/orders', { method: 'DELETE', body: { ids } });
    shopOrders = shopOrders.filter(o => !ids.includes(o.id));
    renderKitchenPanel();
    showToast(message, icon);
  } catch (e) {
    handleShopError(e);
  } finally {
    shopVersion++;
  }
}

function deleteOrder(orderId) {
  if (confirm('Bu sipariş kalıcı olarak silinsin mi?')) removeOrders([orderId], 'Sipariş silindi', '🗑️');
}

function clearAllOrders() {
  if (shopOrders.length === 0) return;
  const ids = shopOrders.map(o => o.id);
  if (confirm(`Ekrandaki ${ids.length} siparişin tamamı kalıcı olarak silinsin mi?`)) {
    removeOrders(ids, 'Siparişler temizlendi', '🧹');
  }
}

// Dükkan / Mutfak Paneli Render (İsme Göre Gruplanmış)
function renderKitchenPanel() {
  const pendingCount = shopOrders.filter(o => o.status === 'pending').length;
  const approvedCount = shopOrders.filter(o => o.status === 'approved').length;
  const readyCount = shopOrders.filter(o => o.status === 'ready').length;
  const totalAmount = shopOrders
    .filter(o => o.status !== 'cancelled')
    .reduce((s, o) => s + Number(o.total || 0), 0);

  document.getElementById('kpi-pending').textContent = pendingCount;
  document.getElementById('kpi-approved').textContent = approvedCount;
  document.getElementById('kpi-ready').textContent = readyCount;
  document.getElementById('kpi-total').textContent = formatCurrency(totalAmount);

  const badge = document.getElementById('kitchen-pending-badge');
  if (pendingCount > 0) {
    badge.textContent = pendingCount;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  const listEl = document.getElementById('kitchen-orders-list');
  const filtered = kitchenFilter === 'all' ? shopOrders : shopOrders.filter(o => o.status === kitchenFilter);

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-400">Bu filtrede sipariş bulunmuyor.</div>`;
  } else {
    const groups = new Map();
    filtered.forEach(o => {
      const name = (o.customerName || 'İsimsiz').trim();
      const key = name.toLocaleLowerCase('tr-TR');
      if (!groups.has(key)) groups.set(key, { name, orders: [], total: 0 });
      const g = groups.get(key);
      g.orders.push(o);
      if (o.status !== 'cancelled') g.total += Number(o.total || 0);
    });

    listEl.innerHTML = Array.from(groups.values()).map(group => {
      const hasPending = group.orders.some(o => o.status === 'pending');
      const rowsHTML = group.orders.map(o => {
        const st = getStatusBadge(o.status);
        const itemsHTML = o.items.map(i => `
          <div class="flex items-center justify-between text-sm py-1">
            <span><span class="font-extrabold text-indigo-600 mr-1.5">${i.qty}x</span>${escapeHTML(i.name)}</span>
            <span class="font-semibold text-slate-700">${formatCurrency(i.price * i.qty)}</span>
          </div>
        `).join('');

        return `
          <div class="p-4 border-t border-slate-100 first:border-t-0 space-y-2.5 bg-white">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs text-slate-400">Saat: ${formatTime(o.createdAtMs)}</span>
              <div class="flex items-center gap-2">
                <span class="px-2.5 py-0.5 text-xs font-bold rounded-full border ${st.cls}">${st.text}</span>
                <span class="text-sm font-extrabold text-slate-900">${formatCurrency(o.total)}</span>
              </div>
            </div>
            <div class="divide-y divide-slate-100">${itemsHTML}</div>
            ${o.note ? `<div class="text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg"><strong>Not:</strong> ${escapeHTML(o.note)}</div>` : ''}
            <div class="pt-1 flex flex-wrap gap-2">
              ${o.status === 'pending' ? `<button type="button" onclick="updateOrderStatus('${escapeHTML(o.id)}', 'approved')" class="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer">✅ Onayla</button>` : ''}
              ${o.status === 'approved' ? `<button type="button" onclick="updateOrderStatus('${escapeHTML(o.id)}', 'ready')" class="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer">🍽️ Hazır</button>` : ''}
              ${o.status !== 'cancelled' && o.status !== 'ready' ? `<button type="button" onclick="updateOrderStatus('${escapeHTML(o.id)}', 'cancelled')" class="px-3.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-xl border border-rose-200 transition cursor-pointer">❌ İptal</button>` : ''}
              <button type="button" onclick="deleteOrder('${escapeHTML(o.id)}')" class="ml-auto px-3 py-1.5 bg-slate-100 hover:bg-rose-100 text-slate-600 hover:text-rose-700 text-xs font-semibold rounded-xl transition cursor-pointer">🗑️ Sil</button>
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="bg-white rounded-2xl border ${hasPending ? 'border-amber-300' : 'border-slate-200'} shadow-sm overflow-hidden">
          <div class="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
            <div class="flex items-center gap-3">
              <div class="w-9 h-9 rounded-full bg-amber-500 text-slate-950 font-extrabold flex items-center justify-center text-sm">${escapeHTML(group.name.charAt(0).toUpperCase())}</div>
              <div>
                <h3 class="font-bold text-base leading-tight">${escapeHTML(group.name)}</h3>
                <span class="text-xs text-slate-300">${group.orders.length} sipariş</span>
              </div>
            </div>
            <div class="text-right">
              <span class="block text-[10px] uppercase text-slate-400">Kişi Toplamı</span>
              <span class="text-base font-extrabold text-emerald-400">${formatCurrency(group.total)}</span>
            </div>
          </div>
          <div>${rowsHTML}</div>
        </div>
      `;
    }).join('');
  }

  // Toplu Mutfak Özeti (pending + approved)
  const agg = {};
  let totalQty = 0;
  shopOrders
    .filter(o => o.status === 'pending' || o.status === 'approved')
    .forEach(o => {
      o.items.forEach(i => {
        if (!agg[i.name]) agg[i.name] = 0;
        agg[i.name] += Number(i.qty || 0);
        totalQty += Number(i.qty || 0);
      });
    });

  const aggEntries = Object.entries(agg).sort((a, b) => b[1] - a[1]);
  document.getElementById('kitchen-agg-badge').textContent = `${aggEntries.length} çeşit`;
  document.getElementById('kitchen-agg-qty').textContent = `${totalQty} adet`;

  const aggEl = document.getElementById('kitchen-agg-list');
  if (aggEntries.length === 0) {
    aggEl.innerHTML = `<div class="py-6 text-center text-xs text-slate-400">Aktif hazırlanacak ürün yok.</div>`;
  } else {
    aggEl.innerHTML = aggEntries.map(([name, qty]) => `
      <div class="py-2 flex items-center justify-between text-sm">
        <span class="font-medium text-slate-800">${escapeHTML(name)}</span>
        <span class="px-2.5 py-0.5 bg-indigo-100 text-indigo-800 font-extrabold rounded-lg text-xs">${qty}x</span>
      </div>
    `).join('');
  }
}

// Kişi Listesini Kopyala (SADECE İsim: 1x Ürün Adı, 2x Ürün Adı)
async function copyPersonListOnly() {
  const active = shopOrders.filter(o => o.status !== 'cancelled');
  if (active.length === 0) {
    showToast('Kopyalanacak sipariş bulunmuyor', '⚠️');
    return;
  }

  const map = new Map();
  active.forEach(o => {
    const displayName = (o.customerName || 'İsimsiz').trim();
    const key = displayName.toLocaleLowerCase('tr-TR');
    if (!map.has(key)) map.set(key, { name: displayName, items: new Map() });
    const entry = map.get(key);
    o.items.forEach(i => {
      entry.items.set(i.name, (entry.items.get(i.name) || 0) + Number(i.qty || 0));
    });
  });

  const plainText = Array.from(map.values()).map(p => {
    const itemsStr = Array.from(p.items.entries()).map(([n, q]) => `${q}x ${n}`).join(', ');
    return `${p.name}: ${itemsStr}`;
  }).join('\n');

  let copied = false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(plainText);
      copied = true;
    } catch (e) {}
  }

  if (!copied) {
    const temp = document.createElement('textarea');
    temp.value = plainText;
    temp.style.position = 'fixed';
    temp.style.left = '-9999px';
    document.body.appendChild(temp);
    temp.select();
    try { copied = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(temp);
  }

  const modal = document.getElementById('copy-modal');
  const hint = document.getElementById('copy-modal-hint');
  const textarea = document.getElementById('copy-modal-textarea');
  textarea.value = plainText;

  if (copied) {
    hint.className = 'text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg font-medium';
    hint.textContent = '✅ Kişi listesi panoya kopyalandı!';
    showToast('Kişi listesi kopyalandı!', '📋');
  } else {
    hint.className = 'text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg font-medium';
    hint.textContent = '⚠️ Otomatik kopyalama kısıtlandı. Aşağıdan Ctrl+C ile kopyalayabilirsiniz:';
  }

  modal.classList.remove('hidden');
  modal.classList.add('flex');
  setTimeout(() => { textarea.focus(); textarea.select(); }, 50);
}

function manualCopyTextarea() {
  const textarea = document.getElementById('copy-modal-textarea');
  textarea.focus();
  textarea.select();
  try {
    document.execCommand('copy');
    showToast('Metin kopyalandı!', '✅');
  } catch (e) {}
}

function closeCopyModal() {
  const modal = document.getElementById('copy-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

// Menü & Fiyatlar Modalı
function openMenuModal() {
  renderMenuEditor();
  const modal = document.getElementById('menu-modal');
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

function closeMenuModal() {
  const modal = document.getElementById('menu-modal');
  modal.classList.add('hidden');
  modal.classList.remove('flex');
}

function renderMenuEditor() {
  const container = document.getElementById('menu-editor-list');
  container.innerHTML = menuItems.map(item => `
    <div class="flex items-center justify-between gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200">
      <div class="min-w-0 flex-1">
        <div class="text-sm font-semibold text-slate-800 truncate">${escapeHTML(item.name)}</div>
        <div class="text-xs text-slate-500">${escapeHTML(item.category)}</div>
      </div>
      <div class="flex items-center gap-2">
        <div class="flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
          <input
            type="number"
            value="${item.price}"
            min="1"
            aria-label="${escapeHTML(item.name)} fiyatı (₺)"
            onchange="updateMenuPrice('${escapeHTML(item.id)}', this.value)"
            class="w-20 px-2 py-1 text-sm font-bold text-right focus:outline-none"
          />
          <span class="px-2 text-xs text-slate-500 bg-slate-100 py-1.5">₺</span>
        </div>
        <button type="button" aria-label="${escapeHTML(item.name)} ürününü sil" onclick="deleteMenuItem('${escapeHTML(item.id)}')" class="p-1.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer">✕</button>
      </div>
    </div>
  `).join('');
}

// Menü değişikliği sunucuya yazılır, dönen güncel menü ekrana uygulanır.
async function changeMenu(path, options, message, icon) {
  try {
    applyMenu(await api(path, options));
    showToast(message, icon);
    return true;
  } catch (e) {
    handleShopError(e);
    return false;
  } finally {
    renderMenuEditor();
  }
}

function updateMenuPrice(id, val) {
  const item = menuItems.find(m => m.id === id);
  if (item) changeMenu(`/api/menu/${id}`, { method: 'PATCH', body: { price: parseFloat(val) } }, `${item.name} fiyatı güncellendi`);
}

async function addMenuItem() {
  const nEl = document.getElementById('new-menu-name');
  const pEl = document.getElementById('new-menu-price');
  const name = nEl.value.trim();
  const price = parseFloat(pEl.value);

  if (!name || isNaN(price) || price <= 0) {
    showToast('Ürün adı ve geçerli fiyat girin', '⚠️');
    return;
  }

  const category = document.getElementById('new-menu-cat').value;
  if (await changeMenu('/api/menu', { method: 'POST', body: { name, category, price } }, `${name} menüye eklendi`)) {
    nEl.value = '';
    pEl.value = '';
  }
}

function deleteMenuItem(id) {
  const item = menuItems.find(m => m.id === id);
  if (item && confirm(`${item.name} menüden silinsin mi?`)) {
    changeMenu(`/api/menu/${id}`, { method: 'DELETE' }, 'Ürün silindi', '🗑️');
  }
}

function resetMenu() {
  if (confirm('Menü varsayılan 32 ürüne dönsün mü? Eklediğiniz ürünler ve fiyat değişiklikleri silinir.')) {
    changeMenu('/api/menu/sifirla', { method: 'POST' }, 'Varsayılan 32 ürün geri yüklendi');
  }
}

function renderAll() {
  renderCategoryFilters();
  renderCustomerMenu();
  renderCart();
  renderCustomerOrders();
  if (isShop) renderKitchenPanel();
}

// Sunucuyla Eşitleme
let menuJson = '';

function applyMenu(menu) {
  const json = JSON.stringify(menu);
  menuState = 'ready';
  if (json === menuJson) return;
  menuJson = json;
  menuItems = menu.items;
  if (categories.length === 0) {
    document.getElementById('new-menu-cat').innerHTML = menu.categories
      .map(c => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('');
  }
  categories = menu.categories;
  if (!menuItems.some(m => m.category === selectedCategory)) selectedCategory = 'Tümü';

  // Sepetteki fiyatlar güncellenir, menüden kalkan ürünler sepetten çıkarılır.
  cart = cart.flatMap(c => {
    const item = menuItems.find(m => m.id === c.menuId);
    return item ? [{ ...c, name: item.name, price: item.price }] : [];
  });
  renderCategoryFilters();
  renderCustomerMenu();
  renderCart();
}

async function loadMenu() {
  try {
    applyMenu(await api('/api/menu'));
  } catch (e) {
    if (menuState === 'ready') return;
    menuState = 'error';
    renderCustomerMenu();
  }
}

// Değişiklik sırasında yola çıkmış eski yanıtlar, sürüm numarası sayesinde yok sayılır.
let customerVersion = 0;
let shopVersion = 0;
let shopLoaded = false;

async function pollCustomer() {
  const version = customerVersion;
  try {
    const { orders } = await api('/api/orders');
    if (version !== customerVersion || JSON.stringify(orders) === JSON.stringify(myOrders)) return;
    const before = new Map(myOrders.map(o => [o.id, o.status]));
    myOrders = orders;
    renderCustomerOrders();

    const changed = orders.find(o => before.has(o.id) && before.get(o.id) !== o.status);
    if (!changed) return;
    const messages = {
      approved: ['siparişi onaylandı, hazırlanıyor!', '🎉', 'bg-emerald-700'],
      ready: ['siparişi hazır!', '🍽️', 'bg-indigo-600'],
      cancelled: ['siparişi iptal edildi.', '❌', 'bg-rose-600']
    };
    const [text, icon, color] = messages[changed.status] || [];
    if (!text) return;
    if (changed.status !== 'cancelled') playChime('ok');
    showBanner(`${changed.customerName} ${text}`, icon, color);
    if (currentTab !== 'customer') document.getElementById('customer-alert-dot').classList.remove('hidden');
  } catch (e) {
    console.warn('Sipariş durumu alınamadı:', e.message);
  }
}

async function pollShop() {
  const version = shopVersion;
  try {
    const { orders, truncated } = await api('/api/shop/orders');
    document.getElementById('kitchen-offline').classList.add('hidden');
    document.getElementById('kitchen-truncated').classList.toggle('hidden', !truncated);
    if (!isShop || version !== shopVersion) return;

    const known = new Set(shopOrders.map(o => o.id));
    const fresh = shopLoaded ? orders.filter(o => o.status === 'pending' && !known.has(o.id)) : [];
    const changed = !shopLoaded || JSON.stringify(orders) !== JSON.stringify(shopOrders);
    shopLoaded = true;
    shopOrders = orders;
    if (changed) renderKitchenPanel();
    if (fresh.length > 0) {
      playChime('new');
      const first = fresh[0];
      showBanner(fresh.length === 1 ? `Yeni sipariş: ${first.customerName} (${formatCurrency(first.total)})` : `${fresh.length} yeni sipariş geldi!`, '🔔', 'bg-amber-700');
    }
  } catch (e) {
    if (e.status === 401) {
      if (isShop) handleShopError(e);
    } else {
      document.getElementById('kitchen-offline').classList.remove('hidden');
    }
  }
}

async function shopLoop() {
  if (isShop) await pollShop();
  setTimeout(shopLoop, document.hidden ? SHOP_POLL_HIDDEN_MS : SHOP_POLL_MS);
}

async function customerLoop() {
  const active = myOrders.some(o => o.status === 'pending' || o.status === 'approved');
  if (active && !document.hidden) await pollCustomer();
  setTimeout(customerLoop, CUSTOMER_POLL_MS);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  loadMenu();
  if (isShop) pollShop();
  if (myOrders.length > 0) pollCustomer();
});

async function start() {
  try { document.getElementById('customer-name').value = localStorage.getItem(NAME_KEY) || ''; } catch (e) {}
  document.getElementById('login-form').addEventListener('submit', loginShop);
  renderAll();
  if (location.hash === '#dukkan') currentTab = 'kitchen';

  const session = api('/api/shop/session').catch(() => ({ loggedIn: false }));
  await Promise.all([loadMenu(), pollCustomer(), session.then(({ loggedIn }) => setShop(loggedIn))]);
  setInterval(() => { if (!document.hidden) loadMenu(); }, MENU_REFRESH_MS);
  shopLoop();
  customerLoop();
}

start();
