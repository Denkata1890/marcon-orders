import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAnalytics } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js";
import {
  getFirestore, collection, doc, setDoc, addDoc, deleteDoc, updateDoc,
  onSnapshot, query, orderBy, serverTimestamp, writeBatch,
  enableIndexedDbPersistence, runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ===== CONFIG =====
const firebaseConfig = {
  apiKey: "AIzaSyBkcmM9oRjRkC1JU5SG6Sopmlqla_rUTs8",
  authDomain: "marcon-orders.firebaseapp.com",
  projectId: "marcon-orders",
  storageBucket: "marcon-orders.firebasestorage.app",
  messagingSenderId: "166245263677",
  appId: "1:166245263677:web:ae99a62f5984b28c703d54",
  measurementId: "G-MBYDFNTQPZ"
};
const ADMIN_PIN = "2580";

const CATEGORIES = [
  { code:1000, name:"Зеленчуци", unit:"кг" },
  { code:2000, name:"Плодове", unit:"кг" },
  { code:3000, name:"Билки", unit:"бр." },
  { code:4000, name:"Млечни", unit:"кг" },
  { code:5000, name:"Хлебни", unit:"бр." },
  { code:6000, name:"Колбаси и деликатеси", unit:"кг" },
  { code:7000, name:"Прясно месо и риба", unit:"кг" },
  { code:8000, name:"Паста", unit:"оп." },
  { code:9000, name:"Подправки", unit:"оп." },
  { code:10000, name:"Сухи храни и сосове", unit:"бр." },
  { code:11000, name:"Сладкарски и ядки", unit:"кг" }
];

const app = initializeApp(firebaseConfig);
try { getAnalytics(app); } catch (_) {}
const db = getFirestore(app);
enableIndexedDbPersistence(db).catch(() => {});
document.getElementById("dbStatus").textContent = "Firestore Live • offline готов";

// ===== STATE =====
let products = [];
let orders = [];
let suppliers = [];
let templates = [];
let cart = [];
let selectedCat = 0;
let isAdmin = false;
let editingId = null;
let frequentCodes = new Set();
let orderFilter = "";
let barcodeListener = null;

// ===== HELPERS =====
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (el.style.display = "none"), 2200);
}
const catName = c => CATEGORIES.find(x => x.code === Number(c))?.name || "Други";
const supplierName = id => suppliers.find(s => s.id === id)?.name || "";
const stepForUnit = u => (!u ? 1 : (u.toLowerCase() === "кг" || u.toLowerCase() === "л" ? 0.5 : 1));
const matchesSearch = (p, q) => !q
  || String(p.code).includes(q)
  || String(p.name || "").toLowerCase().includes(q)
  || String(p.categoryName || "").toLowerCase().includes(q)
  || String(p.barcode || "").includes(q);

function initCategorySelects() {
  const opts = CATEGORIES.map(c => `<option value="${c.code}">${c.code} — ${c.name}</option>`).join("");
  document.getElementById("newCat").innerHTML = opts;
  document.getElementById("editCat").innerHTML = opts;
}

function refreshSupplierSelects() {
  const opts = `<option value="">— Без доставчик —</option>`
    + suppliers.map(s => `<option value="${s.id}">${s.name}</option>`).join("");
  document.getElementById("editSupplier").innerHTML = opts;
}

// ===== CHIPS =====
function renderChips() {
  const wrap = document.getElementById("chipsOrder");
  const list = [{ code:0, name:"Всички" }, ...CATEGORIES];
  wrap.innerHTML = list.map(c =>
    `<button class="chip ${selectedCat === c.code ? "active" : ""}" data-c="${c.code}" type="button">${c.code ? `${c.code} · ` : ""}${c.name}</button>`
  ).join("");
  wrap.querySelectorAll("button").forEach(b => {
    b.onclick = () => { selectedCat = Number(b.dataset.c); renderChips(); renderOrderProducts(); };
  });
}

// ===== FREQUENT =====
function computeFrequent() {
  const counts = {};
  orders.forEach(o => (o.items || []).forEach(it => {
    counts[it.code] = (counts[it.code] || 0) + 1;
  }));
  const top = Object.entries(counts).sort((a,b) => b[1]-a[1]).slice(0,10).map(([c]) => Number(c));
  frequentCodes = new Set(top);
  renderFrequent();
}
function renderFrequent() {
  const wrap = document.getElementById("frequentWrap");
  const list = document.getElementById("frequentList");
  const q = document.getElementById("searchOrder").value.trim();
  const show = !q && !selectedCat && frequentCodes.size > 0;
  wrap.classList.toggle("hidden", !show);
  if (!show) return;
  const items = [...frequentCodes].map(c => products.find(p => Number(p.code) === c)).filter(Boolean);
  list.innerHTML = items.map(p =>
    `<button class="freq-chip" data-add="${p.id}" type="button"><span class="sku">#${p.code}</span>${p.name}</button>`
  ).join("");
  list.querySelectorAll("[data-add]").forEach(btn => {
    btn.onclick = () => { const p = products.find(x => x.id === btn.dataset.add); if (p) addProductToCart(p); };
  });
}

// ===== CART =====
function addProductToCart(p) {
  const ex = cart.find(x => x.code === Number(p.code));
  if (ex) ex.qty = Number((ex.qty + stepForUnit(ex.unit)).toFixed(2));
  else cart.push({
    id: p.id, code: Number(p.code), name: p.name,
    unit: p.defaultUnit || "кг", qty: stepForUnit(p.defaultUnit || "кг"),
    supplierId: p.supplier || ""
  });
  renderCart();
  toast(`#${p.code} ${p.name} добавен`);
}

function renderCart() {
  const wrap = document.getElementById("cartItems");
  document.getElementById("mobileCount").textContent = `${cart.length} артикула`;
  if (!cart.length) {
    wrap.innerHTML = `<div class="sub" style="padding:14px 0">Избери продукти от списъка.</div>`;
    return;
  }
  wrap.innerHTML = cart.map(item => {
    const step = stepForUnit(item.unit);
    return `
      <div class="cart-item">
        <div style="min-width:0;flex:1">
          <span class="sku">#${item.code}</span>
          <div style="font-weight:700;margin-top:2px;word-break:break-word">${item.name}</div>
          ${item.supplierId ? `<div class="sub">${supplierName(item.supplierId)}</div>` : ""}
        </div>
        <div class="qty-box">
          <button class="btn sm" data-step="-${step}" data-code="${item.code}" type="button">−</button>
          <input class="qty-input" type="number" min="${step}" step="${step}" value="${item.qty}" data-qty="${item.code}" inputmode="decimal" />
          <button class="btn sm" data-step="${step}" data-code="${item.code}" type="button">+</button>
          <span class="sub">${item.unit}</span>
          <button class="btn sm danger" data-rm="${item.code}" type="button">×</button>
        </div>
      </div>`;
  }).join("");

  wrap.querySelectorAll("[data-step]").forEach(btn => {
    btn.onclick = () => {
      const item = cart.find(x => x.code === Number(btn.dataset.code));
      if (!item) return;
      item.qty = Math.max(stepForUnit(item.unit), Number((item.qty + Number(btn.dataset.step)).toFixed(2)));
      renderCart();
    };
  });
  wrap.querySelectorAll("[data-qty]").forEach(inp => {
    inp.onchange = () => {
      const item = cart.find(x => x.code === Number(inp.dataset.qty));
      if (item) { item.qty = Math.max(stepForUnit(item.unit), parseFloat(inp.value) || stepForUnit(item.unit)); renderCart(); }
    };
  });
  wrap.querySelectorAll("[data-rm]").forEach(btn => {
    btn.onclick = () => { cart = cart.filter(x => x.code !== Number(btn.dataset.rm)); renderCart(); };
  });
}

// ===== ORDER PRODUCTS =====
function renderOrderProducts() {
  const q = document.getElementById("searchOrder").value.trim().toLowerCase();
  const filtered = products
    .filter(p => (!selectedCat || Number(p.categoryCode) === selectedCat) && matchesSearch(p, q))
    .sort((a,b) => Number(a.code) - Number(b.code));
  document.getElementById("countLabel").textContent = `${filtered.length} артикула`;

  document.getElementById("orderTableBody").innerHTML = filtered.map(p => `
    <tr>
      <td><span class="sku">${p.code}</span></td>
      <td><strong>${p.name}</strong></td>
      <td class="sub">${p.categoryName || catName(p.categoryCode)}</td>
      <td class="sub">${supplierName(p.supplier) || "—"}</td>
      <td class="sub">${p.defaultUnit || "кг"}</td>
      <td style="text-align:right"><button class="btn sm brand" data-add="${p.id}" type="button">+ Добави</button></td>
    </tr>
  `).join("") || `<tr><td colspan="6" class="sub">Няма съвпадения.</td></tr>`;

  document.getElementById("orderMobileList").innerHTML = filtered.map(p => `
    <div class="prod-card">
      <div class="prod-main">
        <span class="sku">#${p.code}</span>
        <div class="prod-title">${p.name}</div>
        <div class="prod-meta">${p.categoryName || catName(p.categoryCode)} • ${p.defaultUnit || "кг"}${p.supplier ? " • " + supplierName(p.supplier) : ""}</div>
      </div>
      <button class="btn brand sm" data-add="${p.id}" type="button">+</button>
    </div>
  `).join("") || `<div class="sub">Няма съвпадения.</div>`;

  document.querySelectorAll("#viewOrder [data-add]").forEach(btn => {
    btn.onclick = () => { const p = products.find(x => x.id === btn.dataset.add); if (p) addProductToCart(p); };
  });
  renderFrequent();
}

// ===== CATALOG =====
function renderCatalog() {
  const q = document.getElementById("searchCatalog").value.trim().toLowerCase();
  const filtered = products.filter(p => matchesSearch(p, q)).sort((a,b) => Number(a.code)-Number(b.code));
  document.getElementById("catalogTableBody").innerHTML = filtered.map(p => `
    <tr>
      <td><span class="sku">${p.code}</span></td>
      <td>${p.name}</td>
      <td class="sub">${p.categoryName || catName(p.categoryCode)}</td>
      <td class="sub">${supplierName(p.supplier) || "—"}</td>
      <td class="sub">${p.defaultUnit || "кг"}</td>
      <td style="display:flex;gap:6px">
        <button class="btn sm" data-edit="${p.id}" type="button">Ред.</button>
        <button class="btn sm danger" data-del="${p.id}" type="button">×</button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="6" class="sub">Няма продукти.</td></tr>`;

  document.getElementById("catalogMobileList").innerHTML = filtered.map(p => `
    <div class="prod-card" style="flex-direction:column;align-items:stretch">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="sku">#${p.code}</span>
        <span class="sub">${p.categoryName || catName(p.categoryCode)} • ${p.defaultUnit || "кг"}</span>
      </div>
      <div class="prod-title">${p.name}</div>
      ${p.supplier ? `<div class="sub">${supplierName(p.supplier)}</div>` : ""}
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn sm" style="flex:1" data-edit="${p.id}" type="button">Редакция</button>
        <button class="btn sm danger" style="flex:1" data-del="${p.id}" type="button">Премахни</button>
      </div>
    </div>
  `).join("") || `<div class="sub">Няма продукти.</div>`;

  document.querySelectorAll("#viewCatalog [data-edit]").forEach(b => b.onclick = () => openEditModal(b.dataset.edit));
  document.querySelectorAll("#viewCatalog [data-del]").forEach(b => b.onclick = async () => {
    if (!requireAdmin()) return;
    if (!confirm("Сигурен?")) return;
    await deleteDoc(doc(db, "products", b.dataset.del));
    toast("Премахнат");
  });
}

// ===== EDIT MODAL =====
function openEditModal(id) {
  if (!requireAdmin()) return;
  const p = products.find(x => x.id === id);
  if (!p) return;
  editingId = id;
  document.getElementById("editName").value = p.name || "";
  document.getElementById("editCat").value = p.categoryCode || CATEGORIES[0].code;
  document.getElementById("editUnit").value = p.defaultUnit || "кг";
  document.getElementById("editSupplier").value = p.supplier || "";
  document.getElementById("editBarcode").value = p.barcode || "";
  document.getElementById("editModal").classList.add("open");
}
document.getElementById("editCancel").onclick = () => {
  document.getElementById("editModal").classList.remove("open"); editingId = null;
};
document.getElementById("editSave").onclick = async () => {
  if (!editingId || !requireAdmin()) return;
  const name = document.getElementById("editName").value.trim();
  if (!name) return toast("Въведи име");
  const catCode = Number(document.getElementById("editCat").value);
  await updateDoc(doc(db, "products", editingId), {
    name, categoryCode: catCode, categoryName: catName(catCode),
    defaultUnit: document.getElementById("editUnit").value,
    supplier: document.getElementById("editSupplier").value,
    barcode: document.getElementById("editBarcode").value.trim()
  });
  document.getElementById("editModal").classList.remove("open");
  editingId = null;
  toast("Обновен");
};

// ===== ADD PRODUCT =====
document.getElementById("addProductBtn").onclick = async () => {
  if (!requireAdmin()) return;
  const catCode = Number(document.getElementById("newCat").value);
  const name = document.getElementById("newName").value.trim();
  const unit = document.getElementById("newUnit").value;
  if (!name) return toast("Въведи име");
  const norm = name.toLowerCase();
  if (products.some(p => Number(p.categoryCode) === catCode && String(p.name || "").trim().toLowerCase() === norm)) {
    if (!confirm("Съществува. Да го добавя ли?")) return;
  }
  const counterRef = doc(db, "counters", String(catCode));
  const code = await runTransaction(db, async tx => {
    const snap = await tx.get(counterRef);
    let cur = snap.exists() ? Number(snap.data().last || catCode) : catCode;
    const mx = products.filter(p => Number(p.categoryCode) === catCode)
      .reduce((m,p) => Math.max(m, Number(p.code) || catCode), catCode);
    cur = Math.max(cur, mx);
    const next = cur + 1;
    tx.set(counterRef, { last: next }, { merge: true });
    return next;
  });
  await setDoc(doc(db, "products", String(code)), {
    code, name, categoryCode: catCode, categoryName: catName(catCode),
    defaultUnit: unit, supplier: "", barcode: "", createdAt: Date.now()
  });
  document.getElementById("newName").value = "";
  toast(`Добавен #${code}`);
};

// ===== DUPLICATES =====
document.getElementById("cleanDuplicatesBtn").onclick = async () => {
  if (!requireAdmin()) return;
  const seen = new Set(), dups = [];
  for (const p of [...products].sort((a,b) => Number(a.code)-Number(b.code))) {
    const k = `${Number(p.categoryCode)}::${String(p.name || "").trim().toLowerCase()}`;
    if (seen.has(k)) dups.push(p.id); else seen.add(k);
  }
  if (!dups.length) return toast("Няма дубликати");
  if (!confirm(`Изтриване на ${dups.length}?`)) return;
  for (let i = 0; i < dups.length; i += 400) {
    const b = writeBatch(db);
    for (const id of dups.slice(i, i+400)) b.delete(doc(db, "products", id));
    await b.commit();
  }
  toast(`Изтрити ${dups.length}`);
};

// ===== SUPPLIERS =====
document.getElementById("addSupBtn").onclick = async () => {
  const name = document.getElementById("supName").value.trim();
  if (!name) return toast("Въведи име");
  await addDoc(collection(db, "suppliers"), {
    name, phone: document.getElementById("supPhone").value.trim(),
    email: document.getElementById("supEmail").value.trim(),
    createdAt: Date.now()
  });
  document.getElementById("supName").value = "";
  document.getElementById("supPhone").value = "";
  document.getElementById("supEmail").value = "";
  toast("Добавен");
};
function renderSuppliers() {
  const wrap = document.getElementById("suppliersList");
  if (!suppliers.length) { wrap.innerHTML = `<div class="sub">Няма доставчици.</div>`; return; }
  wrap.innerHTML = suppliers.map(s => {
    const count = products.filter(p => p.supplier === s.id).length;
    return `
      <div class="cart-item">
        <div style="flex:1;min-width:0">
          <strong>${s.name}</strong>
          <div class="sub">${s.phone || ""}${s.email ? " • " + s.email : ""}</div>
          <div class="sub">${count} продукта</div>
        </div>
        <button class="btn sm danger" data-del-sup="${s.id}" type="button">×</button>
      </div>`;
  }).join("");
  wrap.querySelectorAll("[data-del-sup]").forEach(b => b.onclick = async () => {
    if (!confirm("Изтрий доставчика? Продуктите ще останат без доставчик.")) return;
    await deleteDoc(doc(db, "suppliers", b.dataset.delSup));
    toast("Изтрит");
  });
}

// ===== TEMPLATES =====
document.getElementById("saveTplBtn").onclick = async () => {
  if (!cart.length) return toast("Количката е празна");
  const name = document.getElementById("tplName").value.trim();
  if (!name) return toast("Въведи име");
  await addDoc(collection(db, "templates"), {
    name, note: document.getElementById("tplNote").value.trim(),
    items: cart.map(x => ({ code:x.code, name:x.name, unit:x.unit, qty:x.qty })),
    createdAt: Date.now()
  });
  document.getElementById("tplName").value = "";
  document.getElementById("tplNote").value = "";
  toast("Шаблон запазен");
};
function renderTemplates() {
  const wrap = document.getElementById("templatesList");
  if (!templates.length) { wrap.innerHTML = `<div class="sub">Няма шаблони.</div>`; return; }
  wrap.innerHTML = templates.map(t => `
    <div class="tpl-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div style="min-width:0">
          <h4>${t.name}</h4>
          ${t.note ? `<div class="sub">${t.note}</div>` : ""}
          <div class="sub">${(t.items || []).length} артикула</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          <button class="btn sm brand" data-use-tpl="${t.id}" type="button">Зареди</button>
          <button class="btn sm danger" data-del-tpl="${t.id}" type="button">×</button>
        </div>
      </div>
      <div class="sub" style="margin-top:8px">${(t.items || []).slice(0,5).map(i => `${i.name} (${i.qty}${i.unit})`).join(", ")}${(t.items || []).length > 5 ? "..." : ""}</div>
    </div>
  `).join("");
  wrap.querySelectorAll("[data-use-tpl]").forEach(b => b.onclick = () => {
    const t = templates.find(x => x.id === b.dataset.useTpl);
    if (!t) return;
    if (cart.length && !confirm("Да заменя текущата количка?")) return;
    cart = (t.items || []).map(i => {
      const p = products.find(pp => Number(pp.code) === Number(i.code));
      return { id: p?.id || "", code: i.code, name: i.name, unit: i.unit, qty: i.qty, supplierId: p?.supplier || "" };
    });
    renderCart();
    toast(`Зареден: ${t.name}`);
    document.getElementById("navOrder").click();
    openDrawer();
  });
  wrap.querySelectorAll("[data-del-tpl]").forEach(b => b.onclick = async () => {
    if (!confirm("Изтрий шаблона?")) return;
    await deleteDoc(doc(db, "templates", b.dataset.delTpl));
    toast("Изтрит");
  });
}

// ===== SEND ORDER =====
document.getElementById("sendOrderBtn").onclick = async () => {
  if (!cart.length) return toast("Количката е празна");
  await addDoc(collection(db, "orders"), {
    author: document.getElementById("orderAuthor").value.trim(),
    note: document.getElementById("orderNote").value.trim(),
    createdLabel: new Date().toLocaleString("bg-BG"),
    createdAt: serverTimestamp(),
    status: "sent",
    items: cart.map(x => ({ ...x, checked: false }))
  });
  cart = [];
  document.getElementById("orderNote").value = "";
  renderCart();
  closeDrawer();
  toast("Изпратена!");
};

// ===== SEND GROUPED BY SUPPLIER =====
document.getElementById("sendGroupedBtn").onclick = async () => {
  if (!cart.length) return toast("Количката е празна");
  const groups = {};
  cart.forEach(it => {
    const key = it.supplierId || "__none__";
    if (!groups[key]) groups[key] = [];
    groups[key].push(it);
  });
  const author = document.getElementById("orderAuthor").value.trim();
  const note = document.getElementById("orderNote").value.trim();
  const createdLabel = new Date().toLocaleString("bg-BG");
  let count = 0;
  for (const [supId, items] of Object.entries(groups)) {
    await addDoc(collection(db, "orders"), {
      author, note,
      supplierId: supId === "__none__" ? "" : supId,
      supplierName: supId === "__none__" ? "Без доставчик" : supplierName(supId),
      createdLabel, createdAt: serverTimestamp(), status: "sent",
      items: items.map(x => ({ ...x, checked: false }))
    });
    count++;
  }
  cart = [];
  document.getElementById("orderNote").value = "";
  renderCart();
  closeDrawer();
  toast(`Изпратени ${count} заявки (по доставчик)`);
};

// ===== ORDERS =====
const STATUS_LABELS = { draft:"Чернова", sent:"Изпратена", progress:"В процес", done:"Изпълнена" };

function renderOrders() {
  const q = orderFilter.trim().toLowerCase();
  const filtered = orders.filter(o => {
    if (!q) return true;
    return (o.author || "").toLowerCase().includes(q)
      || (o.note || "").toLowerCase().includes(q)
      || (o.supplierName || "").toLowerCase().includes(q)
      || (o.items || []).some(i => (i.name || "").toLowerCase().includes(q) || String(i.code).includes(q));
  });
  const wrap = document.getElementById("ordersContainer");
  if (!filtered.length) { wrap.innerHTML = `<div class="sub">Няма заявки.</div>`; return; }
  wrap.innerHTML = filtered.map(ord => `
    <div class="order-card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin-bottom:10px">
        <div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <strong>Заявка #${String(ord.id).slice(-5)}</strong>
            <span class="status-badge status-${ord.status || "draft"}">${STATUS_LABELS[ord.status || "draft"]}</span>
          </div>
          <div class="sub">${ord.createdLabel || ""}${ord.author ? ` • ${ord.author}` : ""}${ord.supplierName ? ` • ${ord.supplierName}` : ""}</div>
          ${ord.note ? `<div class="sub">Бележка: ${ord.note}</div>` : ""}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <select class="select" style="max-width:130px;min-height:36px;padding:6px 8px;font-size:.82rem" data-status="${ord.id}">
            ${Object.entries(STATUS_LABELS).map(([k,v]) => `<option value="${k}" ${ord.status===k?"selected":""}>${v}</option>`).join("")}
          </select>
          <button class="btn sm" data-copy="${ord.id}" type="button">Копирай</button>
          <button class="btn sm" data-csv="${ord.id}" type="button">CSV</button>
          <button class="btn sm" data-print="${ord.id}" type="button">PDF</button>
          <button class="btn sm danger" data-del-ord="${ord.id}" type="button">×</button>
        </div>
      </div>
      ${(ord.items || []).map((it, idx) => `
        <div class="order-row">
          <label style="display:flex;align-items:center;gap:10px;cursor:pointer;flex:1;min-height:36px">
            <input type="checkbox" style="width:20px;height:20px" ${it.checked ? "checked" : ""} data-ord="${ord.id}" data-idx="${idx}" />
            <span class="${it.checked ? "checked" : ""}">
              <span class="sku">#${it.code}</span> <strong>${it.name}</strong> — ${it.qty} ${it.unit}
            </span>
          </label>
        </div>
      `).join("")}
    </div>
  `).join("");

  wrap.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.onchange = async () => {
    const ord = orders.find(o => o.id === cb.dataset.ord);
    if (!ord) return;
    ord.items[Number(cb.dataset.idx)].checked = cb.checked;
    await updateDoc(doc(db, "orders", ord.id), { items: ord.items });
  });
  wrap.querySelectorAll("[data-status]").forEach(sel => sel.onchange = async () => {
    await updateDoc(doc(db, "orders", sel.dataset.status), { status: sel.value });
    toast("Статус обновен");
  });
  wrap.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => {
    const ord = orders.find(o => o.id === b.dataset.copy);
    if (!ord) return;
    const lines = [
      `📋 Заявка (${ord.createdLabel || ""})${ord.author ? ` — ${ord.author}` : ""}${ord.supplierName ? ` — ${ord.supplierName}` : ""}`,
      ...(ord.note ? [`Бележка: ${ord.note}`] : []),
      ...(ord.items || []).map(i => `• [#${i.code}] ${i.name} — ${i.qty} ${i.unit}`)
    ];
    navigator.clipboard?.writeText(lines.join("\n"));
    toast("Копирано");
  });
  wrap.querySelectorAll("[data-csv]").forEach(b => b.onclick = () => {
    const ord = orders.find(o => o.id === b.dataset.csv); if (ord) exportOrderCsv(ord);
  });
  wrap.querySelectorAll("[data-print]").forEach(b => b.onclick = () => {
    const ord = orders.find(o => o.id === b.dataset.print); if (ord) printOrder(ord);
  });
  wrap.querySelectorAll("[data-del-ord]").forEach(b => b.onclick = async () => {
    if (!requireAdmin()) return;
    if (!confirm("Изтрий заявката?")) return;
    await deleteDoc(doc(db, "orders", b.dataset.delOrd));
    toast("Изтрита");
  });
}

// ===== CSV =====
const csvEscape = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s; };
function downloadCsv(filename, rows) {
  const csv = rows.map(r => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type:"text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
function exportOrderCsv(ord) {
  const rows = [["Код","Продукт","Количество","Единица","Изпълнено"],
    ...(ord.items || []).map(i => [i.code, i.name, i.qty, i.unit, i.checked ? "да":"не"])];
  downloadCsv(`zaiavka-${String(ord.id).slice(-5)}.csv`, rows);
  toast("CSV свален");
}
document.getElementById("exportAllCsvBtn").onclick = () => {
  if (!orders.length) return toast("Няма заявки");
  const rows = [["Заявка","Дата","Автор","Доставчик","Код","Продукт","Количество","Единица","Изпълнено"]];
  orders.forEach(o => (o.items || []).forEach(i => rows.push([
    String(o.id).slice(-5), o.createdLabel || "", o.author || "", o.supplierName || "",
    i.code, i.name, i.qty, i.unit, i.checked ? "да":"не"
  ])));
  downloadCsv("vsichki-zaiavki.csv", rows);
  toast("CSV свален");
};
document.getElementById("exportCatalogCsvBtn").onclick = () => {
  if (!products.length) return toast("Няма продукти");
  const rows = [["Код","Име","Категория","Доставчик","Единица","Баркод"],
    ...products.map(p => [p.code, p.name, p.categoryName || catName(p.categoryCode),
      supplierName(p.supplier), p.defaultUnit || "кг", p.barcode || ""])];
  downloadCsv("katalog.csv", rows);
  toast("Каталог свален");
};

// ===== PRINT =====
function printOrder(ord) {
  const win = window.open("", "_blank", "width=600,height=800");
  if (!win) return toast("Позволи popup");
  win.document.write(`
    <!DOCTYPE html><html><head><meta charset="utf-8"><title>Заявка</title>
    <style>
      body{font-family:system-ui,sans-serif;padding:20px;color:#111}
      h1{font-size:18px;margin:0 0 4px}
      .meta{color:#666;font-size:13px;margin-bottom:16px}
      table{width:100%;border-collapse:collapse;font-size:14px}
      th,td{padding:8px;border-bottom:1px solid #ddd;text-align:left}
      th{background:#f3f3f3;font-size:12px;text-transform:uppercase}
      .code{font-family:monospace;color:#b45309;font-weight:700}
      .sign{margin-top:40px;display:flex;justify-content:space-between}
      .sign div{border-top:1px solid #333;width:45%;padding-top:6px;font-size:12px;color:#666}
    </style></head><body>
    <h1>Заявка #${String(ord.id).slice(-5)}</h1>
    <div class="meta">${ord.createdLabel || ""}${ord.author ? ` • ${ord.author}` : ""}${ord.supplierName ? ` • ${ord.supplierName}` : ""}${ord.note ? ` • ${ord.note}` : ""}</div>
    <table><thead><tr><th>№</th><th>Продукт</th><th>Кол.</th><th>Ед.</th></tr></thead><tbody>
      ${(ord.items || []).map(i => `<tr><td class="code">#${i.code}</td><td>${i.name}</td><td>${i.qty}</td><td>${i.unit}</td></tr>`).join("")}
    </tbody></table>
    <div class="sign"><div>Изготвил</div><div>Приел</div></div>
    <script>window.onload=()=>window.print();<\/script></body></html>
  `);
  win.document.close();
}

// ===== STATS =====
function renderStats() {
  const wrap = document.getElementById("statsContainer");
  const totalOrders = orders.length;
  const totalItems = orders.reduce((s,o) => s + (o.items?.length || 0), 0);
  const counts = {};
  orders.forEach(o => (o.items || []).forEach(it => {
    counts[it.code] = (counts[it.code] || 0) + 1;
  }));
  const topProducts = Object.entries(counts).sort((a,b) => b[1]-a[1]).slice(0,10)
    .map(([code, n]) => {
      const p = products.find(pp => Number(pp.code) === Number(code));
      return { code, name: p?.name || "?", count: n };
    });
  const supCounts = {};
  orders.forEach(o => { if (o.supplierName) supCounts[o.supplierName] = (supCounts[o.supplierName] || 0) + 1; });
  const topSups = Object.entries(supCounts).sort((a,b) => b[1]-a[1]).slice(0,5);

  wrap.innerHTML = `
    <div class="stat-grid">
      <div class="stat-card"><div class="value">${totalOrders}</div><div class="label">Общо заявки</div></div>
      <div class="stat-card"><div class="value">${totalItems}</div><div class="label">Общо артикула</div></div>
      <div class="stat-card"><div class="value">${products.length}</div><div class="label">Продукти в каталога</div></div>
      <div class="stat-card"><div class="value">${suppliers.length}</div><div class="label">Доставчици</div></div>
    </div>
    <div class="panel" style="margin-bottom:12px">
      <h3 style="margin:0 0 10px;font-size:.95rem">🔥 Топ 10 поръчвани продукта</h3>
      ${topProducts.length ? topProducts.map((p,i) => `
        <div class="order-row">
          <span><strong>${i+1}.</strong> <span class="sku">#${p.code}</span> ${p.name}</span>
          <span class="sub">${p.count}×</span>
        </div>
      `).join("") : `<div class="sub">Няма данни.</div>`}
    </div>
    <div class="panel">
      <h3 style="margin:0 0 10px;font-size:.95rem">🚚 Топ доставчици</h3>
      ${topSups.length ? topSups.map(([n,c]) => `
        <div class="order-row"><span>${n}</span><span class="sub">${c} заявки</span></div>
      `).join("") : `<div class="sub">Няма данни.</div>`}
    </div>
  `;
}

// ===== ADMIN =====
function requireAdmin() {
  if (isAdmin) return true;
  toast("Нужен е админ режим 🔒");
  document.getElementById("pinModal").classList.add("open");
  return false;
}
document.getElementById("adminToggle").onclick = () => {
  if (isAdmin) {
    isAdmin = false;
    document.getElementById("adminToggle").textContent = "🔒";
    toast("Излязохте");
  } else document.getElementById("pinModal").classList.add("open");
};
document.getElementById("pinCancel").onclick = () => {
  document.getElementById("pinModal").classList.remove("open");
  document.getElementById("pinInput").value = "";
};
document.getElementById("pinSubmit").onclick = () => {
  if (document.getElementById("pinInput").value.trim() === ADMIN_PIN) {
    isAdmin = true;
    document.getElementById("adminToggle").textContent = "🔓";
    document.getElementById("pinModal").classList.remove("open");
    document.getElementById("pinInput").value = "";
    toast("Админ активен");
  } else toast("Грешен PIN");
};

// ===== VOICE SEARCH =====
document.getElementById("voiceBtn").onclick = () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast("Гласовото търсене не се поддържа");
  const rec = new SR();
  rec.lang = "bg-BG";
  rec.interimResults = false;
  rec.onresult = e => {
    const text = e.results[0][0].transcript;
    document.getElementById("searchOrder").value = text;
    renderOrderProducts();
    toast(`Търсене: "${text}"`);
    document.getElementById("navOrder").click();
  };
  rec.onerror = () => toast("Грешка при глас");
  rec.start();
  toast("Слушам...");
};

// ===== BARCODE SCAN =====
document.getElementById("scanBtn").onclick = async () => {
  if (!("BarcodeDetector" in window)) return toast("Браузърът не поддържа скан");
  document.getElementById("scanModal").classList.add("open");
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const video = document.getElementById("scanVideo");
    video.srcObject = stream;
    const detector = new BarcodeDetector({ formats: ["ean_13","ean_8","code_128","qr_code"] });
    barcodeListener = setInterval(async () => {
      try {
        const codes = await detector.detect(video);
        if (codes.length) {
          const val = codes[0].rawValue;
          stopScan();
          handleBarcode(val);
        }
      } catch (_) {}
    }, 400);
  } catch (e) { toast("Няма достъп до камера"); stopScan(); }
};
function stopScan() {
  if (barcodeListener) { clearInterval(barcodeListener); barcodeListener = null; }
  const video = document.getElementById("scanVideo");
  if (video.srcObject) video.srcObject.getTracks().forEach(t => t.stop());
  video.srcObject = null;
  document.getElementById("scanModal").classList.remove("open");
}
document.getElementById("scanCancel").onclick = stopScan;
function handleBarcode(val) {
  const p = products.find(x => x.barcode === val);
  if (p) { addProductToCart(p); document.getElementById("navOrder").click(); }
  else { document.getElementById("searchOrder").value = val; renderOrderProducts(); toast("Няма продукт с този баркод"); }
}

//