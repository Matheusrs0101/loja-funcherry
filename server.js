const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");


const rootDir = __dirname;
const dataDir = path.join(rootDir, "data");
loadEnvFile(path.join(rootDir, ".env"));
const port = Number(process.env.PORT || 3000);
const appBaseUrl = process.env.APP_BASE_URL || `http://localhost:${port}`;

const catalog = [
  { id: "preliminares-3", title: "Caixa Preliminares 3", price: 49.9, itemCount: 3, weightKg: 0.35 },
  { id: "tentacao-5", title: "Caixa Tentação 5", price: 89.9, itemCount: 5, weightKg: 0.55 },
  { id: "seducao-10", title: "Caixa Sedução 10", price: 169.9, itemCount: 10, weightKg: 0.9 },
  { id: "luxuria-15", title: "Caixa Luxúria 15", price: 239.9, itemCount: 15, weightKg: 1.2 }
];

const staticTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf"
};

ensureDataFiles();
seedSystemUsers();
seedCatalogData();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, appBaseUrl);
    const pathname = url.pathname;
    const method = req.method.toUpperCase();

    if (pathname.startsWith("/api/")) {
      await handleApi(req, res, url, method, pathname);
      return;
    }

    serveStatic(res, pathname);
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { message: "Erro interno no servidor." });
  }
});

server.listen(port, () => {
  console.log(`FunCherry rodando em ${appBaseUrl}`);
});

async function handleApi(req, res, url, method, pathname) {
  if (pathname === "/api/auth/register" && method === "POST") {
    const body = await readBody(req);
    const name = sanitizeText(body.name);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const phone = sanitizeText(body.phone);
    const defaultAddress = sanitizeAddress(body);

    if (!name || !email || password.length < 6) {
      sendJson(res, 400, { message: "Informe nome, e-mail válido e senha com pelo menos 6 caracteres." });
      return;
    }

    const users = readData("users.json");
    if (users.some((user) => user.email === email)) {
      sendJson(res, 409, { message: "Já existe uma conta com este e-mail." });
      return;
    }

    const user = {
      id: createId("usr"),
      name,
      email,
      role: "customer",
      status: "active",
      phone,
      defaultRecipientName: name,
      defaultAddress,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastLoginAt: null
    };

    users.push(user);
    writeData("users.json", users);
    if (user.status === "disabled") {
      sendJson(res, 403, { message: "Esta conta estÃ¡ desativada. Fale com a administraÃ§Ã£o da loja." });
      return;
    }

    user.lastLoginAt = new Date().toISOString();
    user.updatedAt = new Date().toISOString();
    writeData("users.json", users);
    createSession(res, user.id);
    sendJson(res, 201, sanitizeUser(user));
    return;
  }

  if (pathname === "/api/auth/login" && method === "POST") {
    const body = await readBody(req);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const users = readData("users.json");
    const user = users.find((candidate) => candidate.email === email);

    if (!user || !verifyPassword(password, user.passwordHash)) {
      sendJson(res, 401, { message: "E-mail ou senha inválidos." });
      return;
    }

    if (user.status === "disabled") {
      sendJson(res, 403, { message: "Esta conta está desativada. Fale com a administração da loja." });
      return;
    }

    user.lastLoginAt = new Date().toISOString();
    user.updatedAt = new Date().toISOString();
    writeData("users.json", users);
    createSession(res, user.id);
    sendJson(res, 200, sanitizeUser(user));
    return;
  }

  if (pathname === "/api/account/profile" && method === "PATCH") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const body = await readBody(req);
    const users = readData("users.json");
    const current = users.find((item) => item.id === user.id);

    if (!current) {
      sendJson(res, 404, { message: "Conta nÃ£o encontrada." });
      return;
    }

    const nextName = sanitizeText(body.name || current.name);
    const nextPhone = sanitizeText(body.phone || current.phone);
    const nextRecipientName = sanitizeText(body.defaultRecipientName || nextName);
    const nextAddress = sanitizeAddress(body, current.defaultAddress || {});

    if (!nextName || !nextPhone || !isAddressComplete(nextAddress)) {
      sendJson(res, 400, { message: "Atualize nome, telefone e endereÃ§o completo." });
      return;
    }

    current.name = nextName;
    current.phone = nextPhone;
    current.defaultRecipientName = nextRecipientName || nextName;
    current.defaultAddress = nextAddress;
    current.updatedAt = new Date().toISOString();

    writeData("users.json", users);
    sendJson(res, 200, sanitizeUser(current));
    return;
  }

  if (pathname === "/api/auth/logout" && method === "POST") {
    destroySession(req, res);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/auth/me" && method === "GET") {
    const user = getUserFromRequest(req);
    if (!user) {
      sendJson(res, 401, { message: "Sessão não encontrada." });
      return;
    }
    sendJson(res, 200, sanitizeUser(user));
    return;
  }

  if (pathname === "/api/storefront" && method === "GET") {
    sendJson(res, 200, {
      products: getActiveProducts(),
      categories: readData("categories.json"),
      couponsEnabled: true
    });
    return;
  }

  if (pathname === "/api/categories" && method === "GET") {
    sendJson(res, 200, readData("categories.json"));
    return;
  }

  if (pathname === "/api/products" && method === "GET") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }
    sendJson(res, 200, getAllProducts());
    return;
  }

  if (pathname === "/api/products" && method === "POST") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    const body = await readBody(req);
    const products = getAllProducts();
    const now = new Date().toISOString();
    const product = {
      id: sanitizeText(body.id) || createId("prd"),
      title: sanitizeText(body.title),
      slug: sanitizeText(body.slug || body.title).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      description: sanitizeText(body.description),
      shortDescription: sanitizeText(body.shortDescription || body.description),
      imageUrl: sanitizeText(body.imageUrl || "assets/Capa.png"),
      price: roundCurrency(body.price || 0),
      itemCount: Math.max(1, Number(body.itemCount || 1)),
      weightKg: Number(body.weightKg || 0),
      dimensions: {
        lengthCm: Number(body.lengthCm || body.dimensions?.lengthCm || 0),
        widthCm: Number(body.widthCm || body.dimensions?.widthCm || 0),
        heightCm: Number(body.heightCm || body.dimensions?.heightCm || 0)
      },
      categoryId: sanitizeText(body.categoryId),
      active: body.active !== false,
      featured: Boolean(body.featured),
      createdAt: now,
      updatedAt: now
    };

    if (!product.title || !product.categoryId || product.price <= 0 || product.weightKg <= 0) {
      sendJson(res, 400, { message: "Informe tÃ­tulo, categoria, preÃ§o e peso do produto." });
      return;
    }

    products.unshift(product);
    writeData("products.json", products);
    sendJson(res, 201, product);
    return;
  }

  if (pathname.startsWith("/api/products/") && method === "PATCH") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    const productId = pathname.split("/")[3];
    const body = await readBody(req);
    const products = getAllProducts();
    const product = products.find((item) => item.id === productId);

    if (!product) {
      sendJson(res, 404, { message: "Produto nÃ£o encontrado." });
      return;
    }

    product.title = sanitizeText(body.title || product.title);
    product.slug = sanitizeText(body.slug || product.slug || product.title).toLowerCase().replace(/[^a-z0-9]+/g, "-");
    product.description = sanitizeText(body.description || product.description);
    product.shortDescription = sanitizeText(body.shortDescription || product.shortDescription || product.description);
    product.imageUrl = sanitizeText(body.imageUrl || product.imageUrl || "assets/Capa.png");
    product.price = roundCurrency(body.price ?? product.price);
    product.itemCount = Math.max(1, Number(body.itemCount ?? product.itemCount ?? 1));
    product.weightKg = Number(body.weightKg ?? product.weightKg ?? 0);
    product.dimensions = {
      lengthCm: Number(body.lengthCm ?? body.dimensions?.lengthCm ?? product.dimensions?.lengthCm ?? 0),
      widthCm: Number(body.widthCm ?? body.dimensions?.widthCm ?? product.dimensions?.widthCm ?? 0),
      heightCm: Number(body.heightCm ?? body.dimensions?.heightCm ?? product.dimensions?.heightCm ?? 0)
    };
    product.categoryId = sanitizeText(body.categoryId || product.categoryId);
    if (typeof body.active === "boolean") {
      product.active = body.active;
    }
    if (typeof body.featured === "boolean") {
      product.featured = body.featured;
    }
    product.updatedAt = new Date().toISOString();
    writeData("products.json", products);
    sendJson(res, 200, product);
    return;
  }

  if (pathname.startsWith("/api/products/") && method === "DELETE") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }
    const productId = pathname.split("/")[3];
    const products = getAllProducts();
    writeData("products.json", products.filter((item) => item.id !== productId));
    sendJson(res, 200, { ok: true, id: productId });
    return;
  }

  if (pathname === "/api/categories" && method === "POST") {
    const user = requireUser(req, res, ["admin"]);
    if (!user) {
      return;
    }
    const body = await readBody(req);
    const categories = readData("categories.json");
    const category = {
      id: createId("cat"),
      name: sanitizeText(body.name),
      slug: sanitizeText(body.slug || body.name).toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      description: sanitizeText(body.description),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    if (!category.name) {
      sendJson(res, 400, { message: "Informe o nome da categoria." });
      return;
    }
    categories.unshift(category);
    writeData("categories.json", categories);
    sendJson(res, 201, category);
    return;
  }

  if (pathname === "/api/coupons" && method === "GET") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }
    sendJson(res, 200, readData("coupons.json"));
    return;
  }

  if (pathname === "/api/coupons" && method === "POST") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }
    const body = await readBody(req);
    const coupons = readData("coupons.json");
    const coupon = {
      id: createId("cpn"),
      code: sanitizeText(body.code).toUpperCase(),
      type: body.type === "fixed" ? "fixed" : "percent",
      value: Number(body.value || 0),
      minOrderValue: Number(body.minOrderValue || 0),
      active: body.active !== false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    if (!coupon.code || coupon.value <= 0) {
      sendJson(res, 400, { message: "Informe cÃ³digo e valor do cupom." });
      return;
    }
    coupons.unshift(coupon);
    writeData("coupons.json", coupons);
    sendJson(res, 201, coupon);
    return;
  }

  if (pathname.startsWith("/api/coupons/") && method === "PATCH") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }
    const couponId = pathname.split("/")[3];
    const body = await readBody(req);
    const coupons = readData("coupons.json");
    const coupon = coupons.find((item) => item.id === couponId);
    if (!coupon) {
      sendJson(res, 404, { message: "Cupom nÃ£o encontrado." });
      return;
    }
    coupon.code = sanitizeText(body.code || coupon.code).toUpperCase();
    coupon.type = body.type === "fixed" ? "fixed" : (body.type === "percent" ? "percent" : coupon.type);
    coupon.value = Number(body.value ?? coupon.value);
    coupon.minOrderValue = Number(body.minOrderValue ?? coupon.minOrderValue ?? 0);
    if (typeof body.active === "boolean") {
      coupon.active = body.active;
    }
    coupon.updatedAt = new Date().toISOString();
    writeData("coupons.json", coupons);
    sendJson(res, 200, coupon);
    return;
  }

  if (pathname.startsWith("/api/coupons/") && method === "DELETE") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }
    const couponId = pathname.split("/")[3];
    const coupons = readData("coupons.json");
    writeData("coupons.json", coupons.filter((item) => item.id !== couponId));
    sendJson(res, 200, { ok: true, id: couponId });
    return;
  }

  if (pathname === "/api/coupons/validate" && method === "POST") {
    const body = await readBody(req);
    const coupon = findValidCoupon(body.code, Number(body.subtotal || 0));
    if (!coupon) {
      sendJson(res, 404, { message: "Cupom invÃ¡lido, inativo ou fora das regras." });
      return;
    }
    sendJson(res, 200, coupon);
    return;
  }

  if (pathname === "/api/users" && method === "GET") {
    const user = requireUser(req, res, ["admin"]);
    if (!user) {
      return;
    }

    const users = readData("users.json")
      .map((item) => serializeUserForAdmin(item))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    sendJson(res, 200, users);
    return;
  }

  if (pathname === "/api/users" && method === "POST") {
    const currentAdmin = requireUser(req, res, ["admin"]);
    if (!currentAdmin) {
      return;
    }

    const body = await readBody(req);
    const name = sanitizeText(body.name);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const role = normalizeRole(body.role);

    if (!name || !email || password.length < 6 || !phone || !isAddressComplete(defaultAddress)) {
      sendJson(res, 400, { message: "Preencha nome, telefone, senha e o endereÃ§o completo da entrega." });
      return;
    }

    const users = readData("users.json");
    if (users.some((item) => item.email === email)) {
      sendJson(res, 409, { message: "JÃ¡ existe uma conta com este e-mail." });
      return;
    }

    const now = new Date().toISOString();
    const user = {
      id: createId("usr"),
      name,
      email,
      role,
      status: "active",
      passwordHash: hashPassword(password),
      createdAt: now,
      updatedAt: now,
      lastLoginAt: null
    };

    users.push(user);
    writeData("users.json", users);
    sendJson(res, 201, serializeUserForAdmin(user));
    return;
  }

  if (pathname.startsWith("/api/users/") && method === "PATCH") {
    const currentAdmin = requireUser(req, res, ["admin"]);
    if (!currentAdmin) {
      return;
    }

    const userId = pathname.split("/")[3];
    const body = await readBody(req);
    const users = readData("users.json");
    const user = users.find((item) => item.id === userId);

    if (!user) {
      sendJson(res, 404, { message: "UsuÃ¡rio nÃ£o encontrado." });
      return;
    }

    const nextName = sanitizeText(body.name || user.name);
    const nextEmail = normalizeEmail(body.email || user.email);
    const nextRole = normalizeRole(body.role || user.role);
    const nextStatus = body.status === "disabled" ? "disabled" : "active";
    const nextPassword = String(body.password || "");

    if (!nextName || !nextEmail) {
      sendJson(res, 400, { message: "Nome e e-mail precisam estar preenchidos." });
      return;
    }

    if (users.some((item) => item.id !== user.id && item.email === nextEmail)) {
      sendJson(res, 409, { message: "JÃ¡ existe outra conta com este e-mail." });
      return;
    }

    if (user.id === currentAdmin.id && nextStatus === "disabled") {
      sendJson(res, 400, { message: "VocÃª nÃ£o pode desativar a sua prÃ³pria conta." });
      return;
    }

    const adminCount = users.filter((item) => item.role === "admin" && item.status !== "disabled").length;
    if (user.role === "admin" && nextRole !== "admin" && adminCount <= 1) {
      sendJson(res, 400, { message: "Mantenha pelo menos um administrador ativo no sistema." });
      return;
    }

    if (user.role === "admin" && nextStatus === "disabled" && adminCount <= 1) {
      sendJson(res, 400, { message: "NÃ£o Ã© possÃ­vel desativar o Ãºltimo administrador." });
      return;
    }

    user.name = nextName;
    user.email = nextEmail;
    user.role = nextRole;
    user.status = nextStatus;
    user.updatedAt = new Date().toISOString();
    if (nextPassword) {
      if (nextPassword.length < 6) {
        sendJson(res, 400, { message: "A nova senha precisa ter pelo menos 6 caracteres." });
        return;
      }
      user.passwordHash = hashPassword(nextPassword);
    }

    writeData("users.json", users);
    sendJson(res, 200, serializeUserForAdmin(user));
    return;
  }

  if (pathname.startsWith("/api/users/") && method === "DELETE") {
    const currentAdmin = requireUser(req, res, ["admin"]);
    if (!currentAdmin) {
      return;
    }

    const userId = pathname.split("/")[3];
    const users = readData("users.json");
    const user = users.find((item) => item.id === userId);

    if (!user) {
      sendJson(res, 404, { message: "UsuÃ¡rio nÃ£o encontrado." });
      return;
    }

    if (user.id === currentAdmin.id) {
      sendJson(res, 400, { message: "VocÃª nÃ£o pode excluir a sua prÃ³pria conta." });
      return;
    }

    const activeAdmins = users.filter((item) => item.role === "admin" && item.status !== "disabled");
    if (user.role === "admin" && activeAdmins.length <= 1) {
      sendJson(res, 400, { message: "NÃ£o Ã© possÃ­vel excluir o Ãºltimo administrador." });
      return;
    }

    deleteUserData(user.id);
    sendJson(res, 200, { ok: true, id: user.id });
    return;
  }

  if (pathname === "/api/shipping/address" && method === "POST") {
    const body = await readBody(req);
    try {
      const address = await lookupAddress(body.cep);
      sendJson(res, 200, address);
    } catch (error) {
      sendJson(res, 400, { message: error.message });
    }
    return;
  }

  if (pathname === "/api/shipping/quote" && method === "POST") {
    const body = await readBody(req);
    try {
      const quote = await createQuote(body);
      sendJson(res, 200, quote);
    } catch (error) {
      sendJson(res, 400, { message: error.message });
    }
    return;
  }

  if (pathname === "/api/orders" && method === "POST") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const body = await readBody(req);
    const quote = findQuote(body.quoteId);

    if (!quote) {
      sendJson(res, 400, { message: "Frete expirado ou inexistente. Calcule novamente." });
      return;
    }

    const packageInfo = getProductById(body.packageId);
    if (!packageInfo) {
      sendJson(res, 400, { message: "Pacote não encontrado." });
      return;
    }

    const customerName = sanitizeText(body.customerName || user.name);
    const customerPhone = sanitizeText(body.customerPhone || user.phone);
    const recipientName = sanitizeText(body.recipientName || user.defaultRecipientName || customerName);
    const shippingAddress = sanitizeAddress(body, user.defaultAddress || {});
    const coupon = findValidCoupon(body.couponCode, Number(packageInfo.price || 0));
    const discountValue = coupon
      ? roundCurrency(coupon.type === "fixed"
          ? Math.min(Number(coupon.value || 0), Number(packageInfo.price || 0))
          : Number(packageInfo.price || 0) * (Number(coupon.value || 0) / 100))
      : 0;

    if (!customerName || !customerPhone || !recipientName || !isAddressComplete(shippingAddress)) {
      sendJson(res, 400, { message: "Preencha nome, telefone, CEP, rua e número." });
      return;
    }

    if (quote.packageId !== packageInfo.id) {
      sendJson(res, 400, { message: "O frete escolhido nÃ£o corresponde ao produto selecionado." });
      return;
    }

    const orders = readData("orders.json");
    const order = {
      id: createId("ord"),
      userId: user.id,
      customerName,
      customerEmail: user.email,
      customerPhone,
      recipientName,
      package: packageInfo,
      shippingQuote: quote,
      shippingService: quote.service,
      shippingAddress,
      preferences: {
        profile: sanitizeText(body.profile),
        level: sanitizeText(body.level),
        stylePreference: sanitizeText(body.stylePreference),
        notes: sanitizeText(body.notes)
      },
      subtotal: packageInfo.price,
      coupon: coupon
        ? {
            code: coupon.code,
            type: coupon.type,
            value: coupon.value
          }
        : null,
      discount: discountValue,
      total: roundCurrency(Math.max(Number(packageInfo.price || 0) - discountValue, 0) + Number(quote.price || 0)),
      status: "awaiting_payment",
      paymentStatus: "awaiting_payment",
      paymentProvider: "mercadopago",
      paymentMode: getPaymentsMode(),
      paymentReference: null,
      paymentId: null,
      paymentUpdatedAt: null,
      trackingCode: "",
      trackingUrl: "",
      statusHistory: [
        {
          status: "awaiting_payment",
          label: "Checkout liberado",
          createdAt: new Date().toISOString(),
          note: "Pedido criado com sucesso. Gere o pagamento para confirmar a separacao da caixa."
        }
      ],
      checkoutUrl: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    try {
      const paymentSession = await createMercadoPagoPreference(order, user);
      order.checkoutUrl = paymentSession.checkoutUrl;
      order.paymentReference = paymentSession.reference;
      order.paymentMode = paymentSession.mode || order.paymentMode;
    } catch (error) {
      sendJson(res, 502, { message: error.message });
      return;
    }

    orders.unshift(order);
    writeData("orders.json", orders);

    const chats = readData("chats.json");
    chats.unshift({
      id: createId("msg"),
      orderId: order.id,
      authorId: user.id,
      authorName: user.name,
      authorRole: user.role,
      text: `Olá! Acabei de montar meu pedido ${order.package.title} e quero finalizar pelo atendimento do chat. O frete estimado mostrado no site foi ${formatCurrency(order.shippingQuote.price)}.`,
      createdAt: new Date().toISOString()
    });
    writeData("chats.json", chats);
    createTeamNotifications(order, user);
    createSystemChatMessage(order, buildInitialCustomerMessage(order));
    createSystemChatMessage(
      order,
      order.paymentMode === "mock"
        ? "Checkout de testes criado. Use o botao de simulacao para aprovar o pagamento localmente."
        : "Checkout criado com Mercado Pago. Assim que o pagamento for confirmado, o pedido sera atualizado automaticamente."
    );

    sendJson(res, 201, order);
    return;
  }

  if (pathname === "/api/orders/me" && method === "GET") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }
    const orders = readData("orders.json").filter((order) => order.userId === user.id);
    sendJson(res, 200, orders);
    return;
  }

  if (pathname.startsWith("/api/orders/") && pathname.endsWith("/payment-link") && method === "POST") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const orderId = pathname.split("/")[3];
    const orders = readData("orders.json");
    const order = orders.find((item) => item.id === orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido nÃ£o encontrado." });
      return;
    }

    if (!canAccessOrder(user, order)) {
      sendJson(res, 403, { message: "VocÃª nÃ£o pode gerar um pagamento para este pedido." });
      return;
    }

    if (["paid", "approved"].includes(order.paymentStatus)) {
      sendJson(res, 200, order);
      return;
    }

    try {
      const paymentSession = await createMercadoPagoPreference(order, user);
      order.checkoutUrl = paymentSession.checkoutUrl;
      order.paymentReference = paymentSession.reference;
      order.paymentMode = paymentSession.mode || order.paymentMode;
      order.paymentStatus = "awaiting_payment";
      order.status = ["paid", "processing", "shipped", "finished"].includes(order.status) ? order.status : "awaiting_payment";
      order.paymentUpdatedAt = new Date().toISOString();
      order.updatedAt = new Date().toISOString();
      updateOrder(order);
      createSystemChatMessage(order, "Um novo link de pagamento foi gerado para este pedido.");
      sendJson(res, 200, order);
    } catch (error) {
      sendJson(res, 502, { message: error.message });
    }
    return;
  }

  if (pathname.startsWith("/api/orders/") && pathname.endsWith("/payment-status/sync") && method === "POST") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const orderId = pathname.split("/")[3];
    const body = await readBody(req);
    const order = readData("orders.json").find((item) => item.id === orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido nÃ£o encontrado." });
      return;
    }

    if (!canAccessOrder(user, order)) {
      sendJson(res, 403, { message: "VocÃª nÃ£o pode consultar este pagamento." });
      return;
    }

    if (order.paymentMode === "mock") {
      sendJson(res, 200, order);
      return;
    }

    const paymentId = sanitizeText(body.paymentId || order.paymentId);
    if (!paymentId) {
      sendJson(res, 400, { message: "Ainda nÃ£o existe um pagamento associado para sincronizar." });
      return;
    }

    try {
      const updatedOrder = await syncMercadoPagoPayment(paymentId);
      sendJson(res, 200, updatedOrder || order);
    } catch (error) {
      sendJson(res, 502, { message: error.message });
    }
    return;
  }

  if (pathname.startsWith("/api/orders/") && pathname.endsWith("/payments/mock/approve") && method === "POST") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const orderId = pathname.split("/")[3];
    const orders = readData("orders.json");
    const order = orders.find((item) => item.id === orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido nÃ£o encontrado." });
      return;
    }

    if (!canAccessOrder(user, order)) {
      sendJson(res, 403, { message: "VocÃª nÃ£o pode aprovar este pagamento." });
      return;
    }

    if (getPaymentsMode() !== "mock") {
      sendJson(res, 400, { message: "A simulaÃ§Ã£o sÃ³ pode ser usada quando PAYMENTS_MODE=mock." });
      return;
    }

    markOrderPaymentState(order, {
      paymentId: `mock-${order.id}`,
      paymentStatus: "paid",
      status: "paid",
      note: "Pagamento aprovado no modo de testes da plataforma.",
      customerMessage: "Pagamento aprovado em ambiente de testes. Agora nossa equipe pode seguir com a separacao do pedido."
    });
    updateOrder(order);
    sendJson(res, 200, order);
    return;
  }

  if (pathname.startsWith("/api/orders/") && method === "DELETE") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    const orderId = pathname.split("/")[3];
    const orders = readData("orders.json");
    const order = orders.find((item) => item.id === orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido não encontrado." });
      return;
    }

    writeData("orders.json", orders.filter((item) => item.id !== orderId));
    writeData("chats.json", readData("chats.json").filter((message) => message.orderId !== orderId));
    writeData("notifications.json", readData("notifications.json").filter((item) => item.orderId !== orderId));

    sendJson(res, 200, { ok: true, id: orderId });
    return;
  }

  if (pathname.startsWith("/api/orders/") && pathname.endsWith("/status") && method === "PATCH") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    const orderId = pathname.split("/")[3];
    const body = await readBody(req);
    const orders = readData("orders.json");
    const order = orders.find((item) => item.id === orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido não encontrado." });
      return;
    }

    const previousStatus = order.status;
    order.status = body.status || order.status;
    order.paymentStatus = body.paymentStatus || order.paymentStatus;
    if (order.status === "paid") {
      order.paymentStatus = "paid";
    }
    if (order.status !== previousStatus) {
      appendStatusHistory(order, order.status, body.note || statusNote(order.status));
      notifyCustomerStatusUpdate(order);
    }
    order.updatedAt = new Date().toISOString();
    writeData("orders.json", orders);
    sendJson(res, 200, order);
    return;
  }

  if (pathname.startsWith("/api/orders/") && pathname.endsWith("/tracking") && method === "PATCH") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    const orderId = pathname.split("/")[3];
    const body = await readBody(req);
    const orders = readData("orders.json");
    const order = orders.find((item) => item.id === orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido não encontrado." });
      return;
    }

    const trackingCode = sanitizeText(body.trackingCode).toUpperCase();
    if (!trackingCode) {
      sendJson(res, 400, { message: "Informe o código de rastreio." });
      return;
    }

    order.trackingCode = trackingCode;
    order.trackingUrl = `https://rastreamento.correios.com.br/app/index.php?objeto=${encodeURIComponent(trackingCode)}`;
    order.status = "shipped";
    order.paymentStatus = ["paid", "approved"].includes(order.paymentStatus) ? order.paymentStatus : "paid";
    appendStatusHistory(order, "shipped", "Pedido postado com código de rastreio informado pela equipe.");
    order.updatedAt = new Date().toISOString();
    writeData("orders.json", orders);

    createCustomerTrackingNotification(order, trackingCode);
    createSystemChatMessage(order, `${user.name} informou o código de rastreio ${trackingCode}. Você já pode acompanhar o envio.`);
    sendJson(res, 200, order);
    return;
  }

  if (pathname === "/api/dashboard/orders" && method === "GET") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    sendJson(res, 200, readData("orders.json"));
    return;
  }

  if (pathname === "/api/dashboard/summary" && method === "GET") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    const orders = readData("orders.json");
    const paidOrders = orders.filter((order) => ["paid", "approved"].includes(order.paymentStatus));
    const notifications = getNotificationsForUser(user);
    sendJson(res, 200, {
      totalOrders: orders.length,
      totalUsers: readData("users.json").length,
      paidOrders: paidOrders.length,
      revenue: roundCurrency(paidOrders.reduce((sum, order) => sum + Number(order.total || 0), 0)),
      openLeads: orders.filter((order) => ["new", "quoted", "awaiting_payment"].includes(order.status)).length,
      unreadNotifications: notifications.filter((item) => !item.readAt).length
    });
    return;
  }

  if (pathname === "/api/dashboard/analytics" && method === "GET") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    const orders = readData("orders.json");
    const revenueByProduct = Object.values(
      orders.reduce((accumulator, order) => {
        const key = order.package?.title || "Sem produto";
        if (!accumulator[key]) {
          accumulator[key] = { label: key, revenue: 0, orders: 0 };
        }
        accumulator[key].orders += 1;
        if (["paid", "approved"].includes(order.paymentStatus)) {
          accumulator[key].revenue += Number(order.total || 0);
        }
        return accumulator;
      }, {})
    )
      .map((item) => ({ ...item, revenue: roundCurrency(item.revenue) }))
      .sort((a, b) => b.revenue - a.revenue);

    const statusBreakdown = Object.values(
      orders.reduce((accumulator, order) => {
        const key = order.status || "new";
        accumulator[key] = accumulator[key] || { status: key, total: 0 };
        accumulator[key].total += 1;
        return accumulator;
      }, {})
    );

    sendJson(res, 200, {
      revenueByProduct,
      statusBreakdown,
      recentOrders: orders.slice(0, 10)
    });
    return;
  }

  if (pathname === "/api/notifications" && method === "GET") {
    const user = requireUser(req, res, ["admin", "seller"]);
    if (!user) {
      return;
    }

    sendJson(res, 200, getNotificationsForUser(user));
    return;
  }

  if (pathname === "/api/notifications/me" && method === "GET") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    sendJson(res, 200, getNotificationsForUser(user));
    return;
  }

  if (pathname === "/api/notifications/read" && method === "POST") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const body = await readBody(req);
    const notifications = readData("notifications.json");
    const now = new Date().toISOString();

    for (const notification of notifications) {
      const isTarget =
        notification.targetRole === user.role ||
        notification.targetUserId === user.id;

      if (!isTarget) {
        continue;
      }

      if (!body.notificationId || body.notificationId === notification.id) {
        notification.readAt = now;
      }
    }

    writeData("notifications.json", notifications);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === "/api/chats" && method === "GET") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const orderId = url.searchParams.get("orderId");
    const order = readData("orders.json").find((item) => item.id === orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido não encontrado." });
      return;
    }

    if (!canAccessOrder(user, order)) {
      sendJson(res, 403, { message: "Você não pode acessar este chat." });
      return;
    }

    const messages = readData("chats.json")
      .filter((message) => message.orderId === orderId)
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    sendJson(res, 200, messages);
    return;
  }

  if (pathname === "/api/chats" && method === "POST") {
    const user = requireUser(req, res);
    if (!user) {
      return;
    }

    const body = await readBody(req);
    const order = readData("orders.json").find((item) => item.id === body.orderId);

    if (!order) {
      sendJson(res, 404, { message: "Pedido não encontrado." });
      return;
    }

    if (!canAccessOrder(user, order)) {
      sendJson(res, 403, { message: "Você não pode enviar mensagens neste chat." });
      return;
    }

    const text = sanitizeText(body.text);
    if (!text) {
      sendJson(res, 400, { message: "Digite uma mensagem antes de enviar." });
      return;
    }

    const chats = readData("chats.json");
    const message = {
      id: createId("msg"),
      orderId: order.id,
      authorId: user.id,
      authorName: user.name,
      authorRole: user.role,
      text,
      createdAt: new Date().toISOString()
    };

    chats.push(message);
    writeData("chats.json", chats);
    createMessageNotifications(order, user, text);
    sendJson(res, 201, message);
    return;
  }

  if (pathname === "/api/payments/mercadopago/webhook" && method === "POST") {
    const body = await readBody(req);
    const paymentId = sanitizeText(
      body?.data?.id ||
      body?.resource?.id ||
      body?.id ||
      url.searchParams.get("data.id") ||
      url.searchParams.get("id")
    );
    const topic = sanitizeText(body?.type || body?.topic || url.searchParams.get("type") || url.searchParams.get("topic"));

    if (!paymentId || (topic && topic !== "payment")) {
      sendJson(res, 200, { ok: true, ignored: true });
      return;
    }

    try {
      const order = await syncMercadoPagoPayment(paymentId);
      sendJson(res, 200, { ok: true, updated: Boolean(order) });
    } catch (error) {
      console.error("Falha ao processar webhook Mercado Pago:", error.message);
      sendJson(res, 200, { ok: false });
    }
    return;
  }

  sendJson(res, 404, { message: "Rota não encontrada." });
}

function serveStatic(res, pathname) {
  const relativePath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.join(rootDir, path.normalize(relativePath));

  if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    sendJson(res, 404, { message: "Arquivo não encontrado." });
    return;
  }

  const extension = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": staticTypes[extension] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

function ensureDataFiles() {
  fs.mkdirSync(dataDir, { recursive: true });

  for (const fileName of ["users.json", "sessions.json", "orders.json", "quotes.json", "chats.json", "notifications.json", "products.json", "categories.json", "coupons.json"]) {
    const filePath = path.join(dataDir, fileName);
    if (!fs.existsSync(filePath)) {
      fs.writeFileSync(filePath, "[]", "utf8");
    }
  }
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return;
  }

  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function seedSystemUsers() {
  const users = readData("users.json");
  const seeds = [
    {
      email: normalizeEmail(process.env.ADMIN_EMAIL || "admin@funcherry.com"),
      password: process.env.ADMIN_PASSWORD || "Admin123!",
      role: "admin",
      name: "Administrador FunCherry"
    },
    {
      email: normalizeEmail(process.env.SELLER_EMAIL || "vendedor@funcherry.com"),
      password: process.env.SELLER_PASSWORD || "Vendedor123!",
      role: "seller",
      name: "Vendedor FunCherry"
    }
  ];

  let changed = false;

  for (const seed of seeds) {
    if (!users.some((user) => user.email === seed.email)) {
      users.push({
        id: createId("usr"),
        name: seed.name,
        email: seed.email,
        role: seed.role,
        status: "active",
        passwordHash: hashPassword(seed.password),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastLoginAt: null
      });
      changed = true;
    }
  }

  if (changed) {
    writeData("users.json", users);
  }
}

function seedCatalogData() {
  const categories = readData("categories.json");
  if (!categories.length) {
    writeData("categories.json", [
      { id: "cat-entrada", name: "Entrada", slug: "entrada", description: "Produtos para descoberta e presente." },
      { id: "cat-destaque", name: "Destaque", slug: "destaque", description: "Produtos mais vendidos." },
      { id: "cat-premium", name: "Premium", slug: "premium", description: "Experiências mais completas." }
    ]);
  }

  const products = readData("products.json");
  if (!products.length) {
    writeData("products.json", [
      {
        id: "preliminares-3",
        title: "Caixa Preliminares 3",
        slug: "caixa-preliminares-3",
        description: "Seleção leve e divertida para quem quer começar com segurança.",
        shortDescription: "3 itens surpresa para descoberta.",
        imageUrl: "assets/Capa.png",
        price: 49.9,
        itemCount: 3,
        weightKg: 0.35,
        dimensions: { lengthCm: 20, widthCm: 16, heightCm: 9 },
        categoryId: "cat-entrada",
        active: true,
        featured: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: "tentacao-5",
        title: "Caixa Tentação 5",
        slug: "caixa-tentacao-5",
        description: "Mais variedade para presentear ou apimentar a experiência.",
        shortDescription: "5 itens surpresa com mais variedade.",
        imageUrl: "assets/Capa.png",
        price: 89.9,
        itemCount: 5,
        weightKg: 0.55,
        dimensions: { lengthCm: 24, widthCm: 18, heightCm: 10 },
        categoryId: "cat-destaque",
        active: true,
        featured: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: "seducao-10",
        title: "Caixa Sedução 10",
        slug: "caixa-seducao-10",
        description: "A opção mais vendida, com ótima percepção de valor e variedade.",
        shortDescription: "10 itens surpresa e experiência premium.",
        imageUrl: "assets/Capa.png",
        price: 169.9,
        itemCount: 10,
        weightKg: 0.9,
        dimensions: { lengthCm: 28, widthCm: 20, heightCm: 12 },
        categoryId: "cat-destaque",
        active: true,
        featured: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      {
        id: "luxuria-15",
        title: "Caixa Luxúria 15",
        slug: "caixa-luxuria-15",
        description: "Experiência completa para quem quer intensidade e exclusividade.",
        shortDescription: "15 itens surpresa na caixa premium.",
        imageUrl: "assets/Capa.png",
        price: 239.9,
        itemCount: 15,
        weightKg: 1.2,
        dimensions: { lengthCm: 32, widthCm: 22, heightCm: 14 },
        categoryId: "cat-premium",
        active: true,
        featured: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      }
    ]);
  }
}

function readData(fileName) {
  const content = fs.readFileSync(path.join(dataDir, fileName), "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(content);
}

function writeData(fileName, value) {
  fs.writeFileSync(path.join(dataDir, fileName), JSON.stringify(value, null, 2), "utf8");
}

function getAllProducts() {
  return readData("products.json").sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
}

function getActiveProducts() {
  return getAllProducts().filter((product) => product.active !== false);
}

function getProductById(productId) {
  return getAllProducts().find((item) => item.id === productId) || null;
}

function findValidCoupon(code, subtotal = 0) {
  const normalizedCode = sanitizeText(code).toUpperCase();
  if (!normalizedCode) {
    return null;
  }

  const coupon = readData("coupons.json").find((item) => item.code === normalizedCode && item.active !== false);
  if (!coupon) {
    return null;
  }

  if (Number(coupon.minOrderValue || 0) > Number(subtotal || 0)) {
    return null;
  }

  return coupon;
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status || "active",
    phone: user.phone || "",
    defaultRecipientName: user.defaultRecipientName || user.name || "",
    defaultAddress: user.defaultAddress || emptyAddress(),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt || user.createdAt,
    lastLoginAt: user.lastLoginAt || null
  };
}

function serializeUserForAdmin(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status || "active",
    createdAt: user.createdAt,
    updatedAt: user.updatedAt || user.createdAt,
    lastLoginAt: user.lastLoginAt || null
  };
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedValue) {
  const [salt, derived] = String(storedValue || "").split(":");
  if (!salt || !derived) {
    return false;
  }
  const candidate = crypto.scryptSync(password, salt, 64).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(derived, "hex"));
}

function createSession(res, userId) {
  const sessions = readData("sessions.json");
  const token = crypto.randomBytes(24).toString("hex");
  sessions.push({ token, userId, createdAt: new Date().toISOString() });
  writeData("sessions.json", sessions);
  res.setHeader("Set-Cookie", `fc_session=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`);
}

function destroySession(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.fc_session;
  if (token) {
    const sessions = readData("sessions.json").filter((session) => session.token !== token);
    writeData("sessions.json", sessions);
  }
  res.setHeader("Set-Cookie", "fc_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax");
}

function getUserFromRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies.fc_session;
  if (!token) {
    return null;
  }

  const session = readData("sessions.json").find((item) => item.token === token);
  if (!session) {
    return null;
  }

  const user = readData("users.json").find((item) => item.id === session.userId) || null;
  if (!user || user.status === "disabled") {
    return null;
  }
  return user;
}

function normalizeRole(role) {
  const value = String(role || "").trim().toLowerCase();
  return ["admin", "seller"].includes(value) ? value : "customer";
}

function deleteUserData(userId) {
  const allOrders = readData("orders.json");
  const removedOrderIds = new Set(allOrders.filter((item) => item.userId === userId).map((item) => item.id));

  writeData("users.json", readData("users.json").filter((item) => item.id !== userId));
  writeData("orders.json", allOrders.filter((item) => item.userId !== userId));
  writeData(
    "chats.json",
    readData("chats.json").filter((item) => item.authorId !== userId && !removedOrderIds.has(item.orderId))
  );
  writeData(
    "notifications.json",
    readData("notifications.json").filter(
      (item) => item.targetUserId !== userId && !removedOrderIds.has(item.orderId)
    )
  );
  writeData("sessions.json", readData("sessions.json").filter((item) => item.userId !== userId));
}

function requireUser(req, res, allowedRoles = null) {
  const user = getUserFromRequest(req);
  if (!user) {
    sendJson(res, 401, { message: "Faça login para continuar." });
    return null;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    sendJson(res, 403, { message: "Acesso não autorizado." });
    return null;
  }

  return user;
}

function canAccessOrder(user, order) {
  if (["admin", "seller"].includes(user.role)) {
    return true;
  }
  return order.userId === user.id;
}

function createTeamNotifications(order, user) {
  const notifications = readData("notifications.json");
  const now = new Date().toISOString();
  const message = `${user.name} quer finalizar o pedido ${order.package.title} pelo chat.`;

  for (const role of ["admin", "seller"]) {
    notifications.unshift({
      id: createId("ntf"),
      type: "new_order_chat",
      targetRole: role,
      targetUserId: null,
      orderId: order.id,
      title: "Novo cliente aguardando atendimento",
      message,
      createdAt: now,
      readAt: null
    });
  }

  writeData("notifications.json", notifications.slice(0, 500));
}

function createMessageNotifications(order, author, text) {
  const notifications = readData("notifications.json");
  const now = new Date().toISOString();

  if (author.role === "customer") {
    for (const role of ["admin", "seller"]) {
      notifications.unshift({
        id: createId("ntf"),
        type: "customer_message",
        targetRole: role,
        targetUserId: null,
        orderId: order.id,
        title: "Cliente respondeu no chat",
        message: `${author.name} enviou uma nova mensagem sobre ${order.package.title}.`,
        preview: text.slice(0, 120),
        createdAt: now,
        readAt: null
      });
    }
  } else {
    notifications.unshift({
      id: createId("ntf"),
      type: "team_message",
      targetRole: null,
      targetUserId: order.userId,
      orderId: order.id,
      title: "Equipe respondeu seu pedido",
      message: `${author.name} respondeu no atendimento do pedido ${order.package.title}.`,
      preview: text.slice(0, 120),
      createdAt: now,
      readAt: null
    });
  }

  writeData("notifications.json", notifications.slice(0, 500));
}

function createCustomerTrackingNotification(order, trackingCode) {
  const notifications = readData("notifications.json");
  notifications.unshift({
    id: createId("ntf"),
    type: "tracking_available",
    targetRole: null,
    targetUserId: order.userId,
    orderId: order.id,
    title: "Seu pedido foi postado",
    message: `Seu pedido ${order.package.title} foi postado. Código de rastreio: ${trackingCode}.`,
    createdAt: new Date().toISOString(),
    readAt: null
  });
  writeData("notifications.json", notifications.slice(0, 500));
}

function createCustomerPaymentNotification(order, message) {
  const notifications = readData("notifications.json");
  notifications.unshift({
    id: createId("ntf"),
    type: "payment_status",
    targetRole: null,
    targetUserId: order.userId,
    orderId: order.id,
    title: "Atualização de pagamento",
    message,
    createdAt: new Date().toISOString(),
    readAt: null
  });
  writeData("notifications.json", notifications.slice(0, 500));
}

function notifyCustomerStatusUpdate(order) {
  const notifications = readData("notifications.json");
  notifications.unshift({
    id: createId("ntf"),
    type: "order_status",
    targetRole: null,
    targetUserId: order.userId,
    orderId: order.id,
    title: "Atualização do seu pedido",
    message: `Seu pedido ${order.package.title} agora está em: ${statusLabel(order.status)}.`,
    createdAt: new Date().toISOString(),
    readAt: null
  });
  writeData("notifications.json", notifications.slice(0, 500));
}

function appendStatusHistory(order, status, note) {
  if (!Array.isArray(order.statusHistory)) {
    order.statusHistory = [];
  }

  const lastEntry = order.statusHistory[order.statusHistory.length - 1];
  if (lastEntry && lastEntry.status === status) {
    return;
  }

  order.statusHistory.push({
    status,
    label: statusLabel(status),
    createdAt: new Date().toISOString(),
    note
  });
}

function createSystemChatMessage(order, text) {
  const chats = readData("chats.json");
  chats.push({
    id: createId("msg"),
    orderId: order.id,
    authorId: "system",
    authorName: "Equipe FunCherry",
    authorRole: "seller",
    text,
    createdAt: new Date().toISOString()
  });
  writeData("chats.json", chats);
}

function statusLabel(status) {
  const labels = {
    new: "Novo atendimento",
    quoted: "Valor enviado",
    awaiting_payment: "Aguardando pagamento",
    pending: "Aguardando pagamento",
    paid: "Pagamento confirmado",
    processing: "Preparando pedido",
    shipped: "Pedido postado",
    finished: "Entrega concluída",
    cancelled: "Cancelado"
  };
  return labels[status] || status;
}

function statusNote(status) {
  const notes = {
    quoted: "Equipe enviou valor final e condições do pedido.",
    awaiting_payment: "Cliente recebeu instruções para pagamento.",
    paid: "Pagamento validado pela equipe.",
    processing: "Pedido em separação e embalagem.",
    shipped: "Pedido postado nos Correios.",
    finished: "Pedido finalizado com sucesso.",
    cancelled: "Pedido encerrado ou cancelado."
  };
  return notes[status] || "Status atualizado pela equipe.";
}

function getNotificationsForUser(user) {
  return readData("notifications.json")
    .filter((notification) =>
      notification.targetUserId === user.id ||
      (notification.targetRole && notification.targetRole === user.role)
    )
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

function findQuote(quoteId) {
  const quotes = readData("quotes.json");
  const quote = quotes.find((item) => item.quoteId === quoteId);
  if (!quote) {
    return null;
  }
  if (Date.now() - new Date(quote.createdAt).getTime() > 1000 * 60 * 30) {
    return null;
  }
  return quote;
}

async function createQuote(body) {
  const cep = sanitizeCep(body.cep);
  const packageInfo = getProductById(body.packageId);

  if (!packageInfo) {
    throw new Error("Pacote não encontrado para cálculo de frete.");
  }

  if (cep.length !== 8) {
    throw new Error("Informe um CEP válido com 8 números.");
  }

  const address = await lookupAddress(cep);
  const originCep = sanitizeCep(process.env.STORE_ORIGIN_CEP || "89500000");
  const providerLabel = process.env.CORREIOS_BEARER_TOKEN
    ? "Correios configurado, aguardando ativação de consulta contratada"
    : "Estimativa local pronta para trocar por Correios oficial";

  const localCep = sanitizeCep("89500000");
  let price = 19.9;
  let deadlineDays = 7;

  if (cep === localCep || address.city.toLowerCase().includes("caçador") || address.city.toLowerCase().includes("cacador")) {
    price = 15;
    deadlineDays = 2;
  } else if (cep.slice(0, 1) === originCep.slice(0, 1)) {
    price = 21.9 + packageInfo.weightKg * 6;
    deadlineDays = 4;
  } else if (["0", "1", "2", "3"].includes(cep.slice(0, 1))) {
    price = 31.9 + packageInfo.weightKg * 8;
    deadlineDays = 8;
  } else if (["6", "7", "8"].includes(cep.slice(0, 1))) {
    price = 34.9 + packageInfo.weightKg * 9;
    deadlineDays = 9;
  } else {
    price = 27.9 + packageInfo.weightKg * 7;
    deadlineDays = 6;
  }

  const quote = {
    quoteId: createId("qte"),
    service: "PAC",
    serviceCode: "pac",
    cep,
    city: address.city,
    state: address.state,
    street: address.street,
    district: address.district || "",
    packageId: packageInfo.id,
    price: roundCurrency(price),
    deadlineDays,
    deadlineLabel: `${deadlineDays} dias úteis estimados`,
    providerLabel,
    note: process.env.CORREIOS_BEARER_TOKEN
      ? "O valor exibido no site continua sendo tratado como estimativa para orientar o cliente antes da postagem."
      : "Hoje o sistema usa uma estimativa interna por região para orientar o cliente. O valor final pode variar na postagem real.",
    createdAt: new Date().toISOString()
  };

  const sedexQuote = {
    ...quote,
    quoteId: createId("qte"),
    service: "SEDEX",
    serviceCode: "sedex",
    price: roundCurrency(price + 12.5 + packageInfo.weightKg * 2.5),
    deadlineDays: Math.max(deadlineDays - 3, 1),
    deadlineLabel: `${Math.max(deadlineDays - 3, 1)} dias Ãºteis estimados`
  };

  const quotes = readData("quotes.json");
  quotes.unshift(sedexQuote, quote);
  writeData("quotes.json", quotes.slice(0, 400));

  return {
    cep,
    address,
    packageId: packageInfo.id,
    providerLabel,
    note: process.env.CORREIOS_BEARER_TOKEN
      ? "O valor exibido no site usa a configuraÃ§Ã£o atual dos Correios e pode variar na postagem."
      : "Os valores simulam PAC e SEDEX para orientar a compra antes da postagem real.",
    options: [quote, sedexQuote]
  };
}

async function lookupAddress(cep) {
  const cleanCep = sanitizeCep(cep);
  if (cleanCep.length !== 8) {
    throw new Error("CEP inválido.");
  }

  try {
    const response = await fetch(`https://viacep.com.br/ws/${cleanCep}/json/`);
    const payload = await response.json();
    if (payload.erro) {
      throw new Error("CEP não encontrado.");
    }
    return {
      cep: cleanCep,
      street: payload.logradouro || "",
      district: payload.bairro || "",
      city: payload.localidade || "",
      state: payload.uf || ""
    };
  } catch (error) {
    return { cep: cleanCep, street: "", district: "", city: "", state: "" };
  }
}

async function lookupAddress(cep) {
  const cleanCep = sanitizeCep(cep);
  if (cleanCep.length !== 8) {
    throw new Error("CEP inválido.");
  }

  const providers = [
    {
      url: `https://viacep.com.br/ws/${cleanCep}/json/`,
      map(payload) {
        if (!payload || payload.erro) {
          return null;
        }
        return {
          cep: cleanCep,
          street: payload.logradouro || "",
          district: payload.bairro || "",
          city: payload.localidade || "",
          state: payload.uf || "",
          resolved: Boolean(payload.logradouro || payload.localidade || payload.uf),
          source: "ViaCEP"
        };
      }
    },
    {
      url: `https://brasilapi.com.br/api/cep/v1/${cleanCep}`,
      map(payload) {
        if (!payload || payload.errors) {
          return null;
        }
        return {
          cep: cleanCep,
          street: payload.street || "",
          district: payload.neighborhood || "",
          city: payload.city || "",
          state: payload.state || "",
          resolved: Boolean(payload.street || payload.city || payload.state),
          source: "BrasilAPI"
        };
      }
    }
  ];

  for (const provider of providers) {
    try {
      const response = await fetch(provider.url, { signal: AbortSignal.timeout(5000) });
      if (!response.ok) {
        continue;
      }

      const payload = await response.json();
      const address = provider.map(payload);
      if (address && address.resolved) {
        return address;
      }
    } catch (error) {
      continue;
    }
  }

  throw new Error("Não foi possível consultar o endereço pelo CEP agora. Você pode preencher manualmente e tentar novamente em instantes.");
}

function buildInitialCustomerMessage(order) {
  const preferences = [
    order.preferences.profile,
    order.preferences.level,
    order.preferences.stylePreference
  ]
    .filter(Boolean)
    .join(" | ");
  const address = [
    order.shippingAddress.street || order.shippingAddress.address,
    order.shippingAddress.number,
    order.shippingAddress.district,
    order.shippingAddress.city,
    order.shippingAddress.cep
  ]
    .filter(Boolean)
    .join(" | ");

  return [
    `Olá! Acabei de montar meu pedido ${order.package.title} e quero finalizar pelo atendimento do chat.`,
    `Frete selecionado: ${order.shippingQuote.service || order.shippingService || "PAC"} por ${formatCurrency(order.shippingQuote.price)}.`,
    `DestinatÃ¡rio: ${order.recipientName || order.customerName}.`,
    preferences ? `Filtros: ${preferences}.` : "",
    address ? `Endereço informado: ${address}.` : "",
    order.shippingAddress.reference ? `Referência: ${order.shippingAddress.reference}.` : "",
    `Observações: ${order.preferences.notes || "Sem observações adicionais."}`
  ]
    .filter(Boolean)
    .join(" ");
}

async function createMercadoPagoPreference(order, user) {
  const paymentsMode = getPaymentsMode();
  const payerName = sanitizeText(order.customerName || user?.name);
  const payerEmail = normalizeEmail(order.customerEmail || user?.email);
  if (!process.env.MP_ACCESS_TOKEN || paymentsMode === "mock") {
    return {
      checkoutUrl: `${appBaseUrl}/carrinho.html?orderId=${encodeURIComponent(order.id)}#pedidos`,
      reference: `mock-${order.id}`,
      mode: "mock"
    };
  }

  const returnBase = `${appBaseUrl}/carrinho.html?orderId=${encodeURIComponent(order.id)}`;

  const payload = {
    items: [
      {
        id: order.package.id,
        title: order.package.title,
        quantity: 1,
        currency_id: "BRL",
        unit_price: Number(order.total)
      }
    ],
    external_reference: order.id,
    payer: {
      name: payerName,
      email: payerEmail
    },
    back_urls: {
      success: `${returnBase}&paymentReturn=success#pedidos`,
      pending: `${returnBase}&paymentReturn=pending#pedidos`,
      failure: `${returnBase}&paymentReturn=failure#pedidos`
    },
    auto_return: "approved",
    notification_url: process.env.MP_NOTIFICATION_URL || `${appBaseUrl}/api/payments/mercadopago/webhook`,
    metadata: {
      orderId: order.id
    }
  };

  const response = await fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const result = await response.json();
  if (!response.ok) {
    console.error("Mercado Pago error:", result);
    throw new Error("Não foi possível gerar o checkout do Mercado Pago.");
  }

  return {
    checkoutUrl: result.init_point || result.sandbox_init_point || `${appBaseUrl}/carrinho.html?orderId=${encodeURIComponent(order.id)}#pedidos`,
    reference: result.id || order.id,
    mode: paymentsMode
  };
}

function getPaymentsMode() {
  return sanitizeText(process.env.PAYMENTS_MODE || "mock").toLowerCase() || "mock";
}

async function syncMercadoPagoPayment(paymentId) {
  if (!process.env.MP_ACCESS_TOKEN || getPaymentsMode() === "mock") {
    return null;
  }

  const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: {
      Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
      "Content-Type": "application/json"
    }
  });

  const result = await response.json();
  if (!response.ok) {
    console.error("Mercado Pago payment lookup error:", result);
    throw new Error("NÃ£o foi possÃ­vel consultar o pagamento no Mercado Pago.");
  }

  const orderId = sanitizeText(result.external_reference || result.metadata?.orderId);
  if (!orderId) {
    return null;
  }

  const orders = readData("orders.json");
  const order = orders.find((item) => item.id === orderId);
  if (!order) {
    return null;
  }

  applyMercadoPagoPayment(order, result);
  updateOrder(order);
  return order;
}

function applyMercadoPagoPayment(order, payment) {
  const normalizedStatus = normalizeMercadoPagoStatus(payment.status);
  const detailLabel = sanitizeText(payment.status_detail).replace(/_/g, " ");
  let note = `Pagamento atualizado pelo Mercado Pago: ${normalizedStatus}.`;

  if (detailLabel) {
    note = `${note} Detalhe: ${detailLabel}.`;
  }

  if (normalizedStatus === "paid") {
    note = "Pagamento confirmado pelo Mercado Pago. Nossa equipe jÃ¡ pode separar o pedido.";
  } else if (["cancelled", "rejected", "refunded"].includes(normalizedStatus)) {
    note = "O pagamento nÃ£o foi concluÃ­do. Gere um novo link para tentar novamente.";
  }

  markOrderPaymentState(order, {
    paymentId: String(payment.id || order.paymentId || ""),
    paymentStatus: normalizedStatus,
    status: normalizedStatus === "paid"
      ? "paid"
      : ["processing", "shipped", "finished"].includes(order.status)
        ? order.status
        : "awaiting_payment",
    note,
    customerMessage: buildPaymentCustomerMessage(order, normalizedStatus, detailLabel)
  });
}

function markOrderPaymentState(order, update) {
  const previousStatus = order.status;
  const previousPaymentStatus = order.paymentStatus;
  order.paymentId = update.paymentId || order.paymentId || null;
  order.paymentStatus = update.paymentStatus || order.paymentStatus;
  order.paymentUpdatedAt = new Date().toISOString();
  order.updatedAt = new Date().toISOString();

  if (update.status) {
    order.status = update.status;
  }

  const statusChanged = order.status !== previousStatus;
  const paymentChanged = order.paymentStatus !== previousPaymentStatus;

  if (statusChanged) {
    appendStatusHistory(order, order.status, update.note || statusNote(order.status));
    notifyCustomerStatusUpdate(order);
  } else if (paymentChanged) {
    createCustomerPaymentNotification(order, update.note || "O pagamento do pedido foi atualizado.");
  }

  if (update.customerMessage && (statusChanged || paymentChanged)) {
    createSystemChatMessage(order, update.customerMessage);
  }
}

function buildPaymentCustomerMessage(order, paymentStatus, detailLabel) {
  if (paymentStatus === "paid") {
    return `Recebemos a confirmaÃ§Ã£o do pagamento do pedido ${order.package.title}. Agora seguimos para a preparaÃ§Ã£o.`;
  }

  if (paymentStatus === "in_process") {
    return `O pagamento do pedido ${order.package.title} estÃ¡ em anÃ¡lise. Assim que o Mercado Pago concluir, atualizamos por aqui.`;
  }

  if (["cancelled", "rejected", "refunded"].includes(paymentStatus)) {
    return `O pagamento do pedido ${order.package.title} nÃ£o foi aprovado${detailLabel ? ` (${detailLabel})` : ""}. VocÃª pode gerar um novo link e tentar novamente.`;
  }

  return `Houve uma atualizaÃ§Ã£o no pagamento do pedido ${order.package.title}.`;
}

function normalizeMercadoPagoStatus(status) {
  const normalized = sanitizeText(status).toLowerCase();
  if (normalized === "approved") {
    return "paid";
  }
  if (normalized === "in_process") {
    return "in_process";
  }
  if (normalized === "refunded" || normalized === "charged_back") {
    return "refunded";
  }
  if (normalized === "rejected" || normalized === "cancelled") {
    return normalized;
  }
  return normalized || "pending";
}

function updateOrder(updatedOrder) {
  const orders = readData("orders.json");
  const index = orders.findIndex((item) => item.id === updatedOrder.id);
  if (index >= 0) {
    orders[index] = updatedOrder;
    writeData("orders.json", orders);
  }
}

function parseCookies(cookieHeader = "") {
  return cookieHeader.split(";").reduce((accumulator, part) => {
    const [name, ...value] = part.trim().split("=");
    if (!name) {
      return accumulator;
    }
    accumulator[name] = decodeURIComponent(value.join("="));
    return accumulator;
  }, {});
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function createId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function sanitizeText(value) {
  return String(value || "").trim();
}

function emptyAddress() {
  return {
    cep: "",
    street: "",
    number: "",
    complement: "",
    district: "",
    city: "",
    state: "",
    reference: ""
  };
}

function sanitizeAddress(source, fallback = emptyAddress()) {
  return {
    cep: sanitizeCep(source.customerCep || source.cep || fallback.cep),
    street: sanitizeText(source.customerAddress || source.street || fallback.street),
    number: sanitizeText(source.customerNumber || source.number || fallback.number),
    complement: sanitizeText(source.customerComplement || source.complement || fallback.complement),
    district: sanitizeText(source.customerDistrict || source.district || fallback.district),
    city: sanitizeText(source.customerCity || source.city || fallback.city),
    state: sanitizeText(source.customerState || source.state || fallback.state),
    reference: sanitizeText(source.deliveryReference || source.reference || fallback.reference)
  };
}

function isAddressComplete(address) {
  return Boolean(
    address &&
    sanitizeCep(address.cep).length === 8 &&
    sanitizeText(address.street) &&
    sanitizeText(address.number) &&
    sanitizeText(address.district) &&
    sanitizeText(address.city) &&
    sanitizeText(address.state)
  );
}

function sanitizeCep(value) {
  return String(value || "").replace(/\D/g, "");
}

function roundCurrency(value) {
  return Number(Number(value).toFixed(2));
}

function formatCurrency(value) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(Number(value || 0));
}
