const page = document.body.dataset.page;
const currencyFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL"
});

let dashboardUser = null;
let dashboardOrders = [];
let dashboardNotifications = [];
let dashboardUsers = [];
let dashboardProducts = [];
let dashboardCoupons = [];
let dashboardCategories = [];
let dashboardAnalytics = { revenueByProduct: [], statusBreakdown: [], recentOrders: [] };
let selectedOrderId = null;
let dashboardRefreshTimer = null;
let seenOrderIds = new Set();
let seenNotificationIds = new Set();
let notificationPermissionRequested = false;
let inAppToastContainer = null;

function getFirebaseBridge() {
  return window.funCherryFirebase || null;
}

function trackFirebaseEvent(eventName, params = {}) {
  const bridge = getFirebaseBridge();
  if (!bridge || typeof bridge.trackEvent !== "function") {
    return;
  }

  bridge.trackEvent(eventName, params);
}

function identifyFirebaseUser(user) {
  const bridge = getFirebaseBridge();
  if (!bridge || typeof bridge.identifyUser !== "function" || !user?.id) {
    return;
  }

  bridge.identifyUser(user.id);
}

document.addEventListener("DOMContentLoaded", () => {
  initDashboard().catch((error) => console.error(error));
});

async function initDashboard() {
  dashboardUser = await api("/api/auth/me");
  identifyFirebaseUser(dashboardUser);
  trackFirebaseEvent("dashboard_open", {
    role: dashboardUser.role || "seller"
  });

  if (page === "admin" && dashboardUser.role !== "admin") {
    window.location.href = "/login.html";
    return;
  }

  if (page === "seller" && !["seller", "admin"].includes(dashboardUser.role)) {
    window.location.href = "/login.html";
    return;
  }

  document.getElementById("dashboard-user-chip").textContent =
    `${dashboardUser.name} • ${dashboardUser.role === "admin" ? "Admin" : "Vendedor"}`;

  document.getElementById("dashboard-logout").addEventListener("click", logout);
  document.getElementById("refresh-dashboard").addEventListener("click", loadDashboard);
  document.getElementById("dashboard-search").addEventListener("input", renderOrdersTable);
  document.getElementById("dashboard-chat-form").addEventListener("submit", sendDashboardMessage);
  document.getElementById("save-tracking").addEventListener("click", saveTracking);
  document.getElementById("delete-order").addEventListener("click", deleteSelectedOrder);

  if (page === "admin") {
    document.getElementById("user-management-form")?.addEventListener("submit", submitUserForm);
    document.getElementById("cancel-user-edit")?.addEventListener("click", resetUserForm);
    document.getElementById("users-search")?.addEventListener("input", renderUsersTable);
    document.getElementById("category-management-form")?.addEventListener("submit", submitCategoryForm);
  }

  document.getElementById("product-management-form")?.addEventListener("submit", submitProductForm);
  document.getElementById("cancel-product-edit")?.addEventListener("click", resetProductForm);
  document.getElementById("coupon-management-form")?.addEventListener("submit", submitCouponForm);
  document.getElementById("cancel-coupon-edit")?.addEventListener("click", resetCouponForm);

  await loadDashboard();
  startDashboardAutoRefresh();
  initBrowserNotifications();
  ensureToastContainer();
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : await response.text();

  if (!response.ok) {
    throw new Error(payload.message || "Não foi possível concluir a operação.");
  }

  return payload;
}

async function loadDashboard() {
  const previousOrderIds = new Set(dashboardOrders.map((order) => order.id));
  const previousNotificationIds = new Set(dashboardNotifications.map((item) => item.id));
  const summary = await api("/api/dashboard/summary");
  dashboardOrders = await api("/api/dashboard/orders");
  dashboardNotifications = await api("/api/notifications");
  dashboardProducts = await api("/api/products");
  dashboardCoupons = await api("/api/coupons");
  dashboardCategories = await api("/api/categories");
  dashboardAnalytics = await api("/api/dashboard/analytics");
  if (page === "admin") {
    dashboardUsers = await api("/api/users");
  }

  notifyDashboardChanges(previousOrderIds, previousNotificationIds);

  renderMetrics(summary);
  renderOrdersTable();
  renderNotificationList();
  renderConversationList();
  renderProductsTable();
  renderCouponsList();
  renderAnalyticsList();
  populateCategorySelect();
  if (page === "admin") {
    renderUsersTable();
  }

  if (!selectedOrderId && dashboardOrders.length) {
    selectedOrderId = dashboardOrders[0].id;
  }

  await loadDashboardChat(selectedOrderId);
}

function startDashboardAutoRefresh() {
  if (dashboardRefreshTimer) {
    window.clearInterval(dashboardRefreshTimer);
  }

  dashboardRefreshTimer = window.setInterval(async () => {
    try {
      await loadDashboard();
    } catch (error) {
      console.warn("Falha ao atualizar painel automaticamente:", error);
    }
  }, 5000);
}

function initBrowserNotifications() {
  if (!("Notification" in window) || notificationPermissionRequested) {
    return;
  }

  notificationPermissionRequested = true;
  if (Notification.permission === "default") {
    Notification.requestPermission().catch(() => {});
  }
}

function notifyDashboardChanges(previousOrderIds, previousNotificationIds) {
  const isInitialSnapshot = previousOrderIds.size === 0 && previousNotificationIds.size === 0;
  const newOrders = dashboardOrders.filter((order) => !previousOrderIds.has(order.id));
  const unreadNotifications = dashboardNotifications.filter(
    (item) => !previousNotificationIds.has(item.id) && !item.readAt
  );

  if (isInitialSnapshot) {
    seenOrderIds = new Set(dashboardOrders.map((order) => order.id));
    seenNotificationIds = new Set(dashboardNotifications.map((item) => item.id));
    return;
  }

  for (const order of newOrders) {
    trackFirebaseEvent("dashboard_new_order", {
      order_id: order.id,
      status: order.status
    });
    showInAppToast("Novo pedido", `${order.customerName} iniciou ${order.package.title}.`, "success");
    showBrowserNotification(
      "Novo pedido no atendimento",
      `${order.customerName} iniciou ${order.package.title}.`
    );
  }

  for (const notification of unreadNotifications) {
    trackFirebaseEvent("dashboard_notification_received", {
      order_id: notification.orderId || "unknown"
    });
    showInAppToast(notification.title, notification.message, "info");
    showBrowserNotification(notification.title, notification.message);
  }

  seenOrderIds = new Set(dashboardOrders.map((order) => order.id));
  seenNotificationIds = new Set(dashboardNotifications.map((item) => item.id));
}

function showBrowserNotification(title, body) {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }

  const notification = new Notification(title, {
    body,
    silent: false
  });

  window.setTimeout(() => notification.close(), 9000);
}

function ensureToastContainer() {
  if (inAppToastContainer) {
    return inAppToastContainer;
  }

  inAppToastContainer = document.createElement("div");
  inAppToastContainer.className = "toast-stack";
  document.body.appendChild(inAppToastContainer);
  return inAppToastContainer;
}

function showInAppToast(title, body, tone = "info") {
  const container = ensureToastContainer();
  const toast = document.createElement("article");
  toast.className = `toast-card ${tone}`;
  toast.innerHTML = `
    <button class="toast-close" type="button" aria-label="Fechar notificação">×</button>
    <strong>${escapeHtml(title)}</strong>
    <p>${escapeHtml(body)}</p>
  `;

  toast.querySelector(".toast-close")?.addEventListener("click", () => {
    toast.classList.add("closing");
    window.setTimeout(() => toast.remove(), 260);
  });

  container.prepend(toast);
  window.setTimeout(() => {
    toast.classList.add("closing");
    window.setTimeout(() => toast.remove(), 260);
  }, 6800);
}

function renderMetrics(summary) {
  const extraMetric =
    page === "admin"
      ? `
    <article class="dashboard-card">
      <span class="metric-label">Usuários</span>
      <div class="metric-value">${summary.totalUsers || dashboardUsers.length}</div>
      <p>Clientes, vendedores e administradores cadastrados.</p>
    </article>`
      : "";

  document.getElementById("metrics-grid").innerHTML = `
    <article class="dashboard-card">
      <span class="metric-label">Pedidos</span>
      <div class="metric-value">${summary.totalOrders}</div>
      <p>Total de pedidos cadastrados.</p>
    </article>
    <article class="dashboard-card">
      <span class="metric-label">Atendimentos</span>
      <div class="metric-value">${summary.openLeads}</div>
      <p>Clientes em negociação ou aguardando fechamento.</p>
    </article>
    <article class="dashboard-card">
      <span class="metric-label">Alertas</span>
      <div class="metric-value">${summary.unreadNotifications}</div>
      <p>Notificações pendentes para responder.</p>
    </article>
    ${extraMetric}
  `;
}

function renderOrdersTable() {
  const search = document.getElementById("dashboard-search").value.trim().toLowerCase();
  const filtered = dashboardOrders.filter((order) =>
    [order.id, order.customerName, order.package.title, order.status, order.paymentStatus, order.trackingCode || ""]
      .join(" ")
      .toLowerCase()
      .includes(search)
  );

  document.getElementById("dashboard-orders-body").innerHTML = filtered
    .map((order) => `
      <tr>
        <td>${order.id}<br /><span class="muted-text">${new Date(order.createdAt).toLocaleString("pt-BR")}</span></td>
        <td>${order.customerName}<br /><span class="muted-text">${order.customerEmail}</span></td>
        <td>${order.package.title}<br /><span class="muted-text">${currencyFormatter.format(order.total)} previsto</span></td>
        <td>${labelPayment(order.paymentStatus)}<br /><span class="muted-text">${order.trackingCode || "Sem rastreio"}</span></td>
        <td>
          <select class="dashboard-select status-select" data-order-id="${order.id}">
            ${["new", "quoted", "awaiting_payment", "paid", "processing", "shipped", "finished", "cancelled"]
              .map((status) => `<option value="${status}" ${order.status === status ? "selected" : ""}>${labelStatus(status)}</option>`)
              .join("")}
          </select>
        </td>
        <td>
          <div class="table-actions">
            <button class="btn btn-outline open-chat" data-order-id="${order.id}" type="button">Chat</button>
          </div>
        </td>
      </tr>
    `)
    .join("");

  document.querySelectorAll(".status-select").forEach((select) => {
    select.addEventListener("change", async () => {
      try {
        const status = select.value;
        const paymentStatus = derivePaymentStatus(status);
        await api(`/api/orders/${select.dataset.orderId}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status, paymentStatus })
        });
        setFeedback("dashboard-feedback", "Status atualizado.");
        await loadDashboard();
      } catch (error) {
        setFeedback("dashboard-feedback", error.message);
      }
    });
  });

  document.querySelectorAll(".open-chat").forEach((button) => {
    button.addEventListener("click", async () => {
      selectedOrderId = button.dataset.orderId;
      await loadDashboardChat(selectedOrderId);
      await api("/api/notifications/read", {
        method: "POST",
        body: JSON.stringify({})
      });
      await loadDashboard();
    });
  });
}

function renderNotificationList() {
  const container = document.getElementById("dashboard-notifications");
  if (!container) {
    return;
  }

  const items = dashboardNotifications.slice(0, 10);
  container.innerHTML = items.length
    ? items
        .map((notification) => `
          <button class="message-card open-chat" data-order-id="${notification.orderId}" type="button">
            <strong>${notification.title}</strong>
            <p>${notification.message}</p>
            <span class="status-pill ${notification.readAt ? "success" : "warning"}">${notification.readAt ? "Lido" : "Novo"}</span>
          </button>
        `)
        .join("")
    : '<p class="empty-state">Nenhum alerta novo no momento.</p>';

  container.querySelectorAll(".open-chat").forEach((button) => {
    button.addEventListener("click", async () => {
      selectedOrderId = button.dataset.orderId;
      await loadDashboardChat(selectedOrderId);
      await api("/api/notifications/read", {
        method: "POST",
        body: JSON.stringify({})
      });
      await loadDashboard();
    });
  });
}

function renderConversationList() {
  document.getElementById("dashboard-conversations").innerHTML = dashboardOrders
    .slice(0, 12)
    .map((order) => `
      <button class="message-card open-chat" data-order-id="${order.id}" type="button">
        <strong>${order.customerName}</strong>
        <p>${order.package.title}</p>
        <span class="status-pill ${statusClass(order.status)}">${labelStatus(order.status)}</span>
      </button>
    `)
    .join("");

  document.querySelectorAll("#dashboard-conversations .open-chat").forEach((button) => {
    button.addEventListener("click", async () => {
      selectedOrderId = button.dataset.orderId;
      await loadDashboardChat(selectedOrderId);
    });
  });
}

async function loadDashboardChat(orderId) {
  const chatMessages = document.getElementById("dashboard-chat-messages");
  const trackingInput = document.getElementById("tracking-code");
  const orderDetails = document.getElementById("dashboard-order-details");

  if (!orderId) {
    chatMessages.innerHTML = '<p class="empty-state">Selecione um pedido para abrir a conversa.</p>';
    if (trackingInput) trackingInput.value = "";
    if (orderDetails) {
      orderDetails.innerHTML = '<div><span>Pedido</span><strong>Selecione um pedido</strong></div>';
    }
    return;
  }

  try {
    const messages = await api(`/api/chats?orderId=${orderId}`);
    const order = dashboardOrders.find((item) => item.id === orderId);
    renderOrderDetails(order);
    if (trackingInput && order) {
      trackingInput.value = order.trackingCode || "";
    }
    chatMessages.innerHTML = messages.length
      ? messages
          .map((message) => `
            <div class="chat-bubble ${message.authorId === dashboardUser.id ? "mine" : ""}">
              <strong>${message.authorName}</strong>
              <p>${escapeHtml(message.text)}</p>
              <span class="chat-meta">${new Date(message.createdAt).toLocaleString("pt-BR")}</span>
            </div>
          `)
          .join("")
      : '<p class="empty-state">Nenhuma mensagem ainda para este pedido.</p>';
  } catch (error) {
    chatMessages.innerHTML = `<p class="empty-state">${error.message}</p>`;
  }
}

function renderOrderDetails(order) {
  const container = document.getElementById("dashboard-order-details");
  if (!container) {
    return;
  }

  if (!order) {
    container.innerHTML = '<div><span>Pedido</span><strong>Selecione um pedido</strong></div>';
    return;
  }

  const address = [
    order.shippingAddress?.street || order.shippingAddress?.address,
    order.shippingAddress?.number,
    order.shippingAddress?.district,
    order.shippingAddress?.city,
    order.shippingAddress?.cep ? `CEP ${order.shippingAddress.cep}` : ""
  ]
    .filter(Boolean)
    .join(" • ");

  container.innerHTML = `
    <div><span>Pedido</span><strong>${order.id}</strong></div>
    <div><span>Cliente</span><strong>${escapeHtml(order.customerName)}</strong></div>
    <div><span>Destinatário</span><strong>${escapeHtml(order.recipientName || order.customerName)}</strong></div>
    <div><span>Contato</span><strong>${escapeHtml(order.customerPhone || "Não informado")}</strong></div>
    <div><span>Caixa</span><strong>${escapeHtml(order.package.title)}</strong></div>
    <div><span>Total previsto</span><strong>${currencyFormatter.format(order.total)}</strong></div>
    <div><span>Frete</span><strong>${escapeHtml(order.shippingQuote?.service || order.shippingService || "Entrega")}</strong></div>
    <div><span>Endereço</span><strong>${escapeHtml(address || "Aguardando confirmação")}</strong></div>
    <div><span>Referência</span><strong>${escapeHtml(order.shippingAddress?.reference || "Sem observação")}</strong></div>
    <div><span>Preferências</span><strong>${escapeHtml([order.preferences?.profile, order.preferences?.level, order.preferences?.stylePreference].filter(Boolean).join(" • ") || "Sem filtros")}</strong></div>
  `;
}

async function sendDashboardMessage(event) {
  event.preventDefault();

  if (!selectedOrderId) {
    setFeedback("dashboard-feedback", "Selecione um pedido antes de responder.");
    return;
  }

  const input = document.getElementById("dashboard-chat-input");

  try {
    await api("/api/chats", {
      method: "POST",
      body: JSON.stringify({
        orderId: selectedOrderId,
        text: input.value
      })
    });
    input.value = "";
    setFeedback("dashboard-feedback", "Mensagem enviada.");
    await loadDashboardChat(selectedOrderId);
    await loadDashboard();
  } catch (error) {
    setFeedback("dashboard-feedback", error.message);
  }
}

async function saveTracking() {
  if (!selectedOrderId) {
    setFeedback("dashboard-feedback", "Selecione um pedido antes de salvar o rastreio.");
    return;
  }

  const trackingCode = document.getElementById("tracking-code").value.trim();
  if (!trackingCode) {
    setFeedback("dashboard-feedback", "Informe o código de rastreio.");
    return;
  }

  try {
    await api(`/api/orders/${selectedOrderId}/tracking`, {
      method: "PATCH",
      body: JSON.stringify({ trackingCode })
    });
    setFeedback("dashboard-feedback", "Rastreio salvo e cliente atualizado.");
    await loadDashboard();
    await loadDashboardChat(selectedOrderId);
  } catch (error) {
    setFeedback("dashboard-feedback", error.message);
  }
}

async function deleteSelectedOrder() {
  if (!selectedOrderId) {
    setFeedback("dashboard-feedback", "Selecione um pedido antes de excluir.");
    return;
  }

  const order = dashboardOrders.find((item) => item.id === selectedOrderId);
  if (!window.confirm(`Excluir o pedido ${selectedOrderId} de ${order?.customerName || "cliente"}?`)) {
    return;
  }

  try {
    await api(`/api/orders/${selectedOrderId}`, { method: "DELETE" });
    setFeedback("dashboard-feedback", "Pedido excluído.");
    selectedOrderId = null;
    await loadDashboard();
  } catch (error) {
    setFeedback("dashboard-feedback", error.message);
  }
}

function renderUsersTable() {
  const body = document.getElementById("dashboard-users-body");
  const badge = document.getElementById("users-count-badge");
  if (!body || page !== "admin") {
    return;
  }

  const search = document.getElementById("users-search")?.value.trim().toLowerCase() || "";
  const filtered = dashboardUsers.filter((user) =>
    [user.name, user.email, user.role, user.status].join(" ").toLowerCase().includes(search)
  );

  if (badge) {
    badge.textContent = `${dashboardUsers.length} usuários`;
  }

  body.innerHTML = filtered.length
    ? filtered
        .map((user) => `
          <tr>
            <td>
              <strong>${escapeHtml(user.name)}</strong><br />
              <span class="muted-text">${escapeHtml(user.email)}</span>
            </td>
            <td>${labelRole(user.role)}</td>
            <td><span class="status-pill ${user.status === "active" ? "success" : "warning"}">${user.status === "active" ? "Ativo" : "Desativado"}</span></td>
            <td>${user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString("pt-BR") : "Ainda não acessou"}</td>
            <td>
              <div class="table-actions">
                <button class="btn btn-outline user-edit" data-user-id="${user.id}" type="button">Editar</button>
                <button class="btn btn-outline btn-danger-soft user-delete" data-user-id="${user.id}" type="button">Excluir</button>
              </div>
            </td>
          </tr>
        `)
        .join("")
    : '<tr><td colspan="5" class="empty-table">Nenhum usuário encontrado.</td></tr>';

  body.querySelectorAll(".user-edit").forEach((button) => {
    button.addEventListener("click", () => startUserEdit(button.dataset.userId));
  });

  body.querySelectorAll(".user-delete").forEach((button) => {
    button.addEventListener("click", () => deleteUser(button.dataset.userId));
  });
}

function startUserEdit(userId) {
  const user = dashboardUsers.find((item) => item.id === userId);
  if (!user) {
    return;
  }

  document.getElementById("managed-user-id").value = user.id;
  document.getElementById("managed-user-name").value = user.name || "";
  document.getElementById("managed-user-email").value = user.email || "";
  document.getElementById("managed-user-role").value = user.role || "customer";
  document.getElementById("managed-user-status").value = user.status || "active";
  document.getElementById("managed-user-password").value = "";
  document.getElementById("user-form-title").textContent = `Editar ${user.name}`;
  setFeedback("users-feedback", "Edite os dados e salve para atualizar o acesso.");
}

function resetUserForm() {
  document.getElementById("user-management-form")?.reset();
  document.getElementById("managed-user-id").value = "";
  document.getElementById("managed-user-status").value = "active";
  document.getElementById("user-form-title").textContent = "Cadastrar usuário";
  setFeedback("users-feedback", "");
}

async function submitUserForm(event) {
  event.preventDefault();

  const userId = document.getElementById("managed-user-id").value.trim();
  const payload = {
    name: document.getElementById("managed-user-name").value.trim(),
    email: document.getElementById("managed-user-email").value.trim(),
    role: document.getElementById("managed-user-role").value,
    status: document.getElementById("managed-user-status").value,
    password: document.getElementById("managed-user-password").value
  };

  try {
    if (userId) {
      await api(`/api/users/${userId}`, {
        method: "PATCH",
        body: JSON.stringify(payload)
      });
      setFeedback("users-feedback", "Usuário atualizado.");
      showInAppToast("Usuário atualizado", `${payload.name} foi atualizado com sucesso.`, "success");
    } else {
      await api("/api/users", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      setFeedback("users-feedback", "Usuário criado.");
      showInAppToast("Novo usuário", `${payload.name} foi cadastrado no sistema.`, "success");
    }

    resetUserForm();
    await loadDashboard();
  } catch (error) {
    setFeedback("users-feedback", error.message);
    showInAppToast("Falha ao salvar usuário", error.message, "warning");
  }
}

async function deleteUser(userId) {
  const user = dashboardUsers.find((item) => item.id === userId);
  if (!user) {
    return;
  }

  if (!window.confirm(`Excluir ${user.name} do sistema? Esta ação remove sessões e dados vinculados.`)) {
    return;
  }

  try {
    await api(`/api/users/${userId}`, { method: "DELETE" });
    setFeedback("users-feedback", "Usuário excluído.");
    showInAppToast("Usuário excluído", `${user.name} foi removido do sistema.`, "warning");
    if (document.getElementById("managed-user-id").value === userId) {
      resetUserForm();
    }
    await loadDashboard();
  } catch (error) {
    setFeedback("users-feedback", error.message);
    showInAppToast("Falha ao excluir usuário", error.message, "warning");
  }
}

function populateCategorySelect() {
  const select = document.getElementById("managed-product-category");
  if (!select) {
    return;
  }

  select.innerHTML = dashboardCategories
    .map((category) => `<option value="${category.id}">${escapeHtml(category.name)}</option>`)
    .join("");
}

function renderProductsTable() {
  const body = document.getElementById("dashboard-products-body");
  if (!body) {
    return;
  }

  body.innerHTML = dashboardProducts.length
    ? dashboardProducts
        .map((product) => {
          const category = dashboardCategories.find((item) => item.id === product.categoryId);
          return `
            <tr>
              <td><strong>${escapeHtml(product.title)}</strong><br /><span class="muted-text">${escapeHtml(product.shortDescription || "")}</span></td>
              <td>${escapeHtml(category?.name || "Sem categoria")}</td>
              <td>${currencyFormatter.format(product.price || 0)}</td>
              <td>${product.weightKg || 0} kg • ${product.dimensions?.lengthCm || 0}x${product.dimensions?.widthCm || 0}x${product.dimensions?.heightCm || 0} cm</td>
              <td>
                <div class="table-actions">
                  <button class="btn btn-outline product-edit" data-product-id="${product.id}" type="button">Editar</button>
                  <button class="btn btn-outline btn-danger-soft product-delete" data-product-id="${product.id}" type="button">Excluir</button>
                </div>
              </td>
            </tr>
          `;
        })
        .join("")
    : '<tr><td colspan="5" class="empty-table">Nenhum produto cadastrado.</td></tr>';

  body.querySelectorAll(".product-edit").forEach((button) => {
    button.addEventListener("click", () => startProductEdit(button.dataset.productId));
  });
  body.querySelectorAll(".product-delete").forEach((button) => {
    button.addEventListener("click", () => deleteProduct(button.dataset.productId));
  });
}

function startProductEdit(productId) {
  const product = dashboardProducts.find((item) => item.id === productId);
  if (!product) {
    return;
  }

  document.getElementById("managed-product-id").value = product.id;
  document.getElementById("managed-product-title").value = product.title || "";
  document.getElementById("managed-product-category").value = product.categoryId || "";
  document.getElementById("managed-product-price").value = product.price || "";
  document.getElementById("managed-product-item-count").value = product.itemCount || 1;
  document.getElementById("managed-product-weight").value = product.weightKg || "";
  document.getElementById("managed-product-length").value = product.dimensions?.lengthCm || "";
  document.getElementById("managed-product-width").value = product.dimensions?.widthCm || "";
  document.getElementById("managed-product-height").value = product.dimensions?.heightCm || "";
  document.getElementById("managed-product-image").value = product.imageUrl || "";
  document.getElementById("managed-product-short-description").value = product.shortDescription || "";
  document.getElementById("managed-product-description").value = product.description || "";
  document.getElementById("product-form-title").textContent = `Editar ${product.title}`;
}

function resetProductForm() {
  document.getElementById("product-management-form")?.reset();
  const hiddenId = document.getElementById("managed-product-id");
  if (hiddenId) {
    hiddenId.value = "";
  }
  const title = document.getElementById("product-form-title");
  if (title) {
    title.textContent = "Cadastrar produto";
  }
  setFeedback("products-feedback", "");
}

async function submitProductForm(event) {
  event.preventDefault();

  const productId = document.getElementById("managed-product-id").value.trim();
  const payload = {
    title: document.getElementById("managed-product-title").value.trim(),
    categoryId: document.getElementById("managed-product-category").value,
    price: Number(document.getElementById("managed-product-price").value),
    itemCount: Number(document.getElementById("managed-product-item-count").value),
    weightKg: Number(document.getElementById("managed-product-weight").value),
    lengthCm: Number(document.getElementById("managed-product-length").value),
    widthCm: Number(document.getElementById("managed-product-width").value),
    heightCm: Number(document.getElementById("managed-product-height").value),
    imageUrl: document.getElementById("managed-product-image").value.trim(),
    shortDescription: document.getElementById("managed-product-short-description").value.trim(),
    description: document.getElementById("managed-product-description").value.trim()
  };

  try {
    if (productId) {
      await api(`/api/products/${productId}`, { method: "PATCH", body: JSON.stringify(payload) });
      setFeedback("products-feedback", "Produto atualizado.");
    } else {
      await api("/api/products", { method: "POST", body: JSON.stringify(payload) });
      setFeedback("products-feedback", "Produto cadastrado.");
    }
    resetProductForm();
    await loadDashboard();
  } catch (error) {
    setFeedback("products-feedback", error.message);
  }
}

async function deleteProduct(productId) {
  const product = dashboardProducts.find((item) => item.id === productId);
  if (!product) {
    return;
  }
  if (!window.confirm(`Excluir o produto ${product.title}?`)) {
    return;
  }
  try {
    await api(`/api/products/${productId}`, { method: "DELETE" });
    await loadDashboard();
  } catch (error) {
    setFeedback("products-feedback", error.message);
  }
}

function renderCouponsList() {
  const container = document.getElementById("dashboard-coupons-list");
  if (!container) {
    return;
  }

  container.innerHTML = dashboardCoupons.length
    ? dashboardCoupons
        .map((coupon) => `
          <div class="message-card">
            <strong>${escapeHtml(coupon.code)}</strong>
            <p>${coupon.type === "fixed" ? currencyFormatter.format(coupon.value || 0) : `${coupon.value || 0}%`} • Pedido mínimo ${currencyFormatter.format(coupon.minOrderValue || 0)}</p>
            <div class="table-actions">
              <button class="btn btn-outline coupon-edit" data-coupon-id="${coupon.id}" type="button">Editar</button>
              <button class="btn btn-outline btn-danger-soft coupon-delete" data-coupon-id="${coupon.id}" type="button">Excluir</button>
            </div>
          </div>
        `)
        .join("")
    : '<p class="empty-state">Nenhum cupom cadastrado.</p>';

  container.querySelectorAll(".coupon-edit").forEach((button) => {
    button.addEventListener("click", () => startCouponEdit(button.dataset.couponId));
  });
  container.querySelectorAll(".coupon-delete").forEach((button) => {
    button.addEventListener("click", () => deleteCoupon(button.dataset.couponId));
  });
}

function startCouponEdit(couponId) {
  const coupon = dashboardCoupons.find((item) => item.id === couponId);
  if (!coupon) {
    return;
  }
  document.getElementById("managed-coupon-id").value = coupon.id;
  document.getElementById("managed-coupon-code").value = coupon.code || "";
  document.getElementById("managed-coupon-type").value = coupon.type || "percent";
  document.getElementById("managed-coupon-value").value = coupon.value || 0;
  document.getElementById("managed-coupon-min-order").value = coupon.minOrderValue || 0;
}

function resetCouponForm() {
  document.getElementById("coupon-management-form")?.reset();
  const hiddenId = document.getElementById("managed-coupon-id");
  if (hiddenId) {
    hiddenId.value = "";
  }
  setFeedback("coupons-feedback", "");
}

async function submitCouponForm(event) {
  event.preventDefault();
  const couponId = document.getElementById("managed-coupon-id").value.trim();
  const payload = {
    code: document.getElementById("managed-coupon-code").value.trim(),
    type: document.getElementById("managed-coupon-type").value,
    value: Number(document.getElementById("managed-coupon-value").value),
    minOrderValue: Number(document.getElementById("managed-coupon-min-order").value || 0)
  };

  try {
    if (couponId) {
      await api(`/api/coupons/${couponId}`, { method: "PATCH", body: JSON.stringify(payload) });
      setFeedback("coupons-feedback", "Cupom atualizado.");
    } else {
      await api("/api/coupons", { method: "POST", body: JSON.stringify(payload) });
      setFeedback("coupons-feedback", "Cupom cadastrado.");
    }
    resetCouponForm();
    await loadDashboard();
  } catch (error) {
    setFeedback("coupons-feedback", error.message);
  }
}

async function deleteCoupon(couponId) {
  if (!window.confirm("Excluir este cupom?")) {
    return;
  }
  try {
    await api(`/api/coupons/${couponId}`, { method: "DELETE" });
    await loadDashboard();
  } catch (error) {
    setFeedback("coupons-feedback", error.message);
  }
}

async function submitCategoryForm(event) {
  event.preventDefault();
  const payload = {
    name: document.getElementById("managed-category-name").value.trim(),
    description: document.getElementById("managed-category-description").value.trim()
  };
  try {
    await api("/api/categories", { method: "POST", body: JSON.stringify(payload) });
    event.currentTarget.reset();
    setFeedback("categories-feedback", "Categoria cadastrada.");
    await loadDashboard();
  } catch (error) {
    setFeedback("categories-feedback", error.message);
  }
}

function renderAnalyticsList() {
  const container = document.getElementById("dashboard-analytics-list");
  if (!container) {
    return;
  }

  const ranking = (dashboardAnalytics.revenueByProduct || []).slice(0, 6);
  const statuses = dashboardAnalytics.statusBreakdown || [];

  container.innerHTML = `
    <div class="message-card">
      <strong>Ranking de vendas</strong>
      <p>${ranking.map((item) => `${escapeHtml(item.label)}: ${currencyFormatter.format(item.revenue || 0)}`).join(" • ") || "Sem vendas registradas ainda."}</p>
    </div>
    <div class="message-card">
      <strong>Status dos pedidos</strong>
      <p>${statuses.map((item) => `${labelStatus(item.status)}: ${item.total}`).join(" • ") || "Sem pedidos no momento."}</p>
    </div>
  `;
}

async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } finally {
    window.location.href = "/login.html";
  }
}

function setFeedback(id, message) {
  const element = document.getElementById(id);
  if (element) {
    element.textContent = message;
  }
}

function labelRole(role) {
  const labels = {
    customer: "Cliente",
    seller: "Vendedor",
    admin: "Administrador"
  };
  return labels[role] || role;
}

function labelStatus(status) {
  const labels = {
    new: "Novo atendimento",
    quoted: "Valor enviado",
    awaiting_payment: "Aguardando pagamento",
    pending: "Aguardando pagamento",
    paid: "Pagamento confirmado",
    processing: "Em separação",
    shipped: "Pedido postado",
    finished: "Concluído",
    cancelled: "Cancelado"
  };
  return labels[status] || status;
}

function labelPayment(status) {
  const labels = {
    awaiting_payment: "Aguardando pagamento",
    pending: "Pendente",
    in_process: "Em análise",
    paid: "Pago",
    approved: "Aprovado",
    rejected: "Recusado",
    refunded: "Estornado",
    cancelled: "Cancelado"
  };
  return labels[status] || status;
}

function derivePaymentStatus(status) {
  if (status === "quoted") return "awaiting_payment";
  if (status === "awaiting_payment") return "awaiting_payment";
  if (["paid", "processing", "shipped", "finished"].includes(status)) return "paid";
  if (status === "cancelled") return "cancelled";
  return "awaiting_payment";
}

function statusClass(status) {
  if (["paid", "finished", "shipped"].includes(status)) {
    return "success";
  }
  if (status === "cancelled") {
    return "danger";
  }
  return "warning";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
