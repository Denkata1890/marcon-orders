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

// 🔐 Смени този PIN! (само за UI защита – не е истинска сигурност)
const ADMIN_PIN = "2580";

const CATEGORIES = [
  { code: 1000, name: "Зеленчуци", unit: "кг" },
  { code: 2000, name: "Плодове", unit: "кг" },
  { code: 3000, name: "Билки", unit: "бр." },
  { code: 4000, name: "Млечни", unit: "кг" },
  { code: 5000, name: "Хлебни", unit: "бр." },
  { code: 6000, name: "Колбаси и деликатеси", unit: "кг" },
  { code: 7000, name: "Прясно месо и риба", unit: "кг" },
  { code: 8000, name: "Паста", unit: "оп." },
  { code: 9000, name: "Подправки", unit: "оп." },
  { code: 10000, name: "Сухи храни и сосове", unit: "бр." },
  { code: 11000, name: "Сладкарски и ядки", unit: "кг" }
];

// ===== INIT =====
const app = initializeApp(firebaseConfig);
try { getAnalytics(app); } catch (_) {}
const db = getFirestore(app);

// Offline persistence
enableIndexedDbPersistence(db).catch(() => {});

document.getElementById("dbStatus").textContent = "Firestore Live • offline готов";

// ===== STATE =====
let products = [];
let orders = [];
let cart = [];
let selectedCat = 0;
let isAdmin = false;
let editingId = null;
let frequentCodes = new Set();

// ===== HELPERS =====
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (el.style.display = "none"), 2200);
}

function catName(code) {
  return CATEGORIES.find(c => c.code === Number(code))?.name || "Други";
}

function stepForUnit(unit) {
  if (!unit) return 1;
  const u = unit.toLowerCase();
  return (u === "кг" || u === "л") ? 0.5 : 1;
}

function matchesSearch(p, q) {
  if (!q) return true;
  return String(p.code).includes(q)
    || String(p.name).toLowerCase().includes(q)
    || String(p.categoryName || "").toLowerCase().includes(q);
}

function initCategorySelects() {
  const opts = CATEGORIES.map(c => `<option value="${c.code}">${c.code} — ${c.name}</option>`).join("");
  document.getElementById("newCat").innerHTML = opts;
  document.getElementById("editCat").innerHTML = opts;
}

// ===== CHIPS =====
function renderChips() {
  const wrap = document.getElementById("chipsOrder");
  const list = [{ code: 0, name: "Всички" }, ...CATEGORIES];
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
  const top = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([code]) => Number(code));
  frequentCodes = new Set(top);
  renderFrequent();
}

function renderFrequent() {
  const wrap = document.getElementById("frequentWrap");
  const list = document.getElementById("frequentList");
  const q = document.getElementById("searchOrder").value.trim();
  const showFrequent = !q && !selectedCat && frequentCodes.size > 0;
  wrap.classList.toggle("hidden", !showFrequent);
  if (!showFrequent) return;
  const items = [...frequentCodes]
    .map(code => products.find(p => Number(p.code) === code))
    .filter(Boolean);
  list.innerHTML = items.map(p =>
    `<button class="freq-chip" data-add="${p.id}" type="button"><span class="sku">#${p.code}</span>${p.name}</button>`
  ).join("");
  list.querySelectorAll("[data-add]").forEach(btn => {
    btn.onclick = () => {
      const p = products.find(x => x.id === btn.dataset.add);
      if (p) addProductToCart(p);
    };
  });
}

// ===== CART =====
function addProductToCart(p) {
  const existing = cart.find(x => x.code === Number(p.code));
  if (existing) {
    existing.qty = Number((existing.qty + stepForUnit(existing.unit)).toFixed(2));
  } else {
    cart.push({
      id: p.id, code: Number(p.code), name: p.name,
      unit: p.defaultUnit || "кг", qty: stepForUnit(p.defaultUnit || "кг")
    });
  }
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
        </div>
        <div class="qty-box">
          <button class="btn sm" data-step="-${step}" data-code="${item.code}" type="button">−</button>
          <input class="qty-input" type="number" min="${step}" step="${step}" value="${item.qty}" data-qty="${item.code}" inputmode="decimal" />
          <button class="btn sm" data-step="${step}" data-code="${item.code}" type="button">+</button>
          <span class="sub">${item.unit}</span>
          <button class="btn sm danger" data-rm="${item.code}" type="button">×</button>
        </div>
      </div>
    `;
  }).join("");

  wrap.querySelectorAll("[data-step]").forEach(btn => {
    btn.onclick = () => {
      const item = cart.find(x => x.code === Number(btn.dataset.code));
      if (!item) return;
      const step = stepForUnit(item.unit);
      item.qty = Math.max(step, Number((item.qty + Number(btn.dataset.step)).toFixed(2)));
      renderCart();
    };
  });
  wrap.querySelectorAll("[data-qty]").forEach(inp => {
    inp.onchange = () => {
      const item = cart.find(x => x.code === Number(inp.dataset.qty));
      if (item) {
        const step = stepForUnit(item.unit);
        item.qty = Math.max(step, parseFloat(inp.value) || step);
        renderCart();
      }
    };
  });
  wrap.querySelectorAll("[data-rm]").forEach(btn => {
    btn.onclick = () => {
      cart = cart.filter(x => x.code !== Number(btn.dataset.rm));
      renderCart();
    };
  });
}

// ===== ORDER PRODUCTS =====
function renderOrderProducts() {
  const q = document.getElementById("searchOrder").value.trim().toLowerCase();
  const filtered = products
    .filter(p => (!selectedCat || Number(p.categoryCode) === selectedCat) && matchesSearch(p, q))
    .sort((a, b) => Number(a.code) - Number(b.code));

  document.getElementById("countLabel").textContent = `${filtered.length} артикула`;

  const tbody = document.getElementById("orderTableBody");
  tbody.innerHTML = filtered.map(p => `
    <tr>
      <td><span class="sku">${p.code}</span></td>
      <td><strong>${p.name}</strong></td>
      <td class="sub">${p.categoryName || catName(p.categoryCode)}</td>
      <td class="sub">${p.defaultUnit || "кг"}</td>
      <td style="text-align:right"><button class="btn sm brand" data-add="${p.id}" type="button">+ Добави</button></td>
    </tr>
  `).join("") || `<tr><td colspan="5" class="sub">Няма съвпадения.</td></tr>`;

  const mob = document.getElementById("orderMobileList");
  mob.innerHTML = filtered.map(p => `
    <div class="prod-card">
      <div class="prod-main">
        <span class="sku">#${p.code}</span>
        <div class="prod-title">${p.name}</div>
        <div class="prod-meta">${p.categoryName || catName(p.categoryCode)} • ${p.defaultUnit || "кг"}</div>
      </div>
      <button class="btn brand sm" data-add="${p.id}" type="button">+</button>
    </div>
  `).join("") || `<div class="sub">Няма съвпадения.</div>`;

  document.querySelectorAll("#viewOrder [data-add]").forEach(btn => {
    btn.onclick = () => {
      const p = products.find(x => x.id === btn.dataset.add);
      if (p) addProductToCart(p);
    };
  });

  renderFrequent();
}

// ===== CATALOG =====
function renderCatalog() {
  const q = document.getElementById("searchCatalog").value.trim().toLowerCase();
  const filtered = products
    .filter(p => matchesSearch(p, q))
    .sort((a, b) => Number(a.code) - Number(b.code));

  const tbody = document.getElementById("catalogTableBody");
  tbody.innerHTML = filtered.map(p => `
    <tr>
      <td><span class="sku">${p.code}</span></td>
      <td>${p.name}</td>
      <td class="sub">${p.categoryName || catName(p.categoryCode)}</td>
      <td class="sub">${p.defaultUnit || "кг"}</td>
      <td style="display:flex;gap:6px">
        <button class="btn sm" data-edit="${p.id}" type="button">Редакция</button>
        <button class="btn sm danger" data-del="${p.id}" type="button">Премахни</button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5" class="sub">Няма продукти.</td></tr>`;

  const mob = document.getElementById("catalogMobileList");
  mob.innerHTML = filtered.map(p => `
    <div class="prod-card" style="flex-direction:column;align-items:stretch">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="sku">#${p.code}</span>
        <span class="sub">${p.categoryName || catName(p.categoryCode)} • ${p.defaultUnit || "кг"}</span>
      </div>
      <div class="prod-title">${p.name}</div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn sm" style="flex:1" data-edit="${p.id}" type="button">Редакция</button>
        <button class="btn sm danger" style="flex:1" data-del="${p.id}" type="button">Премахни</button>
      </div>
    </div>
  `).join("") || `<div class="sub">Няма продукти.</div>`;

  document.querySelectorAll("#viewCatalog [data-edit]").forEach(btn => {
    btn.onclick = () => openEditModal(btn.dataset.edit);
  });
  document.querySelectorAll("#viewCatalog [data-del]").forEach(btn => {
    btn.onclick = async () => {
      if (!requireAdmin()) return;
      if (!confirm("Сигурен ли си?")) return;
      await deleteDoc(doc(db, "products", btn.dataset.del));
      toast("Премахнат");
    };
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
  document.getElementById("editModal").classList.add("open");
}

document.getElementById("editCancel").onclick = () => {
  document.getElementById("editModal").classList.remove("open");
  editingId = null;
};

document.getElementById("editSave").onclick = async () => {
  if (!editingId || !requireAdmin()) return;
  const name = document.getElementById("editName").value.trim();
  if (!name) return toast("Въведи име");
  const catCode = Number(document.getElementById("editCat").value);
  const unit = document.getElementById("editUnit").value;
  const supplier = document.getElementById("editSupplier").value.trim();
  await updateDoc(doc(db, "products", editingId), {
    name, categoryCode: catCode, categoryName: catName(catCode),
    defaultUnit: unit, supplier
  });
  document.getElementById("editModal").classList.remove("open");
  editingId = null;
  toast("Обновен");
};

// ===== ADD PRODUCT (transaction-safe code) =====
document.getElementById("addProductBtn").onclick = async () => {
  if (!requireAdmin()) return;
  const catCode = Number(document.getElementById("newCat").value);
  const name = document.getElementById("newName").value.trim();
  const unit = document.getElementById("newUnit").value;
  if (!name) return toast("Въведи име");

  const norm = name.toLowerCase();
  if (products.some(p => Number(p.categoryCode) === catCode && String(p.name || "").trim().toLowerCase() === norm)) {
    if (!confirm("Вече съществува в категорията. Да го добавя ли?")) return;
  }

  // Transaction за уникален код
  const counterRef = doc(db, "counters", String(catCode));
  const code = await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    let current = snap.exists() ? Number(snap.data().last || catCode) : catCode;
    // Провери и съществуващите продукти
    const maxExisting = products
      .filter(p => Number(p.categoryCode) === catCode)
      .reduce((m, p) => Math.max(m, Number(p.code) || catCode), catCode);
    current = Math.max(current, maxExisting);
    const next = current + 1;
    tx.set(counterRef, { last: next }, { merge: true });
    return next;
  });

  await setDoc(doc(db, "products", String(code)), {
    code, name, categoryCode: catCode, categoryName: catName(catCode),
    defaultUnit: unit, supplier: "", createdAt: Date.now()
  });
  document.getElementById("newName").value = "";
  toast(`Добавен #${code}`);
};

// ===== DUPLICATES =====
document.getElementById("cleanDuplicatesBtn").onclick = async () => {
  if (!requireAdmin()) return;
  const seen = new Set();
  const dupIds = [];
  for (const p of [...products].sort((a, b) => Number(a.code) - Number(b.code))) {
    const key = `${Number(p.categoryCode)}::${String(p.name || "").trim().toLowerCase()}`;
    if (seen.has(key)) dupIds.push(p.id);
    else seen.add(key);
  }
  if (!dupIds.length) return toast("Няма дубликати");
  if (!confirm(`Изтриване на ${dupIds.length} дубликата?`)) return;
  for (let i = 0; i < dupIds.length; i += 400) {
    const batch = writeBatch(db);
    for (const id of dupIds.slice(i, i + 400)) batch.delete(doc(db, "products", id));
    await batch.commit();
  }
  toast(`Изтрити ${dupIds.length} дубликата`);
};

// ===== SEND ORDER =====
document.getElementById("sendOrderBtn").onclick = async () => {
  if (!cart.length) return toast("Количката е празна");
  await addDoc(collection(db, "orders"), {
    author: document.getElementById("orderAuthor").value.trim(),
    note: document.getElementById("orderNote").value.trim(),
    createdLabel: new Date().toLocaleString("bg-BG"),
    createdAt: serverTimestamp(),
    items: cart.map(x => ({ ...x, checked: false }))
  });
  cart = [];
  document.getElementById("orderNote").value = "";
  renderCart();
  closeDrawer();
  toast("Заявката е изпратена!");
};

// ===== ORDERS =====
function renderOrders() {
  const wrap = document.getElementById("ordersContainer");
  if (!orders.length) {
    wrap.innerHTML = `<div class="sub">Няма изпратени заявки.</div>`;
    return;
  }
  wrap.innerHTML = orders.map(ord => `
    <div class="order-card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin-bottom:10px">
        <div>
          <strong>Заявка #${String(ord.id).slice(-5)}</strong>
          <div class="sub">${ord.createdLabel || ""}${ord.author ? ` • ${ord.author}` : ""}</div>
          ${ord.note ? `<div class="sub">Бележка: ${ord.note}</div>` : ""}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn sm" data-copy="${ord.id}" type="button">Копирай</button>
          <button class="btn sm" data-csv="${ord.id}" type="button">CSV</button>
          <button class="btn sm" data-print="${ord.id}" type="button">PDF</button>
          <button class="btn sm danger" data-del-ord="${ord.id}" type="button">Изтрий</button>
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

  wrap.querySelectorAll('input[type="checkbox"]').forEach(cb => {
    cb.onchange = async () => {
      const ord = orders.find(o => o.id === cb.dataset.ord);
      if (!ord) return;
      ord.items[Number(cb.dataset.idx)].checked = cb.checked;
      await updateDoc(doc(db, "orders", ord.id), { items: ord.items });
    };
  });
  wrap.querySelectorAll("[data-copy]").forEach(btn => {
    btn.onclick = () => {
      const ord = orders.find(o => o.id === btn.dataset.copy);
      if (!ord) return;
      const lines = [
        `📋 Заявка (${ord.createdLabel || ""})${ord.author ? ` — ${ord.author}` : ""}`,
        ...(ord.note ? [`Бележка: ${ord.note}`] : []),
        ...(ord.items || []).map(i => `• [#${i.code}] ${i.name} — ${i.qty} ${i.unit}`)
      ];
      navigator.clipboard?.writeText(lines.join("\n"));
      toast("Копирано");
    };
  });
  wrap.querySelectorAll("[data-csv]").forEach(btn => {
    btn.onclick = () => {
      const ord = orders.find(o => o.id === btn.dataset.csv);
      if (ord) exportOrderCsv(ord);
    };
  });
  wrap.querySelectorAll("[data-print]").forEach(btn => {
    btn.onclick = () => {
      const ord = orders.find(o => o.id === btn.dataset.print);
      if (ord) printOrder(ord);
    };
  });
  wrap.querySelectorAll("[data-del-ord]").forEach(btn => {
    btn.onclick = async () => {
      if (!requireAdmin()) return;
      if (!confirm("Изтрий заявката?")) return;
      await deleteDoc(doc(db, "orders", btn.dataset.delOrd));
      toast("Изтрита");
    };
  });
}

// ===== CSV EXPORT =====
function csvEscape(v) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename, rows) {
  const csv = rows.map(r => r.map(csvEscape).join(",")).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportOrderCsv(ord) {
  const rows = [
    ["Код", "Продукт", "Количество", "Единица", "Изпълнено"],
    ...(ord.items || []).map(i => [i.code, i.name, i.qty, i.unit, i.checked ? "да" : "не"])
  ];
  downloadCsv(`zaiavka-${String(ord.id).slice(-5)}.csv`, rows);
  toast("CSV свален");
}

document.getElementById("exportAllCsvBtn").onclick = () => {
  if (!orders.length) return toast("Няма заявки");
  const rows = [["Заявка", "Дата", "Автор", "Код", "Продукт", "Количество", "Единица", "Изпълнено"]];
  orders.forEach(o => {
    (o.items || []).forEach(i => {
      rows.push([String(o.id).slice(-5), o.createdLabel || "", o.author || "", i.code, i.name, i.qty, i.unit, i.checked ? "да" : "не"]);
    });
  });
  downloadCsv("vsichki-zaiavki.csv", rows);
  toast("CSV свален");
};

// ===== PDF PRINT =====
function printOrder(ord) {
  const win = window.open("", "_blank", "width=600,height=800");
  if (!win) return toast("Позволи popup");
  const html = `
    <!DOCTYPE html><html><head><meta charset="utf-8"><title>Заявка</title>
    <style>
      body{font-family:system-ui,sans-serif;padding:20px;color:#111}
      h1{font-size:18px;margin:0 0 4px}
      .meta{color:#666;font-size:13px;margin-bottom:16px}
      table{width:100%;border-collapse:collapse;font-size:14px}
      th,td{padding:8px;border-bottom:1px solid #ddd;text-align:left}
      th{background:#f3f3f3;font-size:12px;text-transform:uppercase}
      .code{font-family:monospace;color:#b45309;font-weight:700}
    </style></head><body>
    <h1>Заявка #${String(ord.id).slice(-5)}</h1>
    <div class="meta">${ord.createdLabel || ""}${ord.author ? ` • ${ord.author}` : ""}${ord.note ? ` • ${ord.note}` : ""}</div>
    <table>
      <thead><tr><th>№</th><th>Продукт</th><th>Кол.</th><th>Ед.</th></tr></thead>
      <tbody>
        ${(ord.items || []).map(i => `<tr><td class="code">#${i.code}</td><td>${i.name}</td><td>${i.qty}</td><td>${i.unit}</td></tr>`).join("")}
      </tbody>
    </table>
    <script>window.onload=()=>window.print();<\/script>
    </body></html>
  `;
  win.document.write(html);
  win.document.close();
}

// ===== ADMIN PIN =====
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
    toast("Излязохте от админ режим");
  } else {
    document.getElementById("pinModal").classList.add("open");
  }
};

document.getElementById("pinCancel").onclick = () => {
  document.getElementById("pinModal").classList.remove("open");
  document.getElementById("pinInput").value = "";
};

document.getElementById("pinSubmit").onclick = () => {
  const val = document.getElementById("pinInput").value.trim();
  if (val === ADMIN_PIN) {
    isAdmin = true;
    document.getElementById("adminToggle").textContent = "🔓";
    document.getElementById("pinModal").classList.remove("open");
    document.getElementById("pinInput").value = "";
    toast("Админ режим активен");
  } else {
    toast("Грешен PIN");
  }
};

// ===== DRAWER =====
const drawer = document.getElementById("cartPanel");
const backdrop = document.getElementById("drawerBackdrop");
const openDrawer = () => { drawer.classList.add("open"); backdrop.classList.add("open"); };
const closeDrawer = () => { drawer.classList.remove("open"); backdrop.classList.remove("open"); };
document.getElementById("openDrawerBtn").onclick = openDrawer;
document.getElementById("closeDrawerBtn").onclick = closeDrawer;
backdrop.onclick = closeDrawer;
document.getElementById("clearCartBtn").onclick = () => { cart = []; renderCart(); };

// ===== NAV =====
const views = { navOrder: "viewOrder", navCatalog: "viewCatalog", navOrders: "viewOrders" };
Object.keys(views).forEach(btnId => {
  document.getElementById(btnId).onclick = () => {
    closeDrawer();
    Object.keys(views).forEach(k => {
      document.getElementById(k).classList.toggle("active", k === btnId);
      document.getElementById(views[k]).classList.toggle("hidden", k !== btnId);
    });
    if (btnId === "navCatalog" && !isAdmin) requireAdmin();
  };
});

// ===== INPUTS =====
document.getElementById("searchOrder").oninput = renderOrderProducts;
document.getElementById("searchCatalog").oninput = renderCatalog;

// ===== FIRESTORE LISTENERS =====
onSnapshot(query(collection(db, "products"), orderBy("code", "asc")), snap => {
  products = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  renderOrderProducts();
  renderCatalog();
}, err => toast("Грешка при четене: " + err.code));

onSnapshot(query(collection(db, "orders"), orderBy("createdAt", "desc")), snap => {
  orders = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  renderOrders();
  computeFrequent();
}, err => toast("Грешка при заявки: " + err.code));

// ===== BOOT =====
initCategorySelects();
renderChips();
renderCart();