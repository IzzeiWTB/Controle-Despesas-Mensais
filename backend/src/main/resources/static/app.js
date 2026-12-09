'use strict';

const $ = selector => document.querySelector(selector);
const nativeAndroid = window.Capacitor?.isNativePlatform?.() === true;
const CATEGORIES = [
  'Alimentação', 'Mercado', 'Transporte', 'Combustível', 'Veículo',
  'Compras', 'Serviços', 'Assinaturas', 'Moradia', 'Saúde',
  'Lazer', 'Educação', 'Pets', 'Impostos e taxas', 'Salário', 'Outros'
];
const ICONS = {
  Alimentação: '⌁', Mercado: '▤', Transporte: '↗', Combustível: '▲', Veículo: '⚙',
  Compras: '◇', Serviços: '❖', Assinaturas: '▶', Moradia: '⌂', Saúde: '✚',
  Lazer: '◌', Educação: '☰', Pets: '●', 'Impostos e taxas': '%', Salário: '↓', Outros: '·'
};
const CATEGORY_COLORS = {
  'Combustível': '#e04f5f', 'Veículo': '#8b7cf6', Compras: '#7c8cf8', Assinaturas: '#f472b6',
  Mercado: '#22b8cf', 'Serviços': '#eab308', 'Alimentação': '#2bb673', 'Educação': '#3b82f6',
  Moradia: '#f59e0b', 'Saúde': '#ef4444', Transporte: '#06b6d4', Lazer: '#a855f7',
  Pets: '#ec4899', 'Impostos e taxas': '#fb923c', 'Salário': '#16a34a', Outros: '#64748b'
};
const INVESTMENT_TYPES = { RENDA_FIXA: 'Renda fixa', ACOES: 'Ações', FUNDOS: 'Fundos', CRIPTO: 'Cripto', OUTROS: 'Outros' };
const formatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const pad = number => String(number).padStart(2, '0');
const localDate = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const clean = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function readStorage(storage, key, fallback = '') { try { return storage.getItem(key) ?? fallback; } catch { return fallback; } }
function store(storage, key, value) { try { storage.setItem(key, value); return true; } catch { return false; } }
const configured = document.querySelector('meta[name="clareza-api"]')?.content;
const DEFAULT_API = configured ? new URL(configured, location.href).href : 'https://controle-despesas-mensais.onrender.com/api';
let apiUrl = readStorage(sessionStorage, 'clareza-api-url', DEFAULT_API);
let apiKey = readStorage(sessionStorage, 'clareza-api-key');
let privacyMode = readStorage(localStorage, 'clareza-privacy-mode') === 'true';
let theme = readStorage(localStorage, 'clareza-theme', 'light') === 'dark' ? 'dark' : 'light';
const savedWindow = readStorage(localStorage, 'clareza-cf-window', 'MES');
let cfWindow = ['MES', '90D', 'TUDO'].includes(savedWindow) ? savedWindow : 'MES';
let movements = [], budgets = {}, goals = [], ofAccounts = [], ofInvestments = [], ofItems = [], summary = null, editingId = null, editingGoalId = null, deferredInstallPrompt;
let loadedPeriod = null, loadVersion = 0, cfVersion = 0, saving = false, exporting = false, activeTab = 'inicio', activeType = 'TODOS', activeAccount = 'TODAS';
const money = value => privacyMode ? '••••••' : formatter.format(value || 0);
const cents = value => Math.round(Number(value) * 100);

function applyTheme(next) {
  theme = next === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  const toggle = $('#theme-toggle');
  if (toggle) {
    const dark = theme === 'dark';
    toggle.textContent = dark ? '☀️' : '🌙';
    toggle.setAttribute('aria-pressed', String(dark));
    toggle.setAttribute('aria-label', dark ? 'Alternar para tema claro' : 'Alternar para tema escuro');
    toggle.title = dark ? 'Alternar para tema claro' : 'Alternar para tema escuro';
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = theme === 'dark' ? '#0d1110' : '#102b24';
  store(localStorage, 'clareza-theme', theme);
}

function loadBudgets() {
  try {
    const legacy = apiUrl === 'https://controle-despesas-mensais.onrender.com/api' ? readStorage(localStorage, 'clareza-budgets', '{}') : '{}';
    const saved = JSON.parse(readStorage(localStorage, `clareza-budgets:${apiUrl}`, legacy));
    budgets = Object.fromEntries(CATEGORIES.map(category => {
      const value = Number(saved?.[category]);
      return [category, Number.isFinite(value) && value >= 0 ? value : 0];
    }));
  } catch { budgets = {}; }
}
function bounds(period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error('Selecione um mês válido.');
  const [year, month] = period.split('-').map(Number);
  return { start: `${period}-01`, end: `${period}-${pad(new Date(year, month, 0).getDate())}` };
}
function monthName(period) { return new Date(`${period}-01T12:00:00`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); }
function validateUrl(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('Use HTTPS para sua API, ou HTTP apenas em localhost.');
  }
  return url.href.replace(/\/$/, '');
}
async function request(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    let response;
    try {
      response = await fetch(`${apiUrl}${path}`, {
        ...options, cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: { 'X-API-Key': apiKey, ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}) }
      });
    } catch {
      throw new Error(controller.signal.aborted ? 'O servidor demorou para responder. Aguarde e tente novamente.' : 'Sem conexão com o servidor. Verifique sua internet e o endereço da API.');
    }
    if (!response.ok) {
      if (response.status === 401) {
        endSession();
        throw new Error('Chave inválida ou expirada. Entre novamente.');
      }
      if ([413, 422, 502].includes(response.status)) {
        const body = await response.json().catch(() => null);
        if (body?.erro) throw new Error(body.erro);
        if (response.status === 502) throw new Error('A conexão bancária (Pluggy) falhou ou não está configurada. Nenhum dado fictício foi criado; tente novamente.');
        throw new Error('Arquivo não reconhecido. Use um extrato OFX ou CSV exportado pelo banco.');
      }
      if (response.status === 400) throw new Error('Revise os campos: descrição, data, categoria e valor com até duas casas decimais.');
      if (response.status === 404) throw new Error('Registro ou endereço não encontrado. Atualize a lista.');
      if (response.status === 409) throw new Error('A operação já foi realizada por outra requisição. Atualize a lista.');
      throw new Error(`O servidor não concluiu a operação (${response.status}). Tente novamente.`);
    }
    return response.status === 204 ? null : await response.json();
  } finally { clearTimeout(timeout); }
}
function status(message, error = false) {
  $('#dashboard-status').textContent = message;
  $('#dashboard-status').classList.toggle('danger', error);
}
function totals() {
  const sum = type => movements.filter(x => x.tipo === type).reduce((total, x) => total + cents(x.valor), 0) / 100;
  const entries = sum('ENTRADA'), expenses = sum('SAIDA');
  return { entries, expenses, balance: (cents(entries) - cents(expenses)) / 100 };
}
async function load() {
  const period = $('#period').value;
  const range = bounds(period), version = ++loadVersion;
  loadedPeriod = null;
  movements = [];
  render();
  status('Carregando lançamentos… O primeiro acesso ao servidor pode demorar.');
  try {
    const items = await request(`/movimentacoes?inicio=${range.start}&fim=${range.end}`);
    if (version !== loadVersion) return false;
    if (!Array.isArray(items)) throw new Error('Resposta inesperada. Confira o endereço da API.');
    movements = items;
    try {
      const remoteBudgets = await request('/limites');
      if (remoteBudgets && typeof remoteBudgets === 'object') {
        budgets = Object.fromEntries(CATEGORIES.map(category => {
          const val = Number(remoteBudgets[category]);
          return [category, Number.isFinite(val) && val >= 0 ? val : 0];
        }));
        store(localStorage, `clareza-budgets:${apiUrl}`, JSON.stringify(budgets));
      }
    } catch { /* use local cache */ }
    try {
      const remoteGoals = await request('/metas');
      goals = Array.isArray(remoteGoals) ? remoteGoals : [];
    } catch { /* keep goals empty if offline */ }
    try {
      const accs = await request('/open-finance/contas');
      ofAccounts = Array.isArray(accs) ? accs : [];
      const invs = await request('/open-finance/investimentos');
      ofInvestments = Array.isArray(invs) ? invs : [];
      const linked = await request('/open-finance/itens');
      ofItems = Array.isArray(linked) ? linked : [];
    } catch { ofAccounts = []; ofInvestments = []; ofItems = []; }
    try { summary = await request(`/resumo?periodo=${period}&janela=${cfWindow}`); } catch { summary = null; }
    if (version !== loadVersion) return false;
    loadedPeriod = period;
    render();
    status(`${items.length} lançamento(s) em ${monthName(period)}. Dados atualizados.`);
    return true;
  } catch (error) {
    if (version === loadVersion) { status(error.message, true); render(); }
    throw error;
  }
}
function capitalize(text) { return text ? text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1) : ''; }
function formatLedgerMonth(period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period || '')) return '';
  return capitalize(monthName(period).replace(' de ', ' '));
}
function shiftPeriod(delta) {
  const current = $('#period').value || localDate().slice(0, 7);
  const [year, month] = current.split('-').map(Number);
  const next = new Date(year, month - 1 + delta, 1);
  $('#period').value = `${next.getFullYear()}-${pad(next.getMonth() + 1)}`;
  reload();
}
function syncAccountFilter() {
  const select = $('#account-filter');
  if (!select) return;
  const names = new Set();
  let hasEmpty = false;
  for (const m of movements) {
    const conta = (m.conta || '').trim();
    if (conta) names.add(conta);
    else hasEmpty = true;
  }
  const sorted = [...names].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const options = ['<option value="TODAS">Todas as contas</option>',
    ...sorted.map(name => `<option value="${clean(name)}">${clean(name)}</option>`)];
  if (hasEmpty) options.push('<option value="__SEM_CONTA__">Sem conta informada</option>');
  select.innerHTML = options.join('');
  if (![...select.options].some(opt => opt.value === activeAccount)) activeAccount = 'TODAS';
  select.value = activeAccount;
}
function setTypeFilter(type) {
  activeType = ['TODOS', 'ENTRADA', 'SAIDA'].includes(type) ? type : 'TODOS';
  syncTypePills();
  renderList();
}
function renderCategoryBars(list, emptyMessage) {
  if (!Array.isArray(list) || !list.length) return `<p class="cf-empty">${emptyMessage}</p>`;
  return list.map(item => {
    const cat = item.categoria || 'Outros';
    const pct = privacyMode ? 0 : Math.max(4, Math.min(100, Number(item.percentual || 0)));
    const color = CATEGORY_COLORS[cat] || CATEGORY_COLORS.Outros;
    return `<div class="cf-bar-row">
      <div class="cf-bar-meta"><span>${clean(cat)}</span><strong class="cf-val">${money(item.total)}</strong></div>
      <div class="cf-bar-track" aria-hidden="true"><i class="cf-bar-fill" style="width:${pct}%;background:${color}"></i></div>
    </div>`;
  }).join('');
}
function renderCashFlow() {
  const ready = loadedPeriod === $('#period').value && summary?.periodo === loadedPeriod;
  const fc = ready ? summary?.fluxoCaixa : null;
  const desp = fc?.despesas, fut = fc?.despesasFuturas;
  const visible = Boolean(fc && (Number(desp?.quantidade || 0) > 0 || Number(fut?.quantidade || 0) > 0));
  $('#cashflow-section').classList.toggle('hidden', !visible);
  document.querySelectorAll('#cf-window-tabs [data-cf-window]').forEach(btn => {
    const active = btn.dataset.cfWindow === cfWindow;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  if (!visible) return;
  const monthOnly = monthName(summary.periodo).split(' de ')[0];
  $('#cf-expenses-total').textContent = money(desp?.total || 0);
  $('#cf-expenses-sub').textContent = fc.janela === '90D'
    ? 'Últimos 90 dias (despesas efetivadas)'
    : fc.janela === 'TUDO'
      ? 'Todo o histórico (despesas efetivadas)'
      : `Despesas efetivadas de ${monthOnly}`;
  $('#cf-expenses-bars').innerHTML = renderCategoryBars(desp?.categorias, 'Nenhuma despesa efetivada neste período.');
  $('#cf-future-total').textContent = money(fut?.total || 0);
  const pend = Number(fut?.quantidadePendentes || 0), prev = Number(fut?.quantidadePrevistos || 0);
  $('#cf-future-sub').textContent = pend && prev
    ? `${pend} pendente(s) · ${prev} previsto(s)`
    : pend ? `${pend} lançamento(s) pendente(s)`
      : prev ? `${prev} gasto(s) previsto(s) no mês`
        : 'Nenhuma despesa futura ou pendente';
  $('#cf-future-bars').innerHTML = renderCategoryBars(fut?.categorias, 'Sem despesas futuras ou pendentes.');
}
function formatShortDate(iso) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '';
}
function isDueSoon(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return false;
  const diffDays = (new Date(`${iso}T12:00:00`) - new Date(`${localDate()}T12:00:00`)) / 86400000;
  return diffDays >= 0 && diffDays <= 5;
}
const BILL_STATUS_LABELS = {
  ABERTA: { text: 'Aberta', cls: 'open', title: 'Valor da fatura aberta informado pelo banco' },
  FECHADA: { text: 'Fechada', cls: 'closed', title: 'Fatura fechada aguardando vencimento ou pagamento' },
  ESTIMADA: { text: 'Estimada', cls: 'est', title: 'Estimada pelos lançamentos desde o último fechamento' },
  LIMITE_UTILIZADO: { text: 'Limite usado', cls: 'used', title: 'O banco ainda não enviou o detalhe da fatura; exibindo o limite comprometido total' }
};
function cardAvailableLimit(card, utilizado) {
  if (card.limiteDisponivel != null) return Math.max(0, Number(card.limiteDisponivel));
  const lim = Number(card.limiteCredito || 0);
  return lim > 0 ? Math.max(0, lim - utilizado) : null;
}
function buildBillFallback() {
  const cards = ofAccounts.filter(a => a.tipo === 'CARTAO_CREDITO')
    .sort((a, b) => Math.max(0, Number(b.faturaAtual || 0)) - Math.max(0, Number(a.faturaAtual || 0)));
  let total = 0, limiteDisponivel = 0, limiteUtilizadoTotal = 0;
  const cartoes = cards.map(c => {
    const fatura = Math.max(0, Number(c.faturaAtual || 0));
    const utilizado = c.limiteUtilizado != null ? Math.max(0, Number(c.limiteUtilizado)) : fatura;
    const limite = Number(c.limiteCredito || 0);
    const disp = cardAvailableLimit(c, utilizado);
    total += fatura;
    limiteUtilizadoTotal += utilizado;
    if (disp != null) limiteDisponivel += disp;
    return {
      instituicao: c.instituicao, nome: c.nome, rotuloConta: c.rotuloConta || c.instituicao,
      faturaAtual: fatura, limiteUtilizado: utilizado, statusFatura: c.statusFatura,
      limiteCredito: c.limiteCredito, limiteDisponivel: disp,
      percentualUso: limite > 0 ? Math.round((utilizado / limite) * 1000) / 10 : 0,
      fechamentoFatura: c.fechamentoFatura, vencimentoFatura: c.vencimentoFatura
    };
  });
  return { total, limiteDisponivel, limiteUtilizadoTotal, quantidadeCartoes: cartoes.length, cartoes };
}
function renderBills() {
  const ready = loadedPeriod === $('#period').value;
  const info = ready ? (summary?.periodo === loadedPeriod && Array.isArray(summary?.faturas?.cartoes) ? summary.faturas : buildBillFallback()) : null;
  const cartoes = info?.cartoes || [];
  $('#bills-section').classList.toggle('hidden', !ready || !cartoes.length);
  if (!ready || !cartoes.length) return;
  const totalFaturas = Number(info.total || 0);
  const totalUsed = info.limiteUtilizadoTotal != null
    ? Number(info.limiteUtilizadoTotal)
    : cartoes.reduce((s, c) => s + (c.limiteUtilizado != null ? Math.max(0, Number(c.limiteUtilizado)) : Math.max(0, Number(c.faturaAtual || 0))), 0);
  const showTotalUsed = Math.abs(totalUsed - totalFaturas) >= 0.01;
  $('#bills-total').textContent = money(totalFaturas);
  $('#bills-limit-sub').textContent = privacyMode
    ? `${cartoes.length} cartão(ões) conectado(s)`
    : `${showTotalUsed ? `Limite usado: ${money(totalUsed)} · ` : ''}Livre: ${money(info.limiteDisponivel || 0)} · ${cartoes.length} cartão(ões)`;
  $('#bills-list').innerHTML = cartoes.map(c => {
    const fatura = Math.max(0, Number(c.faturaAtual || 0));
    const utilizado = c.limiteUtilizado != null ? Math.max(0, Number(c.limiteUtilizado)) : fatura;
    const limite = Math.max(0, Number(c.limiteCredito || 0));
    const disp = cardAvailableLimit(c, utilizado);
    const pct = limite > 0 ? Number(c.percentualUso ?? (utilizado / limite * 100)) : 0;
    const barPct = privacyMode ? 0 : Math.min(100, Math.round(pct));
    const over = !privacyMode && limite > 0 && pct >= 80;
    const fecha = formatShortDate(c.fechamentoFatura);
    const vence = formatShortDate(c.vencimentoFatura);
    const dateParts = [];
    if (fecha) dateParts.push(`Fecha ${fecha}`);
    if (vence) dateParts.push(`Vence ${vence}`);
    const soon = isDueSoon(c.vencimentoFatura);
    const statusInfo = BILL_STATUS_LABELS[c.statusFatura];
    const statusBadge = statusInfo
      ? `<span class="bill-status ${statusInfo.cls}" title="${clean(statusInfo.title)}">${clean(statusInfo.text)}</span>`
      : '';
    const diffUsed = Math.abs(utilizado - fatura) >= 0.01;
    const meta = privacyMode
      ? 'Valores ocultos'
      : diffUsed
        ? (limite > 0
          ? `Limite usado: ${money(utilizado)} (${Math.round(pct)}%) · Livre: ${money(disp ?? 0)}`
          : `Limite usado: ${money(utilizado)}${disp != null ? ` · Livre: ${money(disp)}` : ''}`)
        : limite > 0
          ? `${Math.round(pct)}% do limite · Livre: ${money(disp ?? 0)}`
          : disp != null
            ? `Limite livre: ${money(disp)}`
            : 'Sem limite informado';
    return `<article class="bill-card">
      <div class="bill-top">
        <div class="bill-id">
          <div class="bill-inst-row"><small>${clean(c.instituicao)}</small>${statusBadge}</div>
          <strong>${clean(c.nome)}</strong>
        </div>
        <strong class="bill-amount">${money(fatura)}</strong>
      </div>
      ${dateParts.length ? `<small class="bill-dates${soon ? ' due-soon' : ''}">${dateParts.join(' · ')}</small>` : ''}
      ${limite > 0 ? `<div class="progress card-usage ${over ? 'over' : ''}" aria-hidden="true"><i style="width:${barPct}%"></i></div>` : ''}
      <div class="bill-footer">
        <small class="bill-meta">${meta}</small>
        <button type="button" class="text-action bill-filter-btn" data-bill-account="${clean(c.rotuloConta || '')}" data-bill-inst="${clean(c.instituicao || '')}">Ver lançamentos →</button>
      </div>
    </article>`;
  }).join('');
}
function render() {
  const ready = loadedPeriod === $('#period').value;
  $('#export').disabled = exporting || !ready || !movements.length;
  $('#repeat-recurring').disabled = !ready;
  const { entries, expenses, balance } = totals();
  for (const [id, value] of [['balance', balance], ['entries', entries], ['expenses', expenses]]) {
    $(`#${id}`).textContent = ready ? money(value) : '—';
  }
  $('#saving-rate').textContent = !ready ? '—' : privacyMode ? '••••' : entries ? `${Math.round(balance / entries * 100)}%` : '—';
  $('#balance').classList.toggle('negative', ready && balance < 0);
  $('#balance-note').textContent = ready && balance < 0 ? 'As despesas registradas superam as entradas' : 'Entradas menos despesas registradas, sem saldo bancário inicial';
  $('#month-description').textContent = `Acompanhe seus registros de ${monthName($('#period').value)}.`;
  const largest = [...movements.filter(x => x.tipo === 'SAIDA')].sort((a, b) => b.valor - a.valor)[0];
  $('#insight-title').textContent = ready ? 'Uma leitura dos seus registros.' : 'Aguardando seus dados.';
  $('#insight-text').textContent = !ready ? 'Atualize para consultar este período.' : privacyMode ? 'Valores ocultos. Mostre os valores para ver o resumo.' : largest ? `A maior despesa registrada é ${largest.descricao}: ${money(largest.valor)}. Este resumo considera apenas os lançamentos cadastrados.` : 'Adicione suas entradas e despesas para acompanhar o mês.';
  syncAccountFilter();
  renderList();
  renderBudgets();
  renderGoals();
  renderOpenFinance();
  renderAccounts();
  renderBills();
  renderOverview();
  renderCashFlow();
}
function renderList() {
  $('#ledger-month-label').textContent = formatLedgerMonth($('#period').value);
  if (!loadedPeriod) {
    $('#ledger-in').textContent = '↘ —';
    $('#ledger-out').textContent = '↗ —';
    $('#list').innerHTML = '<p class="empty">Os dados deste mês ainda não foram carregados.</p>';
    $('#show-all-tx').classList.add('hidden');
    return;
  }
  const term = $('#search').value.trim().toLocaleLowerCase('pt-BR');
  const visible = movements.filter(x => {
    if (activeType !== 'TODOS' && x.tipo !== activeType) return false;
    const conta = (x.conta || '').trim();
    if (activeAccount === '__SEM_CONTA__' && conta) return false;
    if (activeAccount !== 'TODAS' && activeAccount !== '__SEM_CONTA__' && conta !== activeAccount) return false;
    return `${x.descricao} ${x.categoria} ${x.conta || ''}`.toLocaleLowerCase('pt-BR').includes(term);
  }).sort((a, b) => b.data.localeCompare(a.data));
  const sumFiltered = type => visible.filter(x => x.tipo === type).reduce((acc, x) => acc + cents(x.valor), 0) / 100;
  $('#ledger-in').textContent = `↘ ${money(sumFiltered('ENTRADA'))}`;
  $('#ledger-out').textContent = `↗ ${money(sumFiltered('SAIDA'))}`;
  const isMobile = window.matchMedia('(max-width: 720px)').matches;
  const collapsed = isMobile && activeTab === 'inicio' && !term && activeType === 'TODOS' && activeAccount === 'TODAS' && visible.length > 6;
  const shown = collapsed ? visible.slice(0, 6) : visible;
  const todayIso = localDate();
  if (!shown.length) {
    $('#list').innerHTML = '<p class="empty">Nenhum lançamento encontrado. Use “Adicionar” para começar.</p>';
  } else {
    let lastDate = '';
    const html = [];
    for (const x of shown) {
      if (x.data !== lastDate) {
        lastDate = x.data;
        const d = new Date(`${x.data}T12:00:00`);
        const weekday = capitalize(d.toLocaleDateString('pt-BR', { weekday: 'long' }));
        html.push(`<div class="day-group-head"><strong>${pad(d.getDate())}</strong><span>${clean(weekday)}</span></div>`);
      }
      const pendente = x.status === 'PENDING' || x.data > todayIso;
      html.push(`<article class="transaction">
        <span class="category-icon" aria-hidden="true">${ICONS[x.categoria] || '·'}</span>
        <div class="transaction-copy"><strong>${clean(x.descricao)}</strong><small>${clean(x.categoria)} · ${new Date(`${x.data}T12:00:00`).toLocaleDateString('pt-BR')}${x.conta ? ` · ${clean(x.conta)}` : ''}${x.recorrente ? ' · Recorrente' : ''}${pendente ? ' <span class="pending-pill">Pendente</span>' : ''}</small></div>
        <strong class="amount ${x.tipo === 'ENTRADA' ? 'income-text' : ''}">${privacyMode ? money(0) : `${x.tipo === 'ENTRADA' ? '+' : '−'} ${money(x.valor)}`}</strong>
        <div class="row-actions"><button data-edit="${clean(x.id)}" aria-label="Editar ${clean(x.descricao)}">Editar</button><button data-delete="${clean(x.id)}" aria-label="Excluir ${clean(x.descricao)}">×</button></div></article>`);
    }
    $('#list').innerHTML = html.join('');
  }
  $('#show-all-tx').classList.toggle('hidden', !collapsed);
  if (collapsed) $('#show-all-tx').textContent = `Ver todos os ${visible.length} lançamentos →`;
}
function renderBudgets() {
  if (!loadedPeriod) { $('#budget-list').innerHTML = '<p class="empty">Aguardando os lançamentos do mês.</p>'; return; }
  $('#budget-list').innerHTML = CATEGORIES.filter(category => budgets[category] || movements.some(x => x.categoria === category && x.tipo === 'SAIDA')).map(category => {
    const spent = movements.filter(x => x.categoria === category && x.tipo === 'SAIDA').reduce((sum, x) => sum + cents(x.valor), 0) / 100;
    const limit = Number(budgets[category] || 0), over = limit && spent > limit;
    const percentage = !privacyMode && limit ? Math.min(100, Math.round(spent / limit * 100)) : 0;
    return `<div class="budget"><div><span>${category}</span><strong>${money(spent)} <small>${limit ? `/ ${money(limit)}` : 'sem limite'}</small></strong></div><div class="progress ${over && !privacyMode ? 'over' : ''}" aria-hidden="true"><i style="width:${percentage}%"></i></div><small>${privacyMode ? 'Valores ocultos' : limit ? over ? `${money(spent - limit)} acima do limite` : `${money(limit - spent)} disponíveis no limite` : 'Defina um limite para acompanhar'}</small></div>`;
  }).join('') || '<p class="empty">Defina limites para acompanhar suas categorias.</p>';
}
function renderGoals() {
  if (!loadedPeriod) { $('#goal-list').innerHTML = '<p class="empty">Aguardando carregamento.</p>'; return; }
  if (!goals.length) {
    $('#goal-list').innerHTML = '<p class="empty">Nenhuma meta cadastrada. Use “+ Nova meta” para começar.</p>';
    return;
  }
  $('#goal-list').innerHTML = goals.map(g => {
    const alvo = Number(g.valorAlvo) || 0;
    const atual = Number(g.valorAtual) || 0;
    const pct = alvo > 0 ? Math.min(100, Math.round((atual / alvo) * 100)) : 0;
    const concluida = atual >= alvo && alvo > 0;
    const prazoFmt = g.prazo ? new Date(`${g.prazo}T12:00:00`).toLocaleDateString('pt-BR') : null;
    return `<div class="goal">
      <div class="goal-header">
        <strong>${clean(g.nome)}</strong>
        <div class="row-actions">
          <button data-edit-goal="${clean(g.id)}" aria-label="Editar meta ${clean(g.nome)}">Editar</button>
          <button data-delete-goal="${clean(g.id)}" aria-label="Excluir meta ${clean(g.nome)}">×</button>
        </div>
      </div>
      <div class="progress ${concluida ? 'completed' : ''}" aria-hidden="true"><i style="width:${privacyMode ? 0 : pct}%"></i></div>
      <div class="goal-values">
        <span>${privacyMode ? '••••' : `${pct}% concluído`}</span>
        <strong>${privacyMode ? money(0) : `${money(atual)} / ${money(alvo)}`}</strong>
      </div>
      ${prazoFmt ? `<small class="goal-date">Prazo: ${prazoFmt}</small>` : ''}
    </div>`;
  }).join('');
}
function renderAccounts() {
  if (!loadedPeriod) { $('#account-list').innerHTML = '<p class="empty">Aguardando lançamentos.</p>'; return; }
  const accounts = {};
  for (const m of movements) {
    const name = (m.conta && m.conta.trim()) ? m.conta.trim() : 'Sem conta informada';
    if (!accounts[name]) accounts[name] = { entradas: 0, despesas: 0 };
    if (m.tipo === 'ENTRADA') accounts[name].entradas += cents(m.valor);
    else accounts[name].despesas += cents(m.valor);
  }
  const keys = Object.keys(accounts);
  if (!keys.length) {
    $('#account-list').innerHTML = '<p class="empty">Nenhum lançamento no período.</p>';
    return;
  }
  $('#account-list').innerHTML = keys.sort().map(name => {
    const ent = accounts[name].entradas / 100;
    const desp = accounts[name].despesas / 100;
    const saldo = (accounts[name].entradas - accounts[name].despesas) / 100;
    return `<div class="account-item">
      <div>
        <strong>${clean(name)}</strong>
        <small>Entradas: ${money(ent)} · Despesas: ${money(desp)}</small>
      </div>
      <strong class="${saldo < 0 ? 'danger' : saldo > 0 ? 'income-text' : ''}">${money(saldo)}</strong>
    </div>`;
  }).join('');
}
function renderOpenFinance() {
  if (!loadedPeriod) {
    $('#of-accounts-list').innerHTML = '<p class="empty">Aguardando carregamento.</p>';
    $('#of-investments-list').innerHTML = '<p class="empty">Aguardando carregamento.</p>';
    return;
  }
  if (!ofAccounts.length) {
    $('#of-accounts-list').innerHTML = '<p class="empty">Nenhuma conta conectada. Conecte pelo Open Finance.</p>';
  } else {
    $('#of-accounts-list').innerHTML = ofAccounts.map(acc => {
      const isCard = acc.tipo === 'CARTAO_CREDITO';
      const tagLabel = isCard ? 'Cartão' : (acc.tipo === 'POUPANCA' ? 'Poupança' : 'Conta Corrente');
      const tagClass = isCard ? 'of-tag card' : 'of-tag';
      const fatura = Math.max(0, Number(acc.faturaAtual || 0));
      const utilizado = acc.limiteUtilizado != null ? Math.max(0, Number(acc.limiteUtilizado)) : fatura;
      const limite = Math.max(0, Number(acc.limiteCredito || 0));
      const disponivel = isCard ? cardAvailableLimit(acc, utilizado) : null;
      const usagePct = !privacyMode && isCard && limite > 0 ? Math.min(100, Math.round((utilizado / limite) * 100)) : 0;
      const overLimit = !privacyMode && isCard && limite > 0 && usagePct >= 80;
      const cardDates = [];
      if (isCard && acc.fechamentoFatura) cardDates.push(`Fecha ${formatShortDate(acc.fechamentoFatura)}`);
      if (isCard && acc.vencimentoFatura) cardDates.push(`Vence ${formatShortDate(acc.vencimentoFatura)}`);
      const billLabel = acc.statusFatura === 'FECHADA' ? 'Fatura fechada:'
        : acc.statusFatura === 'ESTIMADA' ? 'Fatura estimada:'
          : acc.statusFatura === 'LIMITE_UTILIZADO' ? 'Limite utilizado:'
            : 'Fatura atual:';
      const usedExtra = !privacyMode && Math.abs(utilizado - fatura) >= 0.01 ? ` · Limite usado: ${money(utilizado)}` : '';
      const details = isCard
        ? `${billLabel} <strong>${money(acc.faturaAtual || 0)}</strong> · Limite: ${money(acc.limiteCredito || 0)}${usedExtra}${disponivel != null ? ` · Disponível: ${money(disponivel)}` : ''}${cardDates.length ? `<br><span class="muted">${cardDates.join(' · ')}</span>` : ''}`
        : `Saldo disponível: <strong class="${acc.saldo < 0 ? 'danger' : 'income-text'}">${money(acc.saldo || 0)}</strong>`;
      const usageBar = isCard && limite > 0
        ? `<div class="progress card-usage ${overLimit ? 'over' : ''}" aria-hidden="true"><i style="width:${usagePct}%"></i></div>`
        : '';
      return `<div class="of-card">
        <div class="of-card-header">
          <div>
            <strong>${clean(acc.instituicao)}</strong>
            <small class="muted" style="display:block">${clean(acc.nome)}</small>
          </div>
          <span class="${tagClass}">${tagLabel}</span>
        </div>
        <div class="goal-values" style="margin-top:8px">
          <span>${details}</span>
        </div>
        ${usageBar}
      </div>`;
    }).join('');
  }

  if (!ofInvestments.length) {
    $('#of-investments-list').innerHTML = '<p class="empty">Nenhum investimento sincronizado.</p>';
  } else {
    const totalInvestido = ofInvestments.reduce((sum, inv) => sum + cents(inv.valorInvestido || 0), 0) / 100;
    const itemsHtml = ofInvestments.map(inv => {
      const rentab = inv.rentabilidade != null ? ` · Rentab.: ${Number(inv.rentabilidade).toFixed(2).replace('.', ',')}%` : '';
      return `<div class="of-card">
        <div class="of-card-header">
          <div>
            <strong>${clean(inv.instituicao)}</strong>
            <small class="muted" style="display:block">${clean(inv.nome)}</small>
          </div>
          <span class="of-tag inv">${clean(INVESTMENT_TYPES[inv.tipo] || inv.tipo || 'Investimento')}</span>
        </div>
        <div class="goal-values" style="margin-top:8px">
          <span>Posição: <strong>${money(inv.valorInvestido || 0)}</strong>${rentab}</span>
        </div>
      </div>`;
    }).join('');
    $('#of-investments-list').innerHTML = `<div class="account-item inv-total-banner">
      <div>
        <strong>Total em Investimentos</strong>
        <small>Patrimônio consolidado</small>
      </div>
      <strong>${money(totalInvestido)}</strong>
    </div>` + itemsHtml;
  }
}
const FORECAST_ORIGINS = { RECORRENTE: 'Recorrente', PARCELA: 'Parcela', DETECTADO: 'Todo mês' };
/** Visão geral: saldo real das contas conectadas, faturas, investimentos, previstos e projeção do mês. */
function renderOverview() {
  const ready = loadedPeriod === $('#period').value && summary?.periodo === loadedPeriod;
  const wealth = summary?.patrimonio;
  const previstos = ready && Array.isArray(summary.previstos) ? summary.previstos : [];
  const visible = ready && (wealth?.temContas || Number(wealth?.investimentos) > 0 || previstos.length || summary.ritmo);
  $('#overview').classList.toggle('hidden', !visible);
  if (!visible) return;
  $('#ov-saldo').textContent = money(wealth.saldoContas);
  $('#ov-saldo').classList.toggle('danger', !privacyMode && wealth.saldoContas < 0);
  $('#ov-contas').textContent = wealth.quantidadeContas ? `${wealth.quantidadeContas} conta(s) conectada(s)` : 'Nenhuma conta conectada';
  $('#ov-faturas').textContent = money(wealth.faturasAbertas);
  $('#ov-limite').textContent = wealth.quantidadeCartoes ? `Limite livre: ${money(wealth.limiteDisponivel)}` : 'Nenhum cartão conectado';
  $('#ov-invest').textContent = money(wealth.investimentos);
  $('#ov-liquido').textContent = money(wealth.patrimonioLiquido);
  $('#ov-liquido').classList.toggle('danger', !privacyMode && wealth.patrimonioLiquido < 0);
  $('#ov-updated').textContent = wealth.atualizadoEm ? `Bancos atualizados em ${new Date(wealth.atualizadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : '';

  const month = monthName(summary.periodo).split(' de ')[0];
  const parts = [];
  if (summary.saldoPrevistoFimMes != null) {
    const projected = Number(summary.saldoPrevistoFimMes);
    parts.push(`<div class="forecast-total"><div><span>Saldo previsto no fim de ${clean(month)}</span><small>Saldo em contas + entradas previstas − gastos previstos − faturas abertas</small></div><strong class="${!privacyMode && projected < 0 ? 'negative' : ''}">${money(projected)}</strong></div>`);
  }
  if (summary.ritmo) {
    const pace = summary.ritmo;
    parts.push(`<p class="forecast-pace">${privacyMode ? 'Valores ocultos.' : `Até hoje você gastou ${money(pace.despesasAteHoje)} em ${clean(month)} (média de ${money(pace.mediaDiaria)} por dia). Nesse ritmo, as despesas do mês chegam a cerca de <strong>${money(pace.projecaoDespesasMes)}</strong>.`}</p>`);
  }
  if (previstos.length) {
    const rows = previstos.map(item => `<article class="forecast-item">
      <span class="category-icon" aria-hidden="true">${ICONS[item.categoria] || '·'}</span>
      <div class="transaction-copy"><strong>${clean(item.descricao)}</strong><small>${new Date(`${item.dataPrevista}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} · ${FORECAST_ORIGINS[item.origem] || 'Previsto'}${item.conta ? ` · ${clean(item.conta)}` : ''}</small></div>
      <strong class="amount ${item.tipo === 'ENTRADA' ? 'income-text' : ''}">${privacyMode ? money(0) : `${item.tipo === 'ENTRADA' ? '+' : '−'} ${money(item.valor)}`}</strong></article>`).join('');
    const incoming = Number(summary.totalPrevistoEntradas) > 0 ? ` · Entradas: ${money(summary.totalPrevistoEntradas)}` : '';
    parts.push(`<div class="forecast-head"><h3>Previstos para ${clean(month)}</h3><span class="muted">Gastos: ${money(summary.totalPrevistoSaidas)}${incoming}</span></div><div class="forecast-list">${rows}</div><p class="forecast-pace">Recorrentes marcados, próximas parcelas e contas que se repetem todo mês e ainda não apareceram neste mês.</p>`);
  } else if (summary.mesAtual) {
    parts.push('<p class="forecast-pace">Nenhum gasto previsto pendente: as contas que se repetem já apareceram neste mês.</p>');
  }
  $('#ov-forecast').innerHTML = parts.join('');
}
function openMovement(item) {
  editingId = item?.id || null;
  const form = $('#movement-form');
  form.reset();
  $('#form-error').textContent = '';
  $('#form-title').textContent = item ? 'Editar lançamento' : 'Novo lançamento';
  const date = localDate();
  form.elements.data.value = item?.data || (date.startsWith($('#period').value) ? date : `${$('#period').value}-01`);
  if (item) {
    if (![...form.elements.categoria.options].some(option => option.value === item.categoria)) form.elements.categoria.add(new Option(item.categoria, item.categoria));
    for (const key of ['descricao', 'valor', 'categoria', 'tipo', 'conta']) form.elements[key].value = item[key] ?? '';
  }
  form.elements.recorrente.checked = Boolean(item?.recorrente);
  $('#movement-dialog').showModal();
}
function syncTypePills() {
  document.querySelectorAll('#type-filter [data-type]').forEach(btn => {
    const active = btn.dataset.type === activeType;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}
function endSession() {
  ++loadVersion;
  ++cfVersion;
  try { sessionStorage.removeItem('clareza-api-key'); } catch { /* unavailable storage */ }
  apiKey = '';
  movements = [];
  goals = [];
  ofAccounts = [];
  ofInvestments = [];
  summary = null;
  ofItems = [];
  loadedPeriod = null;
  activeType = 'TODOS';
  activeAccount = 'TODAS';
  $('#api-key').value = '';
  $('#dashboard').classList.add('hidden');
  $('#bills-section').classList.add('hidden');
  $('#cashflow-section').classList.add('hidden');
  $('#access').classList.remove('hidden');
  $('#logout').classList.add('hidden');
  $('#privacy').classList.add('hidden');
  $('#mobile-nav').classList.add('hidden');
  syncTypePills();
  setTab('inicio', false);
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  render();
}
async function connect() {
  const button = $('#access-form button');
  button.disabled = true;
  $('#access-error').textContent = 'Conectando… O servidor pode levar até 90 segundos para responder.';
  try {
    apiUrl = validateUrl($('#api-url').value.trim());
    apiKey = $('#api-key').value.trim();
    if (!apiKey) throw new Error('Informe sua chave de acesso.');
    loadBudgets();
    if (!await load()) return;
    store(sessionStorage, 'clareza-api-url', apiUrl);
    store(sessionStorage, 'clareza-api-key', apiKey);
    $('#api-key').value = '';
    $('#access-error').textContent = '';
    $('#access').classList.add('hidden');
    for (const id of ['dashboard', 'privacy', 'logout', 'mobile-nav']) $(`#${id}`).classList.remove('hidden');
    setTab(activeTab, false);
    autoSync();
  } catch (error) { $('#access-error').textContent = error.message; }
  finally { button.disabled = false; }
}
async function reload() { try { await load(); } catch (error) { if (!apiKey) $('#access-error').textContent = error.message; } }
$('#access-form').onsubmit = event => { event.preventDefault(); connect(); };
$('#logout').onclick = endSession;
$('#reload').onclick = reload;
$('#period').onchange = () => { if (!$('#period').value) $('#period').value = localDate().slice(0, 7); reload(); };
$('#prev-month').onclick = () => shiftPeriod(-1);
$('#next-month').onclick = () => shiftPeriod(1);
$('#search').oninput = renderList;
$('#account-filter').onchange = () => { activeAccount = $('#account-filter').value; renderList(); };
$('#type-filter').onclick = event => {
  const btn = event.target.closest('[data-type]');
  if (!btn) return;
  setTypeFilter(btn.dataset.type);
};
$('#cf-window-tabs').onclick = async event => {
  const btn = event.target.closest('[data-cf-window]');
  if (!btn || btn.dataset.cfWindow === cfWindow) return;
  cfWindow = btn.dataset.cfWindow;
  store(localStorage, 'clareza-cf-window', cfWindow);
  renderCashFlow();
  const period = $('#period').value;
  if (loadedPeriod !== period) return;
  const v = ++cfVersion;
  try {
    const res = await request(`/resumo?periodo=${period}&janela=${cfWindow}`);
    if (v !== cfVersion || loadedPeriod !== period) return;
    summary = res;
    renderCashFlow();
  } catch { /* mantem exibicao atual se falhar */ }
};
$('#bills-list').onclick = event => {
  const btn = event.target.closest('.bill-filter-btn');
  if (!btn) return;
  const rotulo = btn.dataset.billAccount || '';
  const inst = btn.dataset.billInst || '';
  const opts = [...$('#account-filter').options].map(o => o.value);
  let match = opts.find(v => v === rotulo && v !== 'TODAS');
  if (!match && inst) {
    const normInst = inst.toLocaleLowerCase('pt-BR');
    match = opts.find(v => v !== 'TODAS' && v !== '__SEM_CONTA__' && v.toLocaleLowerCase('pt-BR').includes(normInst));
  }
  if (match) {
    $('#search').value = '';
    activeAccount = match;
    $('#account-filter').value = match;
  } else {
    activeAccount = 'TODAS';
    $('#account-filter').value = 'TODAS';
    $('#search').value = inst || rotulo;
  }
  setTypeFilter('TODOS');
  if (window.matchMedia('(max-width: 720px)').matches) {
    setTab('extrato');
  } else {
    $('#ledger-bar').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};
$('#add').onclick = () => openMovement();
$('#close').onclick = () => { if (!saving) $('#movement-dialog').close(); };
$('#movement-dialog').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
$('#movement-form').onsubmit = async event => {
  event.preventDefault();
  if (saving) return;
  const form = event.currentTarget, data = Object.fromEntries(new FormData(form));
  const payload = { ...data, descricao: data.descricao.trim(), conta: data.conta.trim(), valor: Number(data.valor), recorrente: data.recorrente === 'on' };
  if (!payload.descricao || !Number.isFinite(payload.valor) || payload.valor <= 0) { $('#form-error').textContent = 'Informe descrição e valor válidos.'; return; }
  saving = true;
  const controls = [...form.elements];
  controls.forEach(control => control.disabled = true);
  $('#form-error').textContent = 'Salvando…';
  try {
    await request(editingId ? `/movimentacoes/${editingId}` : '/movimentacoes', { method: editingId ? 'PUT' : 'POST', body: JSON.stringify(payload) });
    $('#movement-dialog').close();
    $('#period').value = payload.data.slice(0, 7);
    try { await load(); }
    catch { status('Lançamento salvo, mas a lista não pôde ser atualizada. Use Atualizar antes de cadastrar novamente.', true); }
  } catch (error) {
    const message = `${error.message} Se a conexão caiu durante o envio, atualize a lista antes de tentar novamente.`;
    $('#form-error').textContent = message;
    if (!apiKey) $('#access-error').textContent = message;
  } finally { saving = false; controls.forEach(control => control.disabled = false); }
};
$('#list').onclick = async event => {
  const edit = event.target.closest('[data-edit]'), remove = event.target.closest('[data-delete]');
  if (edit) { const item = movements.find(x => String(x.id) === edit.dataset.edit); if (item) openMovement(item); }
  if (remove && !remove.disabled && confirm('Excluir este lançamento? Essa operação não pode ser desfeita.')) {
    remove.disabled = true;
    try { await request(`/movimentacoes/${remove.dataset.delete}`, { method: 'DELETE' }); await reload(); }
    catch (error) { status(error.message, true); if (!apiKey) $('#access-error').textContent = error.message; }
    finally { remove.disabled = false; }
  }
};
$('#edit-budgets').onclick = () => {
  $('#budget-fields').innerHTML = CATEGORIES.map(category => `<label>${category}<input name="${category}" type="number" min="0" max="999999999" step="0.01" value="${Number(budgets[category]) || ''}" placeholder="Sem limite"></label>`).join('');
  $('#budget-dialog').showModal();
};
$('#close-budgets').onclick = () => $('#budget-dialog').close();
$('#repeat-recurring').onclick = async () => {
  if (!loadedPeriod) return;
  if (!confirm(`Trazer os lançamentos recorrentes do mês anterior para ${monthName($('#period').value)}?`)) return;
  status('Buscando e importando recorrentes…');
  try {
    const res = await request(`/movimentacoes/recorrencias?periodo=${$('#period').value}`, { method: 'POST' });
    const count = res?.criados || 0;
    await load();
    status(count > 0 ? `${count} lançamento(s) recorrente(s) importado(s) para este mês.` : 'Nenhum novo lançamento recorrente para importar.');
  } catch (error) {
    status(error.message, true);
  }
};
$('#budget-form').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const newBudgets = Object.fromEntries(CATEGORIES.map(category => [category, Number(data.get(category)) || 0]));
  try {
    const updated = await request('/limites', { method: 'PUT', body: JSON.stringify(newBudgets) });
    budgets = Object.fromEntries(CATEGORIES.map(category => [category, Number(updated?.[category]) || 0]));
    store(localStorage, `clareza-budgets:${apiUrl}`, JSON.stringify(budgets));
    $('#budget-dialog').close();
    renderBudgets();
    status('Limites salvos e sincronizados com seus dispositivos.');
  } catch (error) {
    budgets = newBudgets;
    const saved = store(localStorage, `clareza-budgets:${apiUrl}`, JSON.stringify(budgets));
    $('#budget-dialog').close();
    renderBudgets();
    status(saved ? 'Limites salvos localmente neste navegador.' : 'Limites aplicados nesta sessão. O navegador bloqueou o armazenamento.', !saved);
  }
};
function openGoal(item) {
  editingGoalId = item?.id || null;
  const form = $('#goal-form');
  form.reset();
  $('#goal-error').textContent = '';
  $('#goal-form-title').textContent = item ? 'Editar meta' : 'Nova meta';
  if (item) {
    form.elements.nome.value = item.nome ?? '';
    form.elements.valorAlvo.value = item.valorAlvo ?? '';
    form.elements.valorAtual.value = item.valorAtual ?? '0';
    form.elements.prazo.value = item.prazo ?? '';
  }
  $('#goal-dialog').showModal();
}
$('#add-goal').onclick = () => openGoal();
$('#close-goal').onclick = () => { if (!saving) $('#goal-dialog').close(); };
$('#goal-dialog').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
$('#goal-form').onsubmit = async event => {
  event.preventDefault();
  if (saving) return;
  const form = event.currentTarget, data = Object.fromEntries(new FormData(form));
  const payload = {
    nome: data.nome.trim(),
    valorAlvo: Number(data.valorAlvo),
    valorAtual: Number(data.valorAtual) || 0,
    prazo: data.prazo ? data.prazo : null
  };
  if (!payload.nome || !Number.isFinite(payload.valorAlvo) || payload.valorAlvo <= 0) {
    $('#goal-error').textContent = 'Informe um nome e valor alvo válidos.';
    return;
  }
  saving = true;
  const controls = [...form.elements];
  controls.forEach(control => control.disabled = true);
  $('#goal-error').textContent = 'Salvando…';
  try {
    await request(editingGoalId ? `/metas/${editingGoalId}` : '/metas', {
      method: editingGoalId ? 'PUT' : 'POST',
      body: JSON.stringify(payload)
    });
    $('#goal-dialog').close();
    try {
      const items = await request('/metas');
      goals = Array.isArray(items) ? items : [];
    } catch { /* keep current goals */ }
    renderGoals();
    status('Meta salva com sucesso.');
  } catch (error) {
    $('#goal-error').textContent = error.message;
  } finally {
    saving = false;
    controls.forEach(control => control.disabled = false);
  }
};
$('#goal-list').onclick = async event => {
  const edit = event.target.closest('[data-edit-goal]'), remove = event.target.closest('[data-delete-goal]');
  if (edit) {
    const item = goals.find(x => String(x.id) === edit.dataset.editGoal);
    if (item) openGoal(item);
  }
  if (remove && !remove.disabled && confirm('Excluir esta meta? Essa operação não pode ser desfeita.')) {
    remove.disabled = true;
    try {
      await request(`/metas/${remove.dataset.deleteGoal}`, { method: 'DELETE' });
      goals = goals.filter(x => String(x.id) !== remove.dataset.deleteGoal);
      renderGoals();
      status('Meta excluída.');
    } catch (error) {
      status(error.message, true);
    } finally {
      remove.disabled = false;
    }
  }
};
function updatePrivacy() {
  $('#privacy').textContent = privacyMode ? 'Mostrar valores' : 'Ocultar valores';
  $('#privacy').setAttribute('aria-pressed', String(privacyMode));
}
$('#privacy').onclick = () => { privacyMode = !privacyMode; store(localStorage, 'clareza-privacy-mode', String(privacyMode)); updatePrivacy(); render(); };
$('#export').onclick = async () => {
  if (exporting || !loadedPeriod || !movements.length) return;
  if (privacyMode && !confirm('O CSV contém valores reais mesmo com o modo privacidade. Exportar?')) return;
  const cell = value => {
    let text = String(value ?? '');
    if (/^[\s]*[=+@\-\t\r\n]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const rows = movements.map(x => [x.data, x.descricao, x.categoria, x.conta || '', x.tipo, Number(x.valor).toFixed(2).replace('.', ','), x.recorrente ? 'Sim' : 'Não']);
  const csv = [['Data', 'Descrição', 'Categoria', 'Conta', 'Tipo', 'Valor', 'Recorrente'], ...rows].map(row => row.map(cell).join(';')).join('\r\n');
  if (nativeAndroid) {
    exporting = true;
    $('#export').disabled = true;
    try {
      const result = await window.Capacitor.nativePromise('ClarezaFiles', 'exportCsv', {
        filename: `clareza-${loadedPeriod}.csv`, content: `\uFEFF${csv}`
      });
      if (apiKey) status(result.saved ? 'CSV salvo no local escolhido.' : 'Exportação cancelada.');
    } catch {
      if (apiKey) status('Não foi possível salvar o CSV. Tente novamente e escolha outro local.', true);
    } finally { exporting = false; render(); }
    return;
  }
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = `clareza-${loadedPeriod}.csv`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
$('#ai-cat-btn').onclick = async () => {
  const form = $('#movement-form');
  const desc = form.elements.descricao.value.trim();
  if (!desc) {
    $('#form-error').textContent = 'Digite uma descrição para a IA categorizar.';
    return;
  }
  const btn = $('#ai-cat-btn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Pensando…';
  try {
    const res = await request('/ia/categorizar', { method: 'POST', body: JSON.stringify({ descricao: desc }) });
    if (res && res.categoria) {
      if (![...form.elements.categoria.options].some(o => o.value === res.categoria)) {
        form.elements.categoria.add(new Option(res.categoria, res.categoria));
      }
      form.elements.categoria.value = res.categoria;
      $('#form-error').textContent = `Categoria sugerida (${res.origem === 'GEMINI' ? 'Gemini IA' : 'Regra'}): ${res.categoria}`;
    }
  } catch (error) {
    $('#form-error').textContent = `Não foi possível sugerir: ${error.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
};
$('#ai-insight-btn').onclick = async () => {
  if (!loadedPeriod) return;
  const btn = $('#ai-insight-btn');
  btn.disabled = true;
  const originalText = btn.textContent;
  btn.textContent = 'Gerando insights…';
  try {
    const res = await request(`/ia/insights?periodo=${$('#period').value}`);
    if (res) {
      if (res.titulo) $('#insight-title').textContent = res.titulo;
      if (res.resumo) $('#insight-text').textContent = res.resumo;
      const sugBox = $('#ai-suggestions');
      if (Array.isArray(res.sugestoes) && res.sugestoes.length) {
        sugBox.innerHTML = `<strong>Dicas da IA:</strong><ul>${res.sugestoes.map(s => `<li>${clean(s)}</li>`).join('')}</ul>`;
        sugBox.classList.remove('hidden');
      }
      status(`Leitura do mês gerada com ${res.origem === 'GEMINI' ? 'Google Gemini' : 'análise inteligente'}.`);
    }
  } catch (error) {
    status(error.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
};
const dateTime = value => new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
function renderOfItems() {
  $('#sync-all-btn').classList.toggle('hidden', !ofItems.length);
  $('#of-items').innerHTML = ofItems.map(item => {
    const info = item.ultimoErro ? `<small class="danger">${clean(item.ultimoErro)}</small>`
      : item.ultimaSincronizacao ? `<small>Sincronizado em ${dateTime(item.ultimaSincronizacao)}${item.consentimentoExpiraEm ? ` · autorização até ${new Date(item.consentimentoExpiraEm).toLocaleDateString('pt-BR')}` : ''}</small>`
      : '<small>Ainda não sincronizado</small>';
    return `<div class="account-item"><div><strong>${clean(item.rotulo)}</strong>${info}</div><button type="button" class="text-action" data-remove-item="${clean(item.itemId)}" aria-label="Desvincular ${clean(item.rotulo)}">Desvincular</button></div>`;
  }).join('');
}
function syncSummary(res) {
  const failures = (res?.itens || []).filter(item => !item.ok);
  let message = `${res?.sincronizados || 0} banco(s) sincronizado(s), ${res?.transacoesImportadas || 0} lançamento(s) novo(s).`;
  if (failures.length) message += ` Falha em ${failures.map(item => item.nome).join(', ')}: ${failures[0].erro}`;
  return message;
}
async function refreshOfItems() {
  try { const items = await request('/open-finance/itens'); ofItems = Array.isArray(items) ? items : []; } catch { /* keep current list */ }
  renderOfItems();
}
let autoSyncing = false;
/** Ao entrar, atualiza em segundo plano os bancos vinculados há mais de 6 horas (o Meu Pluggy atualiza a cada 24 h). */
async function autoSync() {
  const stale = ofItems.some(item => !item.ultimaSincronizacao || Date.now() - new Date(item.ultimaSincronizacao).getTime() > 6 * 3600 * 1000);
  if (autoSyncing || !stale) return;
  autoSyncing = true;
  status('Atualizando seus bancos em segundo plano…');
  try {
    const res = await request('/open-finance/sincronizar-todos?apenasDesatualizados=true', { method: 'POST' });
    if (!apiKey) return;
    try { await load(); } catch { return; }
    status(syncSummary(res), res.falhas > 0);
  } catch (error) {
    if (apiKey) status(`Não foi possível atualizar os bancos: ${error.message}`, true);
  } finally { autoSyncing = false; }
}
$('#open-finance-btn').onclick = () => {
  $('#of-error').textContent = '';
  $('#of-info').textContent = '';
  renderOfItems();
  $('#of-dialog').showModal();
};
$('#link-item-btn').onclick = async () => {
  if (saving) return;
  const itemId = $('#of-item-id').value.trim(), nome = $('#of-item-nome').value.trim();
  if (!itemId) { $('#of-error').textContent = 'Cole o Item ID copiado do painel da Pluggy.'; return; }
  saving = true;
  $('#link-item-btn').disabled = true;
  $('#of-error').textContent = '';
  $('#of-info').textContent = 'Vinculando e sincronizando… pode levar até um minuto.';
  try {
    const res = await request('/open-finance/itens', { method: 'POST', body: JSON.stringify({ itemId, nome }) });
    $('#of-item-id').value = '';
    $('#of-item-nome').value = '';
    $('#of-info').textContent = `${res.instituicao}: ${res.contasSincronizadas} conta(s) e cartão(ões), ${res.investimentosSincronizados} investimento(s) e ${res.transacoesImportadas} lançamento(s) importado(s).`;
    try { await load(); } catch { /* status shows the error */ }
  } catch (error) {
    $('#of-info').textContent = '';
    $('#of-error').textContent = error.message;
  } finally {
    saving = false;
    $('#link-item-btn').disabled = false;
    await refreshOfItems();
  }
};
$('#sync-all-btn').onclick = async () => {
  if (saving) return;
  saving = true;
  $('#sync-all-btn').disabled = true;
  $('#of-error').textContent = '';
  $('#of-info').textContent = 'Sincronizando todos os bancos…';
  try {
    const res = await request('/open-finance/sincronizar-todos', { method: 'POST' });
    $('#of-info').textContent = syncSummary(res);
    try { await load(); } catch { /* status shows the error */ }
  } catch (error) {
    $('#of-info').textContent = '';
    $('#of-error').textContent = error.message;
  } finally {
    saving = false;
    $('#sync-all-btn').disabled = false;
    await refreshOfItems();
  }
};
$('#of-items').onclick = async event => {
  const button = event.target.closest('[data-remove-item]');
  if (!button || saving) return;
  if (!confirm('Desvincular este banco? Contas, cartões e investimentos dele saem do Clareza; os lançamentos já importados são mantidos.')) return;
  saving = true;
  button.disabled = true;
  try {
    await request(`/open-finance/itens/${encodeURIComponent(button.dataset.removeItem)}`, { method: 'DELETE' });
    try { await load(); } catch { /* status shows the error */ }
  } catch (error) {
    $('#of-error').textContent = error.message;
  } finally {
    saving = false;
    await refreshOfItems();
  }
};
/** Remove contas, investimentos e lançamentos fictícios do modo Sandbox depois de mostrar o que sai. */
$('#clean-test-btn').onclick = async () => {
  if (saving) return;
  saving = true;
  $('#clean-test-btn').disabled = true;
  $('#of-error').textContent = '';
  try {
    const preview = await request('/open-finance/limpar-dados-teste', { method: 'POST' });
    if (!preview.contas && !preview.investimentos && !preview.lancamentos) {
      $('#of-info').textContent = 'Nenhum dado de teste encontrado.';
      return;
    }
    const exemplos = preview.amostraLancamentos.slice(0, 5).map(item => `• ${item.descricao} (${money(item.valor)})`).join('\n');
    const resumo = `Remover dados de teste?\n\n${preview.contas} conta(s)/cartão(ões)${preview.nomesContas.length ? `: ${preview.nomesContas.join(', ')}` : ''}\n${preview.investimentos} investimento(s)\n${preview.lancamentos} lançamento(s) fictício(s)${exemplos ? `\n${exemplos}` : ''}\n\nOs bancos vinculados e seus lançamentos reais não são afetados.`;
    if (!confirm(resumo)) return;
    const res = await request('/open-finance/limpar-dados-teste?confirmar=true', { method: 'POST' });
    $('#of-info').textContent = `Removidos: ${res.contas} conta(s), ${res.investimentos} investimento(s) e ${res.lancamentos} lançamento(s) de teste.`;
    try { await load(); } catch { /* status shows the error */ }
  } catch (error) {
    $('#of-error').textContent = error.message;
  } finally {
    saving = false;
    $('#clean-test-btn').disabled = false;
  }
};
$('#close-of').onclick = () => {
  if (!saving) $('#of-dialog').close();
};
$('#of-dialog').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
$('#connect-real-btn').onclick = async () => {
  if (saving) return;
  const btn = $('#connect-real-btn');
  saving = true;
  btn.disabled = true;
  $('#of-error').textContent = 'Iniciando conexão segura com a Pluggy…';
  try {
    const res = await request('/open-finance/connect-token', { method: 'POST' });
    if (res && res.connectToken && window.PluggyConnect) {
      $('#of-dialog').close();
      const pluggy = new window.PluggyConnect({
        connectToken: res.connectToken,
        onSuccess: async (itemData) => {
          status('Banco conectado! Sincronizando contas, faturas e investimentos…');
          try {
            const syncRes = await request('/open-finance/sincronizar', {
              method: 'POST',
              body: JSON.stringify({ itemId: itemData?.item?.id })
            });
            await load();
            status(`Conexão concluída: ${syncRes?.contasSincronizadas || 0} conta(s), ${syncRes?.investimentosSincronizados || 0} investimento(s) e ${syncRes?.transacoesImportadas || 0} lançamento(s) atualizados.`);
          } catch (e) {
            status(`Banco conectado, mas houve falha ao sincronizar: ${e.message}`, true);
          }
        },
        onError: (error) => {
          status(`Erro no Pluggy Connect: ${error?.message || 'Falha na conexão bancária'}`, true);
        }
      });
      pluggy.init();
    } else {
      $('#of-error').textContent = res?.mensagem || 'Chaves da Pluggy não configuradas no Render. Use "Simular Contas em Modo Sandbox" para testar.';
    }
  } catch (error) {
    $('#of-error').textContent = error.message;
  } finally {
    saving = false;
    btn.disabled = false;
  }
};
$('#sync-of-btn').onclick = async () => {
  if (saving) return;
  const btn = $('#sync-of-btn');
  saving = true;
  btn.disabled = true;
  $('#of-error').textContent = 'Sincronizando modo Sandbox…';
  try {
    const res = await request('/open-finance/sincronizar', { method: 'POST', body: JSON.stringify({ itemId: 'mock-sandbox-item' }) });
    $('#of-dialog').close();
    await load();
    const msg = `Open Finance sincronizado (modo simulação): ${res?.contasSincronizadas || 0} conta(s), ${res?.investimentosSincronizados || 0} investimento(s) e ${res?.transacoesImportadas || 0} lançamento(s) importado(s).`;
    status(msg);
  } catch (error) {
    $('#of-error').textContent = error.message;
  } finally {
    saving = false;
    btn.disabled = false;
  }
};
const IMPORT_STATUS = {
  NOVO: ['Novo', 'of-tag'],
  JA_IMPORTADO: ['Já importado', 'of-tag muted-tag'],
  POSSIVEL_DUPLICADO: ['Possível duplicado', 'of-tag warn'],
  PAGAMENTO_FATURA: ['Pagamento de fatura', 'of-tag muted-tag']
};
let importPreview = null;
function resetImport() {
  importPreview = null;
  $('#import-preview').innerHTML = '';
  for (const id of ['#import-preview', '#import-dups-row', '#import-card-row', '#import-confirm']) $(id).classList.add('hidden');
  $('#import-dups').checked = false;
  $('#import-card-payments').checked = false;
}
function openImport() {
  $('#import-form').reset();
  resetImport();
  $('#import-error').textContent = '';
  $('#import-dialog').showModal();
}
function importableCount(res) {
  return res.novos + ($('#import-dups').checked ? res.possiveisDuplicados : 0) + ($('#import-card-payments').checked ? res.pagamentosFatura : 0);
}
function updateImportConfirm() {
  if (!importPreview) return;
  const count = importableCount(importPreview);
  $('#import-confirm').textContent = count ? `Importar ${count} lançamento(s)` : 'Nada novo para importar';
  $('#import-confirm').disabled = !count;
}
function renderImportPreview(res) {
  const parts = [`${res.novos} novo(s)`];
  if (res.jaImportados) parts.push(`${res.jaImportados} já importado(s)`);
  if (res.possiveisDuplicados) parts.push(`${res.possiveisDuplicados} possível(is) duplicado(s) de lançamentos já cadastrados`);
  if (res.pagamentosFatura) parts.push(`${res.pagamentosFatura} pagamento(s) de fatura, fora por padrão para não contar o gasto duas vezes`);
  const summary = `<p class="import-summary"><strong>${clean(res.formato)} · ${res.cartao ? 'fatura de cartão' : 'extrato de conta'}</strong> · ${clean(res.conta)}<br>${res.total} lançamento(s): ${parts.join(', ')}.${res.itensOmitidos ? ` Mostrando os ${res.itens.length} mais recentes.` : ''}</p>`;
  const items = res.itens.map(x => {
    const [label, tagClass] = IMPORT_STATUS[x.status] || [x.status, 'of-tag'];
    return `<div class="import-item"><span>${clean(x.descricao)}</span><strong class="${x.tipo === 'ENTRADA' ? 'income-text' : ''}">${privacyMode ? money(0) : `${x.tipo === 'ENTRADA' ? '+' : '−'} ${money(x.valor)}`}</strong><small>${new Date(`${x.data}T12:00:00`).toLocaleDateString('pt-BR')} · ${clean(x.categoria)}</small><span class="${tagClass}">${label}</span></div>`;
  }).join('');
  $('#import-preview').innerHTML = summary + items;
  $('#import-preview').classList.remove('hidden');
  $('#import-dups-row').classList.toggle('hidden', !res.possiveisDuplicados);
  $('#import-card-row').classList.toggle('hidden', !res.pagamentosFatura);
  $('#import-confirm').classList.remove('hidden');
  updateImportConfirm();
}
async function runImport(confirm) {
  const form = $('#import-form'), body = new FormData();
  body.append('arquivo', form.elements.arquivo.files[0]);
  body.append('conta', form.elements.contaImportacao.value.trim());
  body.append('cartao', String(form.elements.cartao.checked));
  body.append('confirmar', String(confirm));
  body.append('incluirPossiveisDuplicados', String($('#import-dups').checked));
  body.append('incluirPagamentosFatura', String($('#import-card-payments').checked));
  saving = true;
  const controls = [...form.elements];
  controls.forEach(control => control.disabled = true);
  $('#import-error').textContent = confirm ? 'Importando…' : 'Lendo o arquivo…';
  try {
    const res = await request('/importacoes/extrato', { method: 'POST', body });
    if (!confirm) {
      importPreview = res;
      renderImportPreview(res);
      $('#import-error').textContent = '';
      return;
    }
    $('#import-dialog').close();
    if (res.importados && res.dataMaisRecente) $('#period').value = res.dataMaisRecente.slice(0, 7);
    try {
      await load();
      status(res.importados ? `${res.importados} lançamento(s) importado(s) para ${res.conta}. Mostrando ${monthName($('#period').value)}.` : 'Nenhum lançamento novo para importar.');
    } catch {
      status('Lançamentos importados, mas a lista não pôde ser atualizada. Use Atualizar.', true);
    }
  } catch (error) {
    $('#import-error').textContent = error.message;
  } finally {
    saving = false;
    controls.forEach(control => control.disabled = false);
    updateImportConfirm();
  }
}
$('#import-btn').onclick = openImport;
$('#of-import-btn').onclick = () => { if (saving) return; $('#of-dialog').close(); openImport(); };
$('#close-import').onclick = () => { if (!saving) $('#import-dialog').close(); };
$('#import-dialog').addEventListener('cancel', event => { if (saving) event.preventDefault(); });
$('#import-form').onchange = event => {
  if (['import-dups', 'import-card-payments'].includes(event.target.id)) updateImportConfirm();
  else resetImport();
};
$('#import-form').onsubmit = event => {
  event.preventDefault();
  if (saving) return;
  const file = event.currentTarget.elements.arquivo.files[0];
  if (!file) { $('#import-error').textContent = 'Escolha o arquivo exportado pelo banco.'; return; }
  if (file.size > 2 * 1024 * 1024) { $('#import-error').textContent = 'Arquivo maior que 2 MB. Exporte um período menor.'; return; }
  runImport(false);
};
$('#import-confirm').onclick = () => { if (!saving && importPreview) runImport(true); };
function mcpEndpoint() {
  return `${apiUrl.replace(/\/$/, '')}/mcp`;
}
function buildMuseConnectPrompt(mcpUrl) {
  return `Crie um conector customizado chamado Clareza usando servidor MCP remoto em ${mcpUrl}, transporte Streamable HTTP e autenticação por cabeçalho Authorization: Bearer <token>. Abra o seu cofre seguro de credenciais (Secure Credentials Store) para eu digitar a chave MUSE_API_KEY sem expô-la no chat, depois liste as ferramentas disponíveis e salve como conector permanente.`;
}
function buildMuseAlertPrompt() {
  return 'Agende uma tarefa diária às 09:00 e às 20:00 no WhatsApp: use o conector Clareza para chamar sincronizar_bancos e depois novidades_lancamentos. Só me envie mensagem se houver lançamentos novos, categoria em >= 80% do limite ou erro de sincronização. Depois de me resumir as novidades, chame confirmar_leitura_novidades passando o campo agora recebido.';
}
async function copyText(text, label, fallbackEl) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      $('#muse-feedback').textContent = `${label} copiado para a área de transferência.`;
      return;
    }
  } catch { /* fallback select below */ }
  if (fallbackEl) {
    fallbackEl.focus();
    fallbackEl.select();
  }
  $('#muse-feedback').textContent = `${label} selecionado. Copie manualmente no dispositivo.`;
}
async function openMuse() {
  const mcpUrl = mcpEndpoint();
  $('#muse-url').value = mcpUrl;
  $('#muse-connect-prompt').value = buildMuseConnectPrompt(mcpUrl);
  $('#muse-alert-prompt').value = buildMuseAlertPrompt();
  $('#muse-feedback').textContent = '';
  $('#muse-status').textContent = 'Verificando conector MCP…';
  $('#muse-dialog').showModal();
  try {
    const res = await request('/muse/status');
    if (res?.configurado) {
      const leitura = res.ultimaLeituraNovidades
        ? new Date(res.ultimaLeituraNovidades).toLocaleString('pt-BR')
        : 'ainda não realizada';
      const pendentes = Number(res.novidadesPendentes || 0);
      $('#muse-status').textContent = `Conector MCP ativo · Última leitura: ${leitura} · ${pendentes} lançamento(s) novo(s) pendente(s).`;
    } else {
      $('#muse-status').textContent = 'MUSE_API_KEY ainda não configurada no servidor (Render → Environment). Configure uma chave exclusiva para o Muse, separada da chave principal.';
    }
  } catch (error) {
    $('#muse-status').textContent = `Não foi possível consultar o status do Muse: ${error.message}`;
  }
}
$('#muse-btn').onclick = openMuse;
$('#close-muse').onclick = () => $('#muse-dialog').close();
$('#copy-muse-url').onclick = () => copyText($('#muse-url').value, 'Endpoint MCP', $('#muse-url'));
$('#copy-muse-connect').onclick = () => copyText($('#muse-connect-prompt').value, 'Prompt de conexão', $('#muse-connect-prompt'));
$('#copy-muse-alert').onclick = () => copyText($('#muse-alert-prompt').value, 'Prompt de avisos', $('#muse-alert-prompt'));
function setTab(tab, scrollTop = true) {
  activeTab = tab;
  $('#dashboard').dataset.tab = tab;
  document.querySelectorAll('#mobile-nav .nav-item').forEach(btn => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  renderList();
  if (scrollTop) window.scrollTo({ top: 0, behavior: 'auto' });
}
$('#mobile-nav').onclick = event => {
  const btn = event.target.closest('[data-tab]');
  if (btn) setTab(btn.dataset.tab);
};
$('#mobile-add-btn').onclick = () => openMovement();
$('#show-all-tx').onclick = () => setTab('extrato');
window.matchMedia('(max-width: 720px)').addEventListener?.('change', renderList);
window.clarezaBack = () => {
  if (saving || exporting) return true;
  const dialog = document.querySelector('dialog[open]');
  if (dialog) { dialog.close(); return true; }
  if (window.matchMedia('(max-width: 720px)').matches && activeTab !== 'inicio') {
    setTab('inicio');
    return true;
  }
  return false;
};
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); if (nativeAndroid) return; deferredInstallPrompt = event; $('#install').classList.remove('hidden'); });
$('#install').onclick = async () => { if (!deferredInstallPrompt) return; await deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; $('#install').classList.add('hidden'); };
window.addEventListener('offline', () => status('Você está offline. É necessário conectar à internet para consultar e salvar lançamentos.', true));
window.addEventListener('online', () => { if (apiKey) reload(); });
$('#theme-toggle').onclick = () => applyTheme(theme === 'dark' ? 'light' : 'dark');
$('#period').value = localDate().slice(0, 7);
$('#api-url').value = apiUrl;
applyTheme(theme);
updatePrivacy();
if (apiKey) { $('#api-key').value = apiKey; connect(); }
if (!nativeAndroid && 'serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => { /* app remains usable without installation */ }));
