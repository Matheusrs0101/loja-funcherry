const page = document.body.dataset.page;
const currencyFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL"
});

const packagesMap = {
  "preliminares-3": {
    id: "preliminares-3",
    title: "Caixa Preliminares 3",
    price: 49.9,
    itemsLabel: "3 itens surpresa",
    description: "Seleção leve e divertida para começar ou presentear."
  },
  "tentacao-5": {
    id: "tentacao-5",
    title: "Caixa Tentação 5",
    price: 89.9,
    itemsLabel: "5 itens surpresa",
    description: "Mais variedade para surpreender com conforto e discrição."
  },
  "seducao-10": {
    id: "seducao-10",
    title: "Caixa Sedução 10",
    price: 169.9,
    itemsLabel: "10 itens surpresa",
    description: "A mais pedida, com excelente equilíbrio entre valor e experiência."
  },
  "luxuria-15": {
    id: "luxuria-15",
    title: "Caixa Luxúria 15",
    price: 239.9,
    itemsLabel: "15 itens surpresa",
    description: "Experiência premium com a percepção mais completa da marca."
  }
};

const CART_STORAGE_KEY = "funcherry_cart_v2";
let currentUser = null;
let currentQuote = null;
let appliedCoupon = null;
let selectedOrderId = null;
let customerOrders = [];
let customerRefreshTimer = null;
let autofillRequestToken = 0;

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
  bootstrap().catch((error) => console.error(error));
});

async function bootstrap() {
  if (window.location.protocol === "file:") {
    showLocalServerWarning();
    return;
  }

  await loadStorefrontData();
  await hydrateUser();
  updateCartCount();

  if (page === "store") {
    wireStorePage();
  }

  if (page === "login") {
    wireLoginPage();
  }

  if (page === "cart") {
    wireCartPage();
    await handlePaymentReturn();
    await loadCustomerOrders();
    startCustomerAutoRefresh();
  }
}

async function loadStorefrontData() {
  try {
    const storefront = await api("/api/storefront");
    if (!Array.isArray(storefront.products)) {
      return;
    }

    Object.keys(packagesMap).forEach((key) => delete packagesMap[key]);
    storefront.products.forEach((product) => {
      packagesMap[product.id] = {
        id: product.id,
        title: product.title,
        price: Number(product.price || 0),
        itemsLabel: `${product.itemCount || 1} itens surpresa`,
        description: product.shortDescription || product.description || "",
        featured: Boolean(product.featured)
      };
    });
  } catch (error) {
    console.warn("Storefront fallback ativo:", error);
  }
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

function showLocalServerWarning() {
  const message = "Abra o site pelo servidor local em http://127.0.0.1:3000 ou http://localhost:3000.";
  setFeedback("checkout-feedback", message);
  setFeedback("login-feedback", message);
  setFeedback("register-feedback", message);
}

async function hydrateUser() {
  try {
    currentUser = await api("/api/auth/me");
    identifyFirebaseUser(currentUser);
    trackFirebaseEvent("session_restored", { role: currentUser.role || "customer" });
  } catch (error) {
    currentUser = null;
  }

  const userChip = document.getElementById("user-chip");
  const loginLink = document.getElementById("login-link");
  const logoutButton = document.getElementById("logout-button");

  if (userChip) {
    userChip.textContent = currentUser ? `${currentUser.name} • ${labelRole(currentUser.role)}` : "Visitante";
  }

  if (loginLink) {
    loginLink.classList.toggle("hidden", Boolean(currentUser));
  }

  if (logoutButton) {
    logoutButton.classList.toggle("hidden", !currentUser);
    logoutButton.addEventListener("click", logout);
  }
}

function wireStorePage() {
  renderStoreProducts();
  document.querySelectorAll(".add-to-cart").forEach((button) => {
    button.addEventListener("click", () => {
      addPackageToCart(button.dataset.package);
      window.location.href = "/carrinho.html";
    });
  });
}

function renderStoreProducts() {
  const container = document.getElementById("store-products-grid");
  if (!container) {
    return;
  }

  const products = Object.values(packagesMap);
  container.innerHTML = products
    .map((product) => `
      <article class="plan-card product-card ${product.featured ? "featured" : ""}">
        ${product.featured ? '<span class="badge">Mais vendida</span>' : ""}
        <span class="plan-top">Produto FunCherry</span>
        <h3>${escapeHtml(product.title)}</h3>
        <div class="price">${currencyFormatter.format(product.price)}</div>
        <p>${escapeHtml(product.description || "Cesta especial da FunCherry.")}</p>
        <ul>
          <li>${escapeHtml(product.itemsLabel)}</li>
          <li>Envio discreto</li>
          <li>Checkout com endereço seguro</li>
          <li>Pagamento e acompanhamento online</li>
        </ul>
        <div class="product-card-actions">
          <button class="btn btn-primary full add-to-cart" data-package="${product.id}" type="button">Adicionar à sacola</button>
        </div>
      </article>
    `)
    .join("");
}

function wireLoginPage() {
  const loginForm = document.getElementById("login-form");
  const registerForm = document.getElementById("register-form");
  const registerCep = document.getElementById("register-cep");

  registerCep?.addEventListener("blur", () => autofillAddressFields({
    cep: "register-cep",
    street: "register-street",
    district: "register-district",
    city: "register-city",
    state: "register-state",
    feedbackId: "register-feedback"
  }));

  if (loginForm) {
    loginForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      setFeedback("login-feedback", "Entrando...");

      try {
        const payload = Object.fromEntries(new FormData(loginForm).entries());
        const user = await api("/api/auth/login", {
          method: "POST",
          body: JSON.stringify(payload)
        });
        identifyFirebaseUser(user);
        trackFirebaseEvent("login", { role: user.role || "customer" });
        redirectAfterAuth(user);
      } catch (error) {
        setFeedback("login-feedback", error.message);
      }
    });
  }

  if (registerForm) {
    registerForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      setFeedback("register-feedback", "Criando conta...");

      try {
        const payload = Object.fromEntries(new FormData(registerForm).entries());
        const user = await api("/api/auth/register", {
          method: "POST",
          body: JSON.stringify(payload)
        });
        identifyFirebaseUser(user);
        trackFirebaseEvent("sign_up", { role: user.role || "customer" });
        redirectAfterAuth(user);
      } catch (error) {
        setFeedback("register-feedback", error.message);
      }
    });
  }
}

function wireCartPage() {
  renderCartPanel();
  syncSummary();
  wireCheckoutForm();
  wireProfileFormActions();
  fillCheckoutFromUser();
  toggleCheckoutAvailability();
}

function wireCheckoutForm() {
  const quoteButton = document.getElementById("quote-button");
  const checkoutForm = document.getElementById("checkout-form");
  const cepInput = document.getElementById("customerCep");
  const applyCouponButton = document.getElementById("apply-coupon-button");

  quoteButton?.addEventListener("click", quoteShipping);
  checkoutForm?.addEventListener("submit", submitOrder);
  applyCouponButton?.addEventListener("click", applyCouponCode);
  cepInput?.addEventListener("blur", () => autofillAddressFields({
    cep: "customerCep",
    street: "customerAddress",
    district: "customerDistrict",
    city: "customerCity",
    state: "customerState",
    feedbackId: "checkout-feedback"
  }));
}

function wireProfileFormActions() {
  const editButton = document.getElementById("toggle-address-edit");
  const saveProfileButton = document.getElementById("save-profile-button");

  editButton?.addEventListener("click", () => {
    document.querySelectorAll("#address-card input").forEach((input) => {
      input.removeAttribute("readonly");
    });
    setFeedback("checkout-feedback", "Você pode ajustar o endereço antes de finalizar.");
  });

  saveProfileButton?.addEventListener("click", async () => {
    if (!currentUser || currentUser.role !== "customer") {
      window.location.href = "/login.html?next=/carrinho.html";
      return;
    }

    try {
      const payload = getProfilePayloadFromCheckout();
      currentUser = await api("/api/account/profile", {
        method: "PATCH",
        body: JSON.stringify(payload)
      });
      setFeedback("checkout-feedback", "Endereço salvo no cadastro.");
    } catch (error) {
      setFeedback("checkout-feedback", error.message);
    }
  });
}

function getStoredCart() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) || "null");
    if (!parsed || !packagesMap[parsed.packageId]) {
      return null;
    }
    return parsed;
  } catch (error) {
    return null;
  }
}

function setStoredCart(cart) {
  if (!cart) {
    window.localStorage.removeItem(CART_STORAGE_KEY);
  } else {
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
  }
  updateCartCount();
}

function addPackageToCart(packageId) {
  const item = packagesMap[packageId];
  if (!item) {
    return;
  }
  setStoredCart({ packageId: item.id, quantity: 1 });
  trackFirebaseEvent("add_to_cart", { package_id: packageId });
}

function updateCartCount() {
  const cart = getStoredCart();
  const count = cart ? Number(cart.quantity || 1) : 0;
  const counter = document.getElementById("cart-count");
  if (counter) {
    counter.textContent = String(count);
  }
}

function renderCartPanel() {
  const panel = document.getElementById("cart-panel");
  if (!panel) {
    return;
  }

  const cart = getStoredCart();
  if (!cart) {
    panel.innerHTML = `
      <div class="message-card empty-cart-card">
        <strong>Sua sacola está vazia</strong>
        <p>Escolha uma das cestas na loja para seguir com a compra.</p>
        <a href="/" class="btn btn-primary">Ver produtos</a>
      </div>
    `;
    return;
  }

  const item = packagesMap[cart.packageId];
  panel.innerHTML = `
    <article class="order-card cart-product-card">
      <div class="order-item">
        <div>
          <strong>${item.title}</strong>
          <p>${item.description}</p>
        </div>
        <span class="status-pill info">${item.itemsLabel}</span>
      </div>
      <div class="order-item">
        <span>Subtotal</span>
        <strong>${currencyFormatter.format(item.price)}</strong>
      </div>
      <div class="order-actions">
        <a href="/" class="btn btn-outline">Continuar comprando</a>
        <button class="btn btn-outline" id="clear-cart-button" type="button">Trocar cesta</button>
      </div>
    </article>
  `;

  document.getElementById("clear-cart-button")?.addEventListener("click", () => {
    setStoredCart(null);
    currentQuote = null;
    appliedCoupon = null;
    renderCartPanel();
    syncSummary();
    renderShippingOptions([]);
  });
}

function toggleCheckoutAvailability() {
  const cart = getStoredCart();
  const authCard = document.getElementById("checkout-auth-card");
  const authMessage = document.getElementById("checkout-auth-message");
  const saveProfileButton = document.getElementById("save-profile-button");

  if (authCard) {
    authCard.classList.toggle("hidden", Boolean(currentUser));
  }

  if (authMessage && currentUser) {
    authMessage.textContent = `Você está comprando como ${currentUser.name}. Confira os dados antes de seguir.`;
  }

  if (saveProfileButton) {
    saveProfileButton.classList.toggle("hidden", !currentUser || currentUser.role !== "customer");
  }

  if (!cart) {
    setFeedback("checkout-feedback", "Escolha uma cesta antes de finalizar.");
  }
}

function fillCheckoutFromUser() {
  if (!currentUser || currentUser.role !== "customer") {
    return;
  }

  const address = currentUser.defaultAddress || {};
  setInputValue("customerName", currentUser.name || "");
  setInputValue("customerPhone", currentUser.phone || "");
  setInputValue("recipientName", currentUser.defaultRecipientName || currentUser.name || "");
  setInputValue("customerCep", address.cep || "");
  setInputValue("customerAddress", address.street || address.address || "");
  setInputValue("customerNumber", address.number || "");
  setInputValue("customerComplement", address.complement || "");
  setInputValue("customerDistrict", address.district || "");
  setInputValue("customerCity", address.city || "");
  setInputValue("customerState", address.state || "");
  setInputValue("deliveryReference", address.reference || "");
}

function setInputValue(id, value) {
  const input = document.getElementById(id);
  if (input && !input.value) {
    input.value = value;
  }
}

async function autofillAddressFields(map) {
  const cepField = document.getElementById(map.cep);
  if (!cepField) {
    return;
  }

  const cep = String(cepField.value || "").replace(/\D/g, "");
  if (cep.length !== 8) {
    return;
  }

  const requestToken = ++autofillRequestToken;

  try {
    setFeedback(map.feedbackId, "Buscando endereço pelo CEP...");
    const result = await api("/api/shipping/address", {
      method: "POST",
      body: JSON.stringify({ cep })
    });

    if (requestToken !== autofillRequestToken) {
      return;
    }

    const street = document.getElementById(map.street);
    const district = document.getElementById(map.district);
    const city = document.getElementById(map.city);
    const state = document.getElementById(map.state);

    if (street && result.street) street.value = result.street;
    if (district && result.district) district.value = result.district;
    if (city && result.city) city.value = result.city;
    if (state && result.state) state.value = result.state;

    setFeedback(map.feedbackId, `Endereço localizado${result.source ? ` via ${result.source}` : ""}.`);
  } catch (error) {
    if (requestToken !== autofillRequestToken) {
      return;
    }
    setFeedback(map.feedbackId, error.message);
  }
}

async function quoteShipping() {
  const cart = getStoredCart();
  const item = cart ? packagesMap[cart.packageId] : null;
  const cepInput = document.getElementById("customerCep");

  if (!item) {
    setFeedback("checkout-feedback", "Escolha uma cesta antes de calcular o frete.");
    return;
  }

  setFeedback("checkout-feedback", "Simulando PAC e SEDEX...");

  try {
    const result = await api("/api/shipping/quote", {
      method: "POST",
      body: JSON.stringify({
        cep: cepInput?.value,
        packageId: item.id
      })
    });

    const options = Array.isArray(result.options) ? result.options : [result].filter(Boolean);
    currentQuote = options[0] || null;
    renderShippingOptions(options);
    syncSummary();
    const resultElement = document.getElementById("quote-result");
    const noteElement = document.getElementById("shipping-note");
    if (resultElement) {
      resultElement.textContent = result.providerLabel || "Simulação concluída.";
    }
    if (noteElement) {
      noteElement.textContent = result.note || "Escolha a modalidade de entrega antes de pagar.";
    }
    setFeedback("checkout-feedback", "Frete calculado. Escolha entre PAC e SEDEX para continuar.");
  } catch (error) {
    setFeedback("checkout-feedback", error.message);
  }
}

function renderShippingOptions(options) {
  const container = document.getElementById("shipping-options");
  if (!container) {
    return;
  }

  if (!options.length) {
    container.innerHTML = '<p class="empty-state">As opções de frete vão aparecer aqui.</p>';
    return;
  }

  container.innerHTML = options.map((option, index) => `
    <label class="shipping-option ${currentQuote?.quoteId === option.quoteId ? "selected" : ""}">
      <input type="radio" name="shipping-option" value="${option.quoteId}" ${index === 0 ? "checked" : ""} />
      <div>
        <strong>${option.service || option.serviceCode || "Entrega"}</strong>
        <p>${option.deadlineLabel}</p>
      </div>
      <span>${currencyFormatter.format(option.price)}</span>
    </label>
  `).join("");

  container.querySelectorAll('input[name="shipping-option"]').forEach((input) => {
    input.addEventListener("change", () => {
      currentQuote = options.find((option) => option.quoteId === input.value) || options[0] || null;
      renderShippingOptions(options);
      syncSummary();
    });
  });
}

function syncSummary() {
  const cart = getStoredCart();
  const item = cart ? packagesMap[cart.packageId] : null;
  const shippingPrice = currentQuote ? Number(currentQuote.price || 0) : 0;
  const subtotal = item ? Number(item.price || 0) : 0;
  const discount = appliedCoupon
    ? appliedCoupon.type === "fixed"
      ? Math.min(Number(appliedCoupon.value || 0), subtotal)
      : subtotal * (Number(appliedCoupon.value || 0) / 100)
    : 0;
  const total = Math.max(subtotal - discount, 0) + shippingPrice;

  const summaryTitle = document.getElementById("summary-title");
  const summaryItems = document.getElementById("summary-items");
  const summaryPrice = document.getElementById("summary-price");
  const summaryShipping = document.getElementById("summary-shipping");
  const summaryTotal = document.getElementById("summary-total");
  const summaryShippingService = document.getElementById("summary-shipping-service");
  const shippingNote = document.getElementById("shipping-note");

  if (summaryTitle) summaryTitle.textContent = item ? item.title : "Sacola FunCherry";
  if (summaryItems) summaryItems.textContent = item ? item.itemsLabel : "Aguardando seleção";
  if (summaryPrice) summaryPrice.textContent = currencyFormatter.format(subtotal);
  if (summaryShipping) summaryShipping.textContent = currentQuote ? currencyFormatter.format(shippingPrice) : "A calcular";
  if (summaryTotal) summaryTotal.textContent = currencyFormatter.format(total);
  if (summaryShippingService) summaryShippingService.textContent = currentQuote ? `${currentQuote.service || currentQuote.serviceCode} • ${currentQuote.deadlineLabel}` : "Escolha PAC ou SEDEX";
  if (shippingNote && appliedCoupon) {
    shippingNote.textContent = `Cupom aplicado: ${appliedCoupon.code}. Desconto de ${currencyFormatter.format(discount)} antes do frete.`;
  } else if (shippingNote) {
    shippingNote.textContent = "O cliente vê o endereço do cadastro e pode editar antes do pagamento.";
  }
}

async function applyCouponCode() {
  const cart = getStoredCart();
  const item = cart ? packagesMap[cart.packageId] : null;
  const input = document.getElementById("couponCode");
  if (!input || !item) {
    return;
  }

  try {
    appliedCoupon = await api("/api/coupons/validate", {
      method: "POST",
      body: JSON.stringify({
        code: input.value,
        subtotal: item.price
      })
    });
    setFeedback("coupon-feedback", `Cupom ${appliedCoupon.code} aplicado com sucesso.`);
    syncSummary();
  } catch (error) {
    appliedCoupon = null;
    setFeedback("coupon-feedback", error.message);
    syncSummary();
  }
}

async function submitOrder(event) {
  event.preventDefault();

  const cart = getStoredCart();
  if (!cart) {
    setFeedback("checkout-feedback", "Sua sacola está vazia.");
    return;
  }

  if (!currentUser) {
    window.location.href = "/login.html?next=/carrinho.html";
    return;
  }

  if (!currentQuote) {
    setFeedback("checkout-feedback", "Simule e escolha o frete antes de pagar.");
    return;
  }

  const payload = Object.fromEntries(new FormData(event.currentTarget).entries());
  payload.packageId = cart.packageId;
  payload.quoteId = currentQuote.quoteId;
  payload.couponCode = appliedCoupon?.code || payload.couponCode || "";

  setFeedback("checkout-feedback", "Criando pedido e preparando o pagamento...");

  try {
    const result = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    selectedOrderId = result.id;
    setStoredCart(null);
    currentQuote = null;
    renderShippingOptions([]);
    renderCartPanel();
    syncSummary();
    await loadCustomerOrders();
    renderOrderDetails(customerOrders.find((item) => item.id === selectedOrderId) || result);
    await loadChat(selectedOrderId);
    setFeedback(
      "checkout-feedback",
      result.paymentMode === "mock"
        ? "Pedido criado. Use o botão de simulação nos pedidos para aprovar o pagamento de teste."
        : "Pedido criado. Use o botão de pagamento no pedido para concluir o checkout."
    );
    document.getElementById("pedidos")?.scrollIntoView({ behavior: "smooth" });
  } catch (error) {
    setFeedback("checkout-feedback", error.message);
  }
}

function getProfilePayloadFromCheckout() {
  return {
    name: document.getElementById("customerName")?.value || currentUser?.name || "",
    phone: document.getElementById("customerPhone")?.value || currentUser?.phone || "",
    defaultRecipientName: document.getElementById("recipientName")?.value || "",
    cep: document.getElementById("customerCep")?.value || "",
    street: document.getElementById("customerAddress")?.value || "",
    number: document.getElementById("customerNumber")?.value || "",
    complement: document.getElementById("customerComplement")?.value || "",
    district: document.getElementById("customerDistrict")?.value || "",
    city: document.getElementById("customerCity")?.value || "",
    state: document.getElementById("customerState")?.value || "",
    reference: document.getElementById("deliveryReference")?.value || ""
  };
}

async function handlePaymentReturn() {
  if (page !== "cart") {
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const orderId = params.get("orderId");
  const paymentReturn = params.get("paymentReturn");
  const paymentId = params.get("payment_id");

  if (!orderId || !currentUser || currentUser.role !== "customer") {
    return;
  }

  selectedOrderId = orderId;

  if (paymentId) {
    try {
      await api(`/api/orders/${orderId}/payment-status/sync`, {
        method: "POST",
        body: JSON.stringify({ paymentId })
      });
      setFeedback("checkout-feedback", "Retorno do pagamento recebido. Já atualizamos o pedido.");
    } catch (error) {
      setFeedback("checkout-feedback", error.message);
    }
  } else if (paymentReturn) {
    setFeedback("checkout-feedback", "Voltamos do pagamento. O status mais recente aparecerá na área do pedido.");
  }

  const cleanUrl = `${window.location.pathname}${window.location.hash || "#pedidos"}`;
  window.history.replaceState({}, document.title, cleanUrl);
}

async function loadCustomerOrders() {
  const ordersPanel = document.getElementById("orders-panel");
  if (!ordersPanel || !currentUser || currentUser.role !== "customer") {
    return;
  }

  try {
    customerOrders = await api("/api/orders/me");

    if (!customerOrders.length) {
      ordersPanel.innerHTML = '<p class="empty-state">Você ainda não tem pedidos criados.</p>';
      renderOrderDetails(null);
      renderCustomerNotifications([]);
      return;
    }

    ordersPanel.innerHTML = customerOrders.map((order) => `
      <article class="order-card">
        <div class="order-item">
          <div>
            <strong>${order.id}</strong>
            <p>${order.package.title}</p>
          </div>
          <span class="status-pill ${statusClass(order.status)}">${labelStatus(order.status)}</span>
        </div>
        <div class="order-item">
          <span>Total</span>
          <strong>${currencyFormatter.format(order.total)}</strong>
        </div>
        <div class="order-item">
          <span>Frete</span>
          <strong>${order.shippingQuote.service || order.shippingService || "Entrega"} • ${currencyFormatter.format(order.shippingQuote.price)}</strong>
        </div>
        <div class="order-item">
          <span>Pagamento</span>
          <strong>${labelPayment(order.paymentStatus)}</strong>
        </div>
        <div class="order-actions">
          <button class="btn btn-outline order-chat-button" data-order-id="${order.id}" type="button">Ver pedido</button>
          ${renderOrderPaymentActions(order)}
        </div>
      </article>
    `).join("");

    bindOrderActionButtons();

    if (!selectedOrderId) {
      selectedOrderId = customerOrders[0].id;
    }

    renderOrderDetails(customerOrders.find((item) => item.id === selectedOrderId));
    await loadCustomerNotifications();
    wireChatForm();
    await loadChat(selectedOrderId);
  } catch (error) {
    ordersPanel.innerHTML = `<p class="empty-state">${error.message}</p>`;
  }
}

function bindOrderActionButtons() {
  document.querySelectorAll(".order-chat-button").forEach((button) => {
    button.addEventListener("click", async () => {
      selectedOrderId = button.dataset.orderId;
      renderOrderDetails(customerOrders.find((item) => item.id === selectedOrderId));
      await loadChat(selectedOrderId);
    });
  });

  document.querySelectorAll(".order-pay-button").forEach((button) => {
    button.addEventListener("click", () => {
      const order = customerOrders.find((item) => item.id === button.dataset.orderId);
      if (order?.checkoutUrl) {
        window.open(order.checkoutUrl, "_blank", "noopener");
      }
    });
  });

  document.querySelectorAll(".order-payment-refresh").forEach((button) => {
    button.addEventListener("click", async () => {
      await refreshPayment(button.dataset.orderId);
    });
  });

  document.querySelectorAll(".order-mock-pay-button").forEach((button) => {
    button.addEventListener("click", async () => {
      await approveMockPayment(button.dataset.orderId);
    });
  });
}

function renderOrderPaymentActions(order) {
  const actions = [];
  if (order.checkoutUrl && !isPaidPayment(order.paymentStatus)) {
    actions.push(`<button class="btn btn-primary order-pay-button" data-order-id="${order.id}" type="button">Pagar agora</button>`);
  }
  if (!isPaidPayment(order.paymentStatus)) {
    actions.push(`<button class="btn btn-outline order-payment-refresh" data-order-id="${order.id}" type="button">Atualizar pagamento</button>`);
  }
  if (order.paymentMode === "mock" && !isPaidPayment(order.paymentStatus)) {
    actions.push(`<button class="btn btn-outline order-mock-pay-button" data-order-id="${order.id}" type="button">Simular aprovação</button>`);
  }
  return actions.join("");
}

function renderOrderDetails(order) {
  const trackingSummary = document.getElementById("tracking-summary");
  const timelineList = document.getElementById("timeline-list");

  if (!trackingSummary || !timelineList) {
    return;
  }

  if (!order) {
    trackingSummary.innerHTML = `
      <div><span>Rastreio</span><strong>Aguardando postagem</strong></div>
      <div><span>Status</span><strong>Aguardando seleção</strong></div>
    `;
    timelineList.innerHTML = '<p class="empty-state">A linha do tempo vai aparecer aqui.</p>';
    return;
  }

  trackingSummary.innerHTML = `
    <div><span>Destinatário</span><strong>${order.recipientName || order.customerName}</strong></div>
    <div><span>Pagamento</span><strong>${labelPayment(order.paymentStatus)}</strong></div>
    <div><span>Entrega</span><strong>${order.shippingQuote.service || order.shippingService || "Entrega"}</strong></div>
    ${order.checkoutUrl && !isPaidPayment(order.paymentStatus) ? `<div><span>Checkout</span><strong><a href="${order.checkoutUrl}" target="_blank" rel="noopener">Abrir pagamento</a></strong></div>` : ""}
    ${order.trackingUrl ? `<div><span>Rastreio</span><strong><a href="${order.trackingUrl}" target="_blank" rel="noopener">Acompanhar envio</a></strong></div>` : `<div><span>Rastreio</span><strong>${order.trackingCode || "Aguardando postagem"}</strong></div>`}
  `;

  const history = Array.isArray(order.statusHistory) ? [...order.statusHistory].reverse() : [];
  timelineList.innerHTML = history.length
    ? history.map((entry) => `
        <div class="message-card">
          <strong>${entry.label || labelStatus(entry.status)}</strong>
          <p>${entry.note || "Atualização registrada pela equipe."}</p>
          <span class="chat-meta">${new Date(entry.createdAt).toLocaleString("pt-BR")}</span>
        </div>
      `).join("")
    : '<p class="empty-state">A linha do tempo vai aparecer aqui.</p>';
}

async function loadCustomerNotifications() {
  if (!currentUser || currentUser.role !== "customer") {
    return;
  }

  try {
    const notifications = await api("/api/notifications/me");
    renderCustomerNotifications(notifications);
  } catch (error) {
    renderCustomerNotifications([]);
  }
}

function renderCustomerNotifications(notifications) {
  const container = document.getElementById("customer-notifications");
  if (!container) {
    return;
  }

  const filtered = selectedOrderId
    ? notifications.filter((item) => item.orderId === selectedOrderId).slice(0, 8)
    : notifications.slice(0, 8);

  container.innerHTML = filtered.length
    ? filtered.map((notification) => `
        <div class="message-card">
          <strong>${notification.title}</strong>
          <p>${notification.message}</p>
          <span class="chat-meta">${new Date(notification.createdAt).toLocaleString("pt-BR")}</span>
        </div>
      `).join("")
    : '<p class="empty-state">As notificações do pedido vão aparecer aqui.</p>';
}

function startCustomerAutoRefresh() {
  if (!currentUser || currentUser.role !== "customer" || customerRefreshTimer) {
    return;
  }

  customerRefreshTimer = window.setInterval(async () => {
    try {
      await loadCustomerOrders();
    } catch (error) {
      console.warn(error);
    }
  }, 20000);
}

function wireChatForm() {
  const chatForm = document.getElementById("chat-form");
  const chatInput = document.getElementById("chat-input");
  const chatSubmit = document.getElementById("chat-submit");

  if (!chatForm || chatForm.dataset.bound) {
    return;
  }

  chatInput.disabled = false;
  chatSubmit.disabled = false;

  chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selectedOrderId) {
      return;
    }

    try {
      await api("/api/chats", {
        method: "POST",
        body: JSON.stringify({
          orderId: selectedOrderId,
          text: chatInput.value
        })
      });
      chatInput.value = "";
      await loadChat(selectedOrderId);
    } catch (error) {
      setFeedback("checkout-feedback", error.message);
    }
  });

  chatForm.dataset.bound = "true";
}

async function loadChat(orderId) {
  const chatMessages = document.getElementById("chat-messages");
  const chatOrderLabel = document.getElementById("chat-order-label");

  if (!chatMessages || !orderId) {
    return;
  }

  try {
    const messages = await api(`/api/chats?orderId=${orderId}`);
    chatOrderLabel.textContent = `Pedido ${orderId}`;
    chatMessages.innerHTML = messages.length
      ? messages.map((message) => `
          <div class="chat-bubble ${message.authorId === currentUser.id ? "mine" : ""}">
            <strong>${message.authorName}</strong>
            <p>${escapeHtml(message.text)}</p>
            <span class="chat-meta">${new Date(message.createdAt).toLocaleString("pt-BR")}</span>
          </div>
        `).join("")
      : '<p class="empty-state">Nenhuma mensagem ainda.</p>';
  } catch (error) {
    chatMessages.innerHTML = `<p class="empty-state">${error.message}</p>`;
  }
}

async function refreshPayment(orderId) {
  try {
    const order = customerOrders.find((item) => item.id === orderId);
    const endpoint = order?.paymentId
      ? `/api/orders/${orderId}/payment-status/sync`
      : `/api/orders/${orderId}/payment-link`;

    await api(endpoint, { method: "POST" });
    await loadCustomerOrders();
    if (selectedOrderId === orderId) {
      renderOrderDetails(customerOrders.find((item) => item.id === orderId));
      await loadChat(orderId);
    }
    setFeedback("checkout-feedback", order?.paymentId ? "Status do pagamento atualizado." : "Link de pagamento renovado.");
  } catch (error) {
    setFeedback("checkout-feedback", error.message);
  }
}

async function approveMockPayment(orderId) {
  try {
    await api(`/api/orders/${orderId}/payments/mock/approve`, { method: "POST" });
    await loadCustomerOrders();
    if (selectedOrderId === orderId) {
      renderOrderDetails(customerOrders.find((item) => item.id === orderId));
      await loadChat(orderId);
    }
    setFeedback("checkout-feedback", "Pagamento de teste aprovado.");
  } catch (error) {
    setFeedback("checkout-feedback", error.message);
  }
}

async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } finally {
    window.location.href = "/";
  }
}

function redirectAfterAuth(user) {
  if (user.role === "admin") {
    window.location.href = "/admin.html";
    return;
  }
  if (user.role === "seller") {
    window.location.href = "/vendedor.html";
    return;
  }

  const next = new URLSearchParams(window.location.search).get("next");
  window.location.href = next || "/carrinho.html";
}

function setFeedback(id, message) {
  const element = document.getElementById(id);
  if (element) {
    element.textContent = message;
  }
}

function labelRole(role) {
  return role === "admin" ? "Admin" : role === "seller" ? "Vendedor" : "Cliente";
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

function statusClass(status) {
  if (["paid", "finished", "shipped"].includes(status)) {
    return "success";
  }
  if (status === "cancelled") {
    return "danger";
  }
  if (status === "awaiting_payment") {
    return "info";
  }
  return "warning";
}

function isPaidPayment(status) {
  return ["paid", "approved"].includes(status);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

