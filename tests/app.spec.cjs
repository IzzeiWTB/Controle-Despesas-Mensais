const { test, expect } = require('@playwright/test');

async function login(page) {
  await page.goto('/');
  await page.locator('#api-key').fill('browser-test-only');
  await page.locator('#access-form button').click();
  await expect(page.locator('#dashboard')).toBeVisible();
}

test('login, CRUD, month filters, budgets, privacy, CSV and logout', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.locator('#api-key').fill('invalid-key');
  await page.locator('#access-form button').click();
  await expect(page.locator('#access-error')).toContainText('inválida');
  await login(page);
  await page.locator('#period').fill('2026-10');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');
  await page.locator('#add').click();
  await page.locator('[name=descricao]').fill('=Mercado teste');
  await page.locator('[name=valor]').fill('125.50');
  await expect(page.locator('[name=data]')).toHaveValue(/2026-10-/);
  await page.locator('[name=conta]').fill('Carteira de teste');
  await page.locator('[name=recorrente]').check();
  await page.locator('#movement-form [type=submit]').click();
  await expect(page.locator('.transaction')).toHaveCount(1);
  await expect(page.locator('.transaction')).toContainText('Carteira de teste');
  await expect(page.locator('.transaction')).toContainText('Recorrente');
  await page.reload();
  await expect(page.locator('#dashboard')).toBeVisible();
  await page.locator('#period').fill('2026-10');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('.transaction')).toHaveCount(1);
  await page.locator('[data-edit]').click();
  await page.locator('[name=valor]').fill('99.90');
  await page.locator('#movement-form [type=submit]').click();
  await expect(page.locator('#expenses')).toContainText('99,90');
  await page.locator('#search').fill('sem correspondencia');
  await expect(page.locator('.transaction')).toHaveCount(0);
  await page.locator('#search').fill('');
  await page.locator('#edit-budgets').click();
  await page.locator('#budget-fields [name="Alimentação"]').fill('200');
  await page.locator('#budget-form [type=submit]').click();
  await expect(page.locator('#budget-list')).toContainText('100,10');
  await page.locator('#privacy').click();
  await expect(page.locator('#expenses')).toHaveText('••••••');
  await expect(page.locator('#saving-rate')).toHaveText('••••');
  await expect(page.locator('#insight-text')).toContainText('Valores ocultos');
  await page.locator('#privacy').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export').click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  let csv = ''; for await (const chunk of stream) csv += chunk.toString();
  expect(csv).toContain("'=Mercado teste");
  await page.locator('#period').fill('2026-11');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');
  await expect(page.locator('.transaction')).toHaveCount(0);
  await page.locator('#period').fill('2026-10');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('.transaction')).toHaveCount(1);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('[data-delete]').click();
  await expect(page.locator('.transaction')).toHaveCount(0);
  await page.locator('#logout').click();
  await expect(page.locator('#access')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('clareza-api-key'))).toBeNull();
  expect(errors).toEqual([]);
});

test('mobile editing is accessible and page has no horizontal overflow', async ({ page, request }) => {
  const result = await request.post('/api/movimentacoes', {
    headers: { 'X-API-Key': 'browser-test-only' },
    data: { descricao: 'Teste celular', valor: 10, categoria: 'Outros', tipo: 'SAIDA', data: '2026-10-16' }
  });
  const item = await result.json();
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await login(page);
    await page.locator('#period').fill('2026-10');
    await page.locator('#period').dispatchEvent('change');
    await expect(page.locator('[data-edit]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await page.locator('[data-edit]').click();
    await expect(page.locator('#movement-dialog')).toBeVisible();
    await page.locator('#close').click();
    await page.screenshot({ path: 'test-results/mobile.png', fullPage: true });
  } finally { await request.delete(`/api/movimentacoes/${item.id}`, { headers: { 'X-API-Key': 'browser-test-only' } }); }
});

test('failed reload clears old month totals and exposes retry', async ({ page }) => {
  await login(page);
  await page.route('**/api/movimentacoes?**', route => route.abort());
  await page.locator('#period').fill('2026-11');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('#dashboard-status')).toContainText('Sem conexão');
  await expect(page.locator('#balance')).toHaveText('—');
  await expect(page.locator('#export')).toBeDisabled();
  await page.unroute('**/api/movimentacoes?**');
  await page.locator('#reload').click();
  await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');
});

test('service worker does not cache authenticated responses', async ({ page }) => {
  await login(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.locator('#dashboard')).toBeVisible();
  const cached = await page.evaluate(async () => {
    const names = await caches.keys();
    const all = await Promise.all(names.map(async name => (await (await caches.open(name)).keys()).map(request => request.url)));
    return all.flat();
  });
  expect(cached.some(url => url.includes('/api/'))).toBeFalsy();
});

test('financial goals, recurring repeat, and account breakdown', async ({ page }) => {
  await login(page);
  await page.locator('#period').fill('2026-10');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');

  // Test Goal creation
  await page.locator('#add-goal').click();
  await page.locator('#goal-form [name=nome]').fill('Comprar notebook');
  await page.locator('#goal-form [name=valorAlvo]').fill('4000');
  await page.locator('#goal-form [name=valorAtual]').fill('1500');
  await page.locator('#goal-form [name=prazo]').fill('2026-12-31');
  await page.locator('#goal-form [type=submit]').click();
  await expect(page.locator('.goal')).toHaveCount(1);
  await expect(page.locator('.goal')).toContainText('Comprar notebook');
  await expect(page.locator('.goal')).toContainText('38%');

  // Edit Goal
  await page.locator('[data-edit-goal]').click();
  await page.locator('#goal-form [name=valorAtual]').fill('4000');
  await page.locator('#goal-form [type=submit]').click();
  await expect(page.locator('.goal')).toContainText('100%');

  // Delete Goal
  page.once('dialog', dialog => dialog.accept());
  await page.locator('[data-delete-goal]').click();
  await expect(page.locator('.goal')).toHaveCount(0);

  // Add movement with account
  await page.locator('#add').click();
  await page.locator('[name=descricao]').fill('Salário Mensal');
  await page.locator('[name=valor]').fill('5000');
  await page.locator('[name=tipo]').selectOption('ENTRADA');
  await page.locator('[name=conta]').fill('Banco do Brasil');
  await page.locator('[name=recorrente]').check();
  await page.locator('#movement-form [type=submit]').click();

  // Verify account breakdown
  await expect(page.locator('#account-list')).toContainText('Banco do Brasil');
  await expect(page.locator('#account-list')).toContainText('5.000,00');

  // Go to next month 2026-11 and repeat recurring
  await page.locator('#period').fill('2026-11');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');
  await expect(page.locator('.transaction')).toHaveCount(0);

  page.once('dialog', dialog => dialog.accept());
  await page.locator('#repeat-recurring').click();
  await expect(page.locator('.transaction')).toHaveCount(1);
  await expect(page.locator('.transaction')).toContainText('Salário Mensal');

  // Clean up
  page.once('dialog', dialog => dialog.accept());
  await page.locator('[data-delete]').click();
  await page.locator('#period').fill('2026-10');
  await page.locator('#period').dispatchEvent('change');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('[data-delete]').click();
});

test('ai categorization, insights and open finance synchronization', async ({ page }) => {
  await login(page);
  await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');

  // 1. AI Categorization in movement form
  await page.locator('#add').click();
  await page.locator('[name=descricao]').fill('iFood Marmita');
  await page.locator('#ai-cat-btn').click();
  await expect(page.locator('[name=categoria]')).toHaveValue('Alimentação');
  await expect(page.locator('#form-error')).toContainText('Alimentação');
  await page.locator('#close').click();

  // 2. Open Finance synchronization (mock sandbox)
  await page.locator('#open-finance-btn').click();
  await expect(page.locator('#of-dialog')).toBeVisible();
  await expect(page.locator('.of-meupluggy')).toContainText('MEU PLUGGY');
  await page.locator('#link-item-btn').click();
  await expect(page.locator('#of-error')).toContainText('Item ID');
  await page.locator('#of-item-id').fill('item-de-teste-123');
  await page.locator('#of-item-nome').fill('Nubank');
  await page.locator('#link-item-btn').click();
  await expect(page.locator('#of-error')).toContainText('PLUGGY_CLIENT_ID');
  await expect(page.locator('#of-items')).toBeEmpty();
  await page.locator('.of-more summary').click();
  await page.locator('#sync-of-btn').click();
  await expect(page.locator('#dashboard-status')).toContainText('Open Finance sincronizado');
  await expect(page.locator('#of-accounts-list')).toContainText('Nubank');
  await expect(page.locator('#of-accounts-list')).toContainText('Cartão');
  await expect(page.locator('#of-accounts-list')).toContainText('Fatura atual:');
  await expect(page.locator('#of-investments-list')).toContainText('Total em Investimentos');
  await expect(page.locator('#of-investments-list')).toContainText('Tesouro Selic 2029');
  await expect(page.locator('#overview')).toBeVisible();
  await expect(page.locator('#ov-saldo')).toHaveText(/4\.730,80/);
  await expect(page.locator('#ov-faturas')).toHaveText(/1\.820,45/);
  await page.locator('#privacy').click();
  await expect(page.locator('#ov-liquido')).toHaveText('••••••');
  await page.locator('#privacy').click();
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 800 });

  // 3. AI Insights
  await page.locator('#ai-insight-btn').click();
  await expect(page.locator('#dashboard-status')).toContainText('gerada com');
  await expect(page.locator('#insight-title')).not.toHaveText('Seu resumo está pronto.');
  await expect(page.locator('#ai-suggestions')).toBeVisible();

  // 4. Remove sandbox test data after confirming the preview
  await page.locator('#open-finance-btn').click();
  await expect(page.locator('#of-dialog')).toBeVisible();
  await page.locator('.of-more').evaluate(details => { details.open = true; });
  let preview = '';
  page.once('dialog', dialog => { preview = dialog.message(); dialog.accept(); });
  await page.locator('#clean-test-btn').click();
  await expect(page.locator('#of-info')).toContainText('Removidos: 3 conta(s), 3 investimento(s)');
  expect(preview).toContain('Conta Corrente Nubank');
  await expect(page.locator('#of-accounts-list')).not.toContainText('Ultravioleta');
  await expect(page.locator('#of-investments-list')).not.toContainText('Tesouro Selic 2029');
  await expect(page.locator('#list')).not.toContainText('Netflix Assinatura Mensal');
  await page.locator('#clean-test-btn').click();
  await expect(page.locator('#of-info')).toHaveText('Nenhum dado de teste encontrado.');
});

test('bank statement import previews, imports and does not duplicate', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const csv = 'date,title,amount\n2025-03-03,Uber Trip,23.40\n2025-03-05,Padaria Central,18.00\n2025-03-10,Pagamento recebido,-500.00\n';
  const file = { name: 'fatura-2025-03.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) };
  await login(page);

  await page.locator('#import-btn').click();
  await expect(page.locator('#import-dialog')).toBeVisible();
  await page.locator('#import-form [name=arquivo]').setInputFiles(file);
  await page.locator('#import-form [name=contaImportacao]').fill('Cartão teste');
  await page.locator('#import-form [type=submit]').click();
  await expect(page.locator('#import-preview')).toContainText('fatura de cartão');
  await expect(page.locator('#import-preview')).toContainText('2 novo(s)');
  await expect(page.locator('#import-preview .import-item')).toHaveCount(3);
  await expect(page.locator('#import-preview')).toContainText('Transporte');
  await expect(page.locator('#import-card-row')).toBeVisible();
  await expect(page.locator('#import-confirm')).toHaveText('Importar 2 lançamento(s)');
  await page.locator('#import-confirm').click();

  await expect(page.locator('#import-dialog')).toBeHidden();
  await expect(page.locator('#dashboard-status')).toContainText('2 lançamento(s) importado(s)');
  await expect(page.locator('#period')).toHaveValue('2025-03');
  await expect(page.locator('.transaction')).toHaveCount(2);
  await expect(page.locator('#list')).toContainText('Cartão teste');
  await expect(page.locator('#expenses')).toContainText('41,40');

  await page.locator('#import-btn').click();
  await page.locator('#import-form [name=arquivo]').setInputFiles(file);
  await page.locator('#import-form [name=contaImportacao]').fill('Cartão teste');
  await page.locator('#import-form [type=submit]').click();
  await expect(page.locator('#import-preview')).toContainText('2 já importado(s)');
  await expect(page.locator('#import-confirm')).toBeDisabled();
  await page.locator('#import-form [name=arquivo]').setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('nome,idade\nAna,30\n') });
  await page.locator('#import-form [type=submit]').click();
  await expect(page.locator('#import-error')).toContainText('CSV não reconhecido');
  await page.locator('#close-import').click();
  await expect(page.locator('.transaction')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('muse ai dialog, mcp purchase simulation, transaction logging, and mobile layout', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await login(page);

  await page.locator('#muse-btn').click();
  await expect(page.locator('#muse-dialog')).toBeVisible();
  await expect(page.locator('#muse-status')).toContainText('Conector MCP ativo');
  await expect(page.locator('#muse-url')).toHaveValue(/\/api\/mcp$/);
  await expect(page.locator('#muse-connect-prompt')).toHaveValue(/Secure Credentials Store/);
  await expect(page.locator('#muse-alert-prompt')).toHaveValue(/novidades_lancamentos/);
  await page.locator('#close-muse').click();
  await expect(page.locator('#muse-dialog')).toBeHidden();

  // Verify mobile layout at 375px with dialog closed and open
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.locator('#muse-btn').click();
  await expect(page.locator('#muse-dialog')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await page.locator('#close-muse').click();

  // Reject main APP_API_KEY on /api/mcp
  const forbidden = await request.post('/api/mcp', {
    headers: { Authorization: 'Bearer browser-test-only' },
    data: { jsonrpc: '2.0', id: 0, method: 'initialize' }
  });
  expect(forbidden.status()).toBe(401);

  // Exercise /api/mcp with MUSE_API_KEY
  const headers = { Authorization: 'Bearer muse-test-only' };
  const initRes = await request.post('/api/mcp', {
    headers,
    data: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }
  });
  expect(initRes.status()).toBe(200);
  expect((await initRes.json()).result.serverInfo.name).toBe('clareza-financeiro');

  const toolsRes = await request.post('/api/mcp', {
    headers,
    data: { jsonrpc: '2.0', id: 2, method: 'tools/list' }
  });
  const toolsJson = await toolsRes.json();
  expect(toolsJson.result.tools.map(t => t.name)).toContain('simular_compra');

  const simRes = await request.post('/api/mcp', {
    headers,
    data: {
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'simular_compra', arguments: { valor: 90, descricao: 'Restaurante Muse', periodo: '2026-10' } }
    }
  });
  const simBody = await simRes.json();
  expect(simBody.result.isError).toBe(false);
  expect(JSON.parse(simBody.result.content[0].text).categoria).toBe('Alimentação');

  const regRes = await request.post('/api/mcp', {
    headers,
    data: {
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: {
        name: 'registrar_lancamento',
        arguments: {
          descricao: 'Café via Muse E2E',
          valor: 18.50,
          data: '2026-10-20',
          conta: 'Nubank',
          chaveIdempotencia: 'e2e-muse-1'
        }
      }
    }
  });
  const regJson = await regRes.json();
  expect(regJson.result.isError).toBe(false);
  const created = JSON.parse(regJson.result.content[0].text);
  expect(created.criado).toBe(true);

  await page.locator('#period').fill('2026-10');
  await page.locator('#period').dispatchEvent('change');
  await expect(page.locator('.transaction')).toContainText('Café via Muse E2E');
  page.once('dialog', dialog => dialog.accept());
  await page.locator(`.transaction [data-delete="${created.lancamento.id}"]`).click();
  await expect(page.locator('#list')).not.toContainText('Café via Muse E2E');
  expect(errors).toEqual([]);
});

test('mobile 360px and 375px layout, bottom navigation, long bank names, and zero element clipping', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const headers = { 'X-API-Key': 'browser-test-only' };
  const now = new Date();
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const createdIds = [];
  let goalId = null;

  const sampleTx = [
    { descricao: '99Food *LISLEY KEVIM VRio de Janeiro BR', valor: 48.90, categoria: 'Alimentação', tipo: 'SAIDA', conta: 'Itau · cartão 2210', data: `${ym}-05` },
    { descricao: 'JUROS SALDO UTILIZ ATE LIMITE PERIODO CONTRATUAL', valor: 39.45, categoria: 'Outros', tipo: 'SAIDA', conta: 'Itau', data: `${ym}-04` },
    { descricao: 'Pagamento de Pix QR Code ASSEMBLEIA LEGISLATIVA', valor: 120.00, categoria: 'Outros', tipo: 'SAIDA', conta: 'Itau', data: `${ym}-03` },
    { descricao: 'Transferência enviada pelo Pix WILLIAN MARCOS BASTOS', valor: 287.00, categoria: 'Outros', tipo: 'SAIDA', conta: 'Nubank', data: `${ym}-07` },
    { descricao: 'Mercadolivre*Techdate Parcela 6/10', valor: 149.90, categoria: 'Outros', tipo: 'SAIDA', conta: 'Nubank · cartão 2999', data: `${ym}-12` },
    { descricao: 'Posto 66 Combustível Avenida Brasil', valor: 180.00, categoria: 'Transporte', tipo: 'SAIDA', conta: 'Nubank · cartão 2999', data: `${ym}-03` },
    { descricao: 'Entrada de parcelamento Cartão', valor: 210.00, categoria: 'Outros', tipo: 'SAIDA', conta: 'Itau', data: `${ym}-03` },
    { descricao: 'Salário Empresa Principal', valor: 4200.00, categoria: 'Salário', tipo: 'ENTRADA', conta: 'Nubank', data: `${ym}-02` }
  ];

  async function assertNoClipping(selectors) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    const clipped = await page.evaluate(sel => {
      const vw = window.innerWidth;
      const issues = [];
      for (const el of document.querySelectorAll(sel)) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        if (rect.left < -1 || rect.right > vw + 1) {
          issues.push(`${el.tagName}.${el.className || el.id} left=${Math.round(rect.left)} right=${Math.round(rect.right)} vw=${vw}`);
        }
      }
      return issues;
    }, selectors);
    expect(clipped).toEqual([]);
  }

  try {
    for (const tx of sampleTx) {
      const res = await request.post('/api/movimentacoes', { headers, data: tx });
      createdIds.push((await res.json()).id);
    }
    const gRes = await request.post('/api/metas', {
      headers,
      data: { nome: 'Reserva de emergência', valorAlvo: 10000, valorAtual: 3500, prazo: `${ym}-28` }
    });
    goalId = (await gRes.json()).id;
    await request.put('/api/limites', { headers, data: { Alimentação: 600, Transporte: 400 } });
    await request.post('/api/open-finance/sincronizar', { headers, data: { itemId: 'mock-sandbox-item' } });

    await page.setViewportSize({ width: 360, height: 800 });
    await login(page);
    await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');
    await expect(page.locator('#mobile-nav')).toBeVisible();
    await expect(page.locator('#overview')).toBeVisible();

    const checkSelectors = '.transaction, .amount, [data-edit], #add, #type-filter, #account-filter, .ledger-bar, .cf-card, .bills-card, .bill-card, .bill-status, .bill-filter-btn, #theme-toggle, .day-group-head, .of-card, .of-tag, .overview-grid article, .insight-pill, #mobile-nav, #mobile-nav button, .goal, .account-item, .budget';

    // Tab: Inicio (Fatura atual + top 6 items + Ver todos)
    await expect(page.locator('#bills-section')).toBeVisible();
    await expect(page.locator('#bills-section')).toContainText('Fatura atual');
    await expect(page.locator('#bills-list')).toContainText('Cartão de Crédito Ultravioleta');
    await expect(page.locator('#bills-list .bill-status')).toContainText('Aberta');
    await expect(page.locator('#bills-list')).toContainText('1.820,45');
    await expect(page.locator('#bills-list')).toContainText('Fecha');
    await expect(page.locator('#bills-list')).toContainText('Vence');
    await expect(page.locator('.transaction')).toHaveCount(6);
    await expect(page.locator('#show-all-tx')).toBeVisible();
    await assertNoClipping(checkSelectors);
    await page.screenshot({ path: 'test-results/mobile-inicio.png', fullPage: true });

    // Switch to Extrato via "Ver todos"
    await page.locator('#show-all-tx').click();
    await expect(page.locator('#dashboard')).toHaveAttribute('data-tab', 'extrato');
    expect(await page.locator('.transaction').count()).toBeGreaterThanOrEqual(8);
    await expect(page.locator('#show-all-tx')).toBeHidden();
    await assertNoClipping(checkSelectors);
    await page.screenshot({ path: 'test-results/mobile-extrato.png', fullPage: true });

    // Quick add button opens bottom-sheet modal cleanly
    await page.locator('#mobile-add-btn').click();
    await expect(page.locator('#movement-dialog')).toBeVisible();
    await assertNoClipping('#movement-dialog, #movement-form input, #movement-form select');
    await page.locator('#close').click();

    // Tab: Planejar
    await page.locator('#mobile-nav [data-tab="planejar"]').click();
    await expect(page.locator('#budget-list')).toContainText('Alimentação');
    await expect(page.locator('#goal-list')).toContainText('Reserva de emergência');
    await assertNoClipping(checkSelectors);
    await page.screenshot({ path: 'test-results/mobile-planejar.png', fullPage: true });

    // Tab: Contas
    await page.locator('#mobile-nav [data-tab="contas"]').click();
    await expect(page.locator('#of-accounts-list')).toContainText('Cartão de Crédito Ultravioleta');
    await expect(page.locator('#of-accounts-list .card-usage')).toBeVisible();
    await expect(page.locator('#of-investments-list')).toContainText('Tesouro Selic 2029');
    await assertNoClipping(checkSelectors);
    await page.screenshot({ path: 'test-results/mobile-contas.png', fullPage: true });

    // Hardware back returns to inicio tab; verify dark-mode bills + Ver lancamentos + 375px width
    expect(await page.evaluate(() => window.clarezaBack())).toBe(true);
    await expect(page.locator('#dashboard')).toHaveAttribute('data-tab', 'inicio');
    await page.locator('#theme-toggle').click();
    await assertNoClipping(checkSelectors);
    await page.screenshot({ path: 'test-results/mobile-bills-dark.png', fullPage: true });
    await page.locator('#theme-toggle').click();

    await page.locator('#bills-list .bill-filter-btn').first().click();
    await expect(page.locator('#dashboard')).toHaveAttribute('data-tab', 'extrato');
    await expect(page.locator('#account-filter')).toHaveValue('Nubank');
    await expect(page.locator('#list')).toContainText('Uber *Trip Central');
    await page.locator('#account-filter').selectOption('TODAS');
    await page.locator('#mobile-nav [data-tab="inicio"]').click();

    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoClipping(checkSelectors);
    expect(errors).toEqual([]);
  } finally {
    await request.post('/api/open-finance/limpar-dados-teste?confirmar=true', { headers }).catch(() => {});
    for (const id of createdIds) {
      await request.delete(`/api/movimentacoes/${id}`, { headers }).catch(() => {});
    }
    if (goalId) await request.delete(`/api/metas/${goalId}`, { headers }).catch(() => {});
    await request.put('/api/limites', { headers, data: { Alimentação: 0, Transporte: 0 } }).catch(() => {});
  }
});

test('cash flow category bars, pending expenses, ledger filters, month nav and dark theme', async ({ page, request }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const headers = { 'X-API-Key': 'browser-test-only' };
  const pad2 = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  const now = new Date();
  const ym = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);
  const prevYm = `${prevMonthDate.getFullYear()}-${pad2(prevMonthDate.getMonth() + 1)}`;
  const oldDate = new Date(now.getFullYear(), now.getMonth() - 5, 10);

  const createdIds = [];
  const seed = [
    { descricao: 'Posto 66 Gasolina', valor: 180.00, categoria: 'Combustível', tipo: 'SAIDA', conta: 'Nubank · cartão 2999', data: iso(now), status: 'POSTED' },
    { descricao: 'Salário Mensal', valor: 4200.00, categoria: 'Salário', tipo: 'ENTRADA', conta: 'Itau', data: iso(now), status: 'POSTED' },
    { descricao: 'Compra Pendente App', valor: 250.00, categoria: 'Compras', tipo: 'SAIDA', conta: 'Nubank · cartão 2999', data: iso(now), status: 'PENDING' },
    { descricao: 'Supermercado 90D', valor: 320.00, categoria: 'Mercado', tipo: 'SAIDA', conta: 'Itau', data: iso(prevMonthDate), status: 'POSTED' },
    { descricao: 'Revisão Carro Antiga', valor: 900.00, categoria: 'Veículo', tipo: 'SAIDA', conta: 'Itau', data: iso(oldDate), status: 'POSTED' }
  ];

  try {
    for (const tx of seed) {
      const res = await request.post('/api/movimentacoes', { headers, data: tx });
      expect(res.ok()).toBeTruthy();
      createdIds.push((await res.json()).id);
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await login(page);
    await expect(page.locator('#dashboard-status')).toContainText('Dados atualizados');

    // 1. Cash flow cards: Mês -> 90D -> Tudo and Despesas futuras
    await expect(page.locator('#cashflow-section')).toBeVisible();
    await expect(page.locator('#cf-expenses-total')).toContainText('180,00');
    await expect(page.locator('#cf-expenses-bars')).toContainText('Combustível');
    await expect(page.locator('#cf-future-total')).toContainText('250,00');
    await expect(page.locator('#cf-future-bars')).toContainText('Compras');

    await page.locator('#cf-window-tabs [data-cf-window="90D"]').click();
    await expect(page.locator('#cf-expenses-total')).toContainText('500,00');
    await expect(page.locator('#cf-expenses-bars')).toContainText('Mercado');

    await page.locator('#cf-window-tabs [data-cf-window="TUDO"]').click();
    await expect(page.locator('#cf-expenses-bars')).toContainText('Veículo');
    await expect(page.locator('#cf-expenses-bars')).toContainText('900,00');

    await page.locator('#cf-window-tabs [data-cf-window="MES"]').click();
    await expect(page.locator('#cf-expenses-total')).toContainText('180,00');

    // 2. New Extrato: day groups, pending pill, account filter, type pills, month arrows
    await expect(page.locator('.day-group-head')).toHaveCount(1);
    await expect(page.locator('#list .pending-pill')).toHaveCount(1);
    await expect(page.locator('#ledger-in')).toContainText('4.200,00');
    await expect(page.locator('#ledger-out')).toContainText('430,00');

    await page.locator('#account-filter').selectOption('Itau');
    await expect(page.locator('.transaction')).toHaveCount(1);
    await expect(page.locator('#list')).toContainText('Salário Mensal');
    await page.locator('#account-filter').selectOption('TODAS');
    await expect(page.locator('.transaction')).toHaveCount(3);

    await page.locator('#type-filter [data-type="ENTRADA"]').click();
    await expect(page.locator('.transaction')).toHaveCount(1);
    await page.locator('#type-filter [data-type="SAIDA"]').click();
    await expect(page.locator('.transaction')).toHaveCount(2);
    await page.locator('#type-filter [data-type="TODOS"]').click();
    await expect(page.locator('.transaction')).toHaveCount(3);

    await page.locator('#prev-month').click();
    await expect(page.locator('#period')).toHaveValue(prevYm);
    await expect(page.locator('#list')).toContainText('Supermercado 90D');
    await page.locator('#next-month').click();
    await expect(page.locator('#period')).toHaveValue(ym);
    await expect(page.locator('#list')).toContainText('Posto 66 Gasolina');

    // 3. Dark theme toggle + persistence + desktop/mobile screenshots without clipping
    await page.locator('#theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#theme-toggle')).toHaveAttribute('aria-pressed', 'true');

    await page.reload();
    await expect(page.locator('#dashboard')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#cashflow-section')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await page.screenshot({ path: 'test-results/desktop-dark.png', fullPage: true });

    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    const darkClipped = await page.evaluate(() => {
      const vw = window.innerWidth;
      const issues = [];
      for (const el of document.querySelectorAll('#theme-toggle, .cf-card, .ledger-bar, #account-filter, #type-filter button, .day-group-head, .transaction, #mobile-nav, #mobile-nav button')) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        if (rect.left < -1 || rect.right > vw + 1) issues.push(`${el.tagName}.${el.className || el.id} right=${Math.round(rect.right)} vw=${vw}`);
      }
      return issues;
    });
    expect(darkClipped).toEqual([]);
    await page.screenshot({ path: 'test-results/mobile-dark.png', fullPage: true });

    // Restore light theme before ending
    await page.locator('#theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.evaluate(() => localStorage.removeItem('clareza-cf-window'));
    expect(errors).toEqual([]);
  } finally {
    for (const id of createdIds) {
      await request.delete(`/api/movimentacoes/${id}`, { headers }).catch(() => {});
    }
  }
});
