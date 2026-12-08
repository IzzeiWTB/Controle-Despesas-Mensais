package br.com.controle.despesas.muse;

import br.com.controle.despesas.LimiteCategoria;
import br.com.controle.despesas.LimiteCategoriaRepository;
import br.com.controle.despesas.MetaFinanceira;
import br.com.controle.despesas.MetaFinanceiraRepository;
import br.com.controle.despesas.Movimentacao;
import br.com.controle.despesas.MovimentacaoRepository;
import br.com.controle.despesas.importacao.CategorizadorLancamentos;
import br.com.controle.despesas.importacao.ExtratoParser;
import br.com.controle.despesas.openfinance.ItemPluggy;
import br.com.controle.despesas.openfinance.ItemPluggyRepository;
import br.com.controle.despesas.openfinance.PluggyService;
import br.com.controle.despesas.resumo.ResumoService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.*;

/**
 * Regras de negocio expostas ao Meta Muse (WhatsApp) via MCP:
 * visao consolidada, simulacao de compra antes de gastar, novidades por cursor persistente,
 * sincronizacao do Meu Pluggy e registro com confirmacao (sem exclusao ou edicao).
 */
@Service
public class MuseFinanceService {
    static final String CHAVE_CURSOR_NOVIDADES = "muse_novidades_cursor";
    private static final BigDecimal LIMITE_ALERTA_PERCENTUAL = new BigDecimal("0.80");
    private static final BigDecimal MAXIMO_VALOR = new BigDecimal("999999999999.99");
    private static final int TAMANHO_DESCRICAO = 100;
    private static final int TAMANHO_CATEGORIA = 60;
    private static final int TAMANHO_CONTA = 60;
    private static final int MAXIMO_CHAVE_IDEMPOTENCIA = 80;
    private static final List<String> CATEGORIAS_PADRAO = List.of(
            "Alimentação", "Transporte", "Moradia", "Saúde", "Lazer", "Assinaturas", "Salário", "Outros"
    );
    private static final List<String> FERRAMENTAS = List.of(
            "resumo_financeiro", "simular_compra", "listar_movimentacoes",
            "novidades_lancamentos", "confirmar_leitura_novidades",
            "sincronizar_bancos", "registrar_lancamento"
    );

    @Value("${muse.api.key:${MUSE_API_KEY:}}")
    private String museApiKey = "";

    private final ResumoService resumoService;
    private final MovimentacaoRepository movimentacoes;
    private final LimiteCategoriaRepository limites;
    private final MetaFinanceiraRepository metas;
    private final ItemPluggyRepository itensPluggy;
    private final PluggyService pluggyService;
    private final CategorizadorLancamentos categorizador;
    private final EstadoIntegracaoRepository estados;
    private final Clock clock;

    public MuseFinanceService(ResumoService resumoService,
                              MovimentacaoRepository movimentacoes,
                              LimiteCategoriaRepository limites,
                              MetaFinanceiraRepository metas,
                              ItemPluggyRepository itensPluggy,
                              PluggyService pluggyService,
                              CategorizadorLancamentos categorizador,
                              EstadoIntegracaoRepository estados,
                              Clock clock) {
        this.resumoService = resumoService;
        this.movimentacoes = movimentacoes;
        this.limites = limites;
        this.metas = metas;
        this.itensPluggy = itensPluggy;
        this.pluggyService = pluggyService;
        this.categorizador = categorizador;
        this.estados = estados;
        this.clock = clock;
    }

    public Map<String, Object> status() {
        boolean configurado = museApiKey != null && !museApiKey.isBlank();
        LocalDateTime ultimaLeitura = estados.findById(CHAVE_CURSOR_NOVIDADES)
                .map(EstadoIntegracao::getUltimoCursor)
                .orElse(null);
        LocalDateTime referencia = ultimaLeitura != null ? ultimaLeitura : LocalDateTime.now(clock).minusHours(24);
        long pendentes = movimentacoes.countByCriadoEmAfter(referencia);

        Map<String, Object> r = new LinkedHashMap<>();
        r.put("configurado", configurado);
        r.put("endpoint", "/api/mcp");
        r.put("ultimaLeituraNovidades", ultimaLeitura);
        r.put("novidadesPendentes", pendentes);
        r.put("ferramentas", FERRAMENTAS);
        return r;
    }

    public Map<String, Object> resumoFinanceiro(String periodoTexto) {
        YearMonth periodo = parsePeriodo(periodoTexto);
        Map<String, Object> resumo = new LinkedHashMap<>(resumoService.resumo(periodo));
        List<Movimentacao> doPeriodo = movimentacoes.findByDataBetweenOrderByDataDesc(
                periodo.atDay(1), periodo.atEndOfMonth());

        BigDecimal entradas = BigDecimal.ZERO;
        BigDecimal despesas = BigDecimal.ZERO;
        Map<String, BigDecimal> gastosPorNorm = new HashMap<>();
        Map<String, String> nomeOriginal = new HashMap<>();

        for (Movimentacao m : doPeriodo) {
            if ("ENTRADA".equals(m.getTipo())) {
                entradas = entradas.add(m.getValor());
            } else {
                despesas = despesas.add(m.getValor());
                String norm = ExtratoParser.normalizar(m.getCategoria());
                gastosPorNorm.merge(norm, m.getValor(), BigDecimal::add);
                nomeOriginal.putIfAbsent(norm, m.getCategoria());
            }
        }
        BigDecimal saldoMes = entradas.subtract(despesas);
        BigDecimal taxaPoupanca = entradas.signum() > 0
                ? saldoMes.multiply(BigDecimal.valueOf(100)).divide(entradas, 1, RoundingMode.HALF_UP)
                : null;

        Map<String, Object> totaisMes = new LinkedHashMap<>();
        totaisMes.put("entradas", entradas);
        totaisMes.put("despesas", despesas);
        totaisMes.put("saldoMes", saldoMes);
        totaisMes.put("taxaPoupancaPct", taxaPoupanca);
        totaisMes.put("quantidadeLancamentos", doPeriodo.size());

        List<LimiteCategoria> todosLimites = limites.findAll();
        Map<String, LimiteCategoria> limitesPorNorm = new LinkedHashMap<>();
        for (LimiteCategoria lc : todosLimites) {
            limitesPorNorm.put(ExtratoParser.normalizar(lc.getCategoria()), lc);
        }

        Set<String> chavesCat = new LinkedHashSet<>(limitesPorNorm.keySet());
        chavesCat.addAll(gastosPorNorm.keySet());
        List<Map<String, Object>> listaLimites = new ArrayList<>();
        for (String norm : chavesCat) {
            LimiteCategoria lc = limitesPorNorm.get(norm);
            BigDecimal limite = lc != null && lc.getLimite() != null && lc.getLimite().signum() > 0
                    ? lc.getLimite() : null;
            BigDecimal gasto = gastosPorNorm.getOrDefault(norm, BigDecimal.ZERO);
            if (limite == null && gasto.signum() == 0) continue;
            String nomeCat = lc != null ? lc.getCategoria() : nomeOriginal.getOrDefault(norm, "Outros");
            listaLimites.add(blocoOrcamento(nomeCat, limite, gasto));
        }
        listaLimites.sort(Comparator.comparing(item -> String.valueOf(item.get("categoria"))));

        List<Map<String, Object>> listaMetas = new ArrayList<>();
        for (MetaFinanceira meta : metas.findAllByOrderByNomeAsc()) {
            listaMetas.add(resumoMeta(meta));
        }

        resumo.put("totaisMes", totaisMes);
        resumo.put("limites", listaLimites);
        resumo.put("metas", listaMetas);
        resumo.put("dataAtual", LocalDate.now(clock));
        return resumo;
    }

    public Map<String, Object> simularCompra(BigDecimal valorTotal, String descricao, String categoriaInformada,
                                             Integer parcelasInformadas, String formaPagamentoInformada,
                                             String periodoTexto) {
        BigDecimal valorValido = validarValorMonetario(valorTotal);
        String descLimpa = validarTextoObrigatorio(descricao, "descricao obrigatoria", TAMANHO_DESCRICAO);
        int parcelas = parcelasInformadas == null ? 1 : parcelasInformadas;
        if (parcelas < 1 || parcelas > 48) {
            throw new IllegalArgumentException("parcelas deve ficar entre 1 e 48.");
        }
        String formaPagamento = normalizarFormaPagamento(formaPagamentoInformada, parcelas);
        YearMonth periodo = parsePeriodo(periodoTexto);

        boolean categoriaInformadaPeloUsuario = categoriaInformada != null && !categoriaInformada.isBlank();
        String categoria = categoriaInformadaPeloUsuario
                ? canonicalizarCategoria(limitar(limpar(categoriaInformada), TAMANHO_CATEGORIA))
                : categorizador.categorizar(List.of(descLimpa), List.of("SAIDA"), i -> true).get(0);
        boolean categoriaAutomatica = !categoriaInformadaPeloUsuario;

        BigDecimal valorParcela = parcelas == 1
                ? valorValido
                : valorValido.divide(BigDecimal.valueOf(parcelas), 2, RoundingMode.HALF_UP);
        BigDecimal impactoNoMesAtual = valorParcela;

        List<Movimentacao> doPeriodo = movimentacoes.findByDataBetweenOrderByDataDesc(
                periodo.atDay(1), periodo.atEndOfMonth());
        String catNorm = ExtratoParser.normalizar(categoria);
        BigDecimal gastoAtual = doPeriodo.stream()
                .filter(m -> "SAIDA".equals(m.getTipo()) && ExtratoParser.normalizar(m.getCategoria()).equals(catNorm))
                .map(Movimentacao::getValor)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        LimiteCategoria limiteMatch = buscarLimitePorCategoria(catNorm);
        BigDecimal limiteMensal = limiteMatch != null && limiteMatch.getLimite() != null && limiteMatch.getLimite().signum() > 0
                ? limiteMatch.getLimite() : null;
        if (limiteMatch != null) categoria = limiteMatch.getCategoria();

        BigDecimal gastoAposCompra = gastoAtual.add(impactoNoMesAtual);
        BigDecimal restanteAntes = limiteMensal != null ? limiteMensal.subtract(gastoAtual) : null;
        BigDecimal restanteDepois = limiteMensal != null ? limiteMensal.subtract(gastoAposCompra) : null;
        boolean estouraLimite = limiteMensal != null && gastoAposCompra.compareTo(limiteMensal) > 0;
        BigDecimal excedente = limiteMensal != null
                ? (estouraLimite ? gastoAposCompra.subtract(limiteMensal) : BigDecimal.ZERO)
                : null;

        Map<String, Object> resumo = resumoService.resumo(periodo);
        @SuppressWarnings("unchecked")
        Map<String, Object> patrimonio = (Map<String, Object>) resumo.get("patrimonio");
        boolean temContas = Boolean.TRUE.equals(patrimonio.get("temContas"));
        int quantidadeCartoes = ((Number) patrimonio.get("quantidadeCartoes")).intValue();
        BigDecimal saldoContas = (BigDecimal) patrimonio.get("saldoContas");
        BigDecimal faturasAbertas = (BigDecimal) patrimonio.get("faturasAbertas");
        BigDecimal limiteDisponivel = (BigDecimal) patrimonio.get("limiteDisponivel");

        BigDecimal saldoPrevistoAntes = (BigDecimal) resumo.get("saldoPrevistoFimMes");
        BigDecimal saldoPrevistoDepois = saldoPrevistoAntes != null ? saldoPrevistoAntes.subtract(impactoNoMesAtual) : null;
        Boolean ficaNegativo = saldoPrevistoDepois != null ? saldoPrevistoDepois.signum() < 0 : null;

        BigDecimal limiteCartaoApos = ("CARTAO".equals(formaPagamento) && quantidadeCartoes > 0)
                ? limiteDisponivel.subtract(valorValido) : null;
        Boolean cabeNoLimiteCartao = limiteCartaoApos != null ? limiteCartaoApos.signum() >= 0 : null;

        List<Map<String, Object>> metasAtivas = metas.findAllByOrderByNomeAsc().stream()
                .filter(meta -> meta.getValorAtual() != null && meta.getValorAlvo() != null
                        && meta.getValorAtual().compareTo(meta.getValorAlvo()) < 0)
                .map(MuseFinanceService::resumoMeta)
                .toList();

        List<String> alertas = new ArrayList<>();
        if (Boolean.FALSE.equals(cabeNoLimiteCartao)) {
            alertas.add("O valor total (R$ " + fmt(valorValido) + ") ultrapassa o limite disponível nos cartões (R$ "
                    + fmt(limiteDisponivel) + ").");
        }
        if (Boolean.TRUE.equals(ficaNegativo)) {
            alertas.add("Com esta compra, o saldo previsto no fim do mês fica negativo (R$ " + fmt(saldoPrevistoDepois) + ").");
        }
        if (estouraLimite) {
            alertas.add("Ultrapassa o limite mensal da categoria " + categoria + " em R$ " + fmt(excedente) + ".");
        }
        if (parcelas > 1) {
            alertas.add("Compra parcelada em " + parcelas + "x de R$ " + fmt(valorParcela)
                    + " compromete o orçamento dos próximos " + parcelas + " meses.");
        }
        if (!temContas) {
            alertas.add("Nenhuma conta ou cartão conectado no Open Finance; simulação baseada apenas nos lançamentos e limites do mês.");
        }
        if (!metasAtivas.isEmpty() && (Boolean.TRUE.equals(ficaNegativo) || estouraLimite)) {
            alertas.add("Existem " + metasAtivas.size() + " meta(s) financeira(s) ativa(s) que podem perder ritmo neste mês.");
        }

        String parecer;
        if (Boolean.FALSE.equals(cabeNoLimiteCartao) || Boolean.TRUE.equals(ficaNegativo)) {
            parecer = "APERTADO";
        } else if (estouraLimite
                || (saldoPrevistoAntes != null && saldoPrevistoAntes.signum() > 0
                && impactoNoMesAtual.multiply(BigDecimal.valueOf(2)).compareTo(saldoPrevistoAntes) > 0)
                || (!temContas && limiteMensal == null)) {
            parecer = "ATENCAO";
        } else {
            parecer = "CONFORTAVEL";
        }

        Map<String, Object> orcamento = new LinkedHashMap<>();
        orcamento.put("categoria", categoria);
        orcamento.put("limiteMensal", limiteMensal);
        orcamento.put("gastoAtual", gastoAtual);
        orcamento.put("gastoAposCompra", gastoAposCompra);
        orcamento.put("saldoRestanteAntes", restanteAntes);
        orcamento.put("saldoRestanteDepois", restanteDepois);
        orcamento.put("estouraLimite", estouraLimite);
        orcamento.put("excedente", excedente);

        Map<String, Object> contasECartoes = new LinkedHashMap<>();
        contasECartoes.put("temContas", temContas);
        contasECartoes.put("saldoContas", saldoContas);
        contasECartoes.put("faturasAbertas", faturasAbertas);
        contasECartoes.put("limiteDisponivelAntes", quantidadeCartoes > 0 ? limiteDisponivel : null);
        contasECartoes.put("limiteDisponivelAposCompra", limiteCartaoApos);
        contasECartoes.put("cabeNoLimiteCartao", cabeNoLimiteCartao);
        contasECartoes.put("saldoPrevistoFimMesAntes", saldoPrevistoAntes);
        contasECartoes.put("saldoPrevistoFimMesDepois", saldoPrevistoDepois);
        contasECartoes.put("ficaNegativoNoFimDoMes", ficaNegativo);

        Map<String, Object> resposta = new LinkedHashMap<>();
        resposta.put("periodo", periodo.toString());
        resposta.put("descricao", descLimpa);
        resposta.put("valorTotal", valorValido);
        resposta.put("parcelas", parcelas);
        resposta.put("valorParcela", valorParcela);
        resposta.put("formaPagamento", formaPagamento);
        resposta.put("categoria", categoria);
        resposta.put("categoriaAutomatica", categoriaAutomatica);
        resposta.put("impactoNoMesAtual", impactoNoMesAtual);
        resposta.put("orcamentoCategoria", orcamento);
        resposta.put("contasECartoes", contasECartoes);
        resposta.put("metasAtivas", metasAtivas);
        resposta.put("parecerObjetivo", parecer);
        resposta.put("alertas", alertas);
        return resposta;
    }

    public Map<String, Object> listarMovimentacoes(String inicioStr, String fimStr, String periodoStr,
                                                   String tipoStr, String categoriaStr, String buscaStr,
                                                   Integer limiteInformado) {
        LocalDate inicio;
        LocalDate fim;
        if ((inicioStr == null || inicioStr.isBlank()) && (fimStr == null || fimStr.isBlank())) {
            YearMonth ym = parsePeriodo(periodoStr);
            inicio = ym.atDay(1);
            fim = ym.atEndOfMonth();
        } else {
            YearMonth padrao = parsePeriodo(periodoStr);
            inicio = parseData(inicioStr, padrao.atDay(1));
            fim = parseData(fimStr, padrao.atEndOfMonth());
        }
        if (fim.isBefore(inicio)) {
            throw new IllegalArgumentException("Data final anterior a data inicial.");
        }

        String tipoFiltro = normalizarFiltroTipo(tipoStr);
        String catFiltro = (categoriaStr != null && !categoriaStr.isBlank()) ? ExtratoParser.normalizar(categoriaStr) : null;
        String buscaNorm = (buscaStr != null && !buscaStr.isBlank()) ? ExtratoParser.normalizar(buscaStr) : null;
        int limite = limiteInformado == null ? 50 : Math.max(1, Math.min(100, limiteInformado));

        List<Movimentacao> filtradas = new ArrayList<>();
        BigDecimal somaEntradas = BigDecimal.ZERO;
        BigDecimal somaDespesas = BigDecimal.ZERO;

        for (Movimentacao m : movimentacoes.findByDataBetweenOrderByDataDesc(inicio, fim)) {
            if (tipoFiltro != null && !tipoFiltro.equals(m.getTipo())) continue;
            if (catFiltro != null && !ExtratoParser.normalizar(m.getCategoria()).equals(catFiltro)) continue;
            if (buscaNorm != null) {
                String texto = ExtratoParser.normalizar((m.getDescricao() == null ? "" : m.getDescricao()) + " "
                        + (m.getCategoria() == null ? "" : m.getCategoria()) + " "
                        + (m.getConta() == null ? "" : m.getConta()));
                if (!texto.contains(buscaNorm)) continue;
            }
            filtradas.add(m);
            if ("ENTRADA".equals(m.getTipo())) somaEntradas = somaEntradas.add(m.getValor());
            else somaDespesas = somaDespesas.add(m.getValor());
        }

        int totalEncontrado = filtradas.size();
        List<Map<String, Object>> itens = filtradas.stream()
                .limit(limite)
                .map(MuseFinanceService::resumoMovimentacao)
                .toList();

        Map<String, Object> r = new LinkedHashMap<>();
        r.put("periodoInicio", inicio);
        r.put("periodoFim", fim);
        r.put("totalEncontrado", totalEncontrado);
        r.put("exibidos", itens.size());
        r.put("somaEntradas", somaEntradas);
        r.put("somaDespesas", somaDespesas);
        r.put("itens", itens);
        return r;
    }

    /** Consulta somente leitura para tarefa agendada do Muse no WhatsApp; nao altera o cursor. */
    public Map<String, Object> novidadesLancamentos(String desdeStr, Integer ultimasHoras, Integer limiteInformado) {
        LocalDateTime agora = LocalDateTime.now(clock);
        LocalDateTime desde;
        if (desdeStr != null && !desdeStr.isBlank()) {
            desde = parseDataHora(desdeStr);
        } else if (ultimasHoras != null) {
            if (ultimasHoras < 1 || ultimasHoras > 720) {
                throw new IllegalArgumentException("ultimasHoras deve ficar entre 1 e 720.");
            }
            desde = agora.minusHours(ultimasHoras);
        } else {
            desde = estados.findById(CHAVE_CURSOR_NOVIDADES)
                    .map(EstadoIntegracao::getUltimoCursor)
                    .orElseGet(() -> agora.minusHours(24));
        }

        int limite = limiteInformado == null ? 30 : Math.max(1, Math.min(100, limiteInformado));
        List<Movimentacao> novos = movimentacoes.findByCriadoEmAfterOrderByCriadoEmDesc(desde);

        BigDecimal somaEntradas = BigDecimal.ZERO;
        BigDecimal somaDespesas = BigDecimal.ZERO;
        for (Movimentacao m : novos) {
            if ("ENTRADA".equals(m.getTipo())) somaEntradas = somaEntradas.add(m.getValor());
            else somaDespesas = somaDespesas.add(m.getValor());
        }
        List<Map<String, Object>> lancamentos = novos.stream()
                .limit(limite)
                .map(MuseFinanceService::resumoMovimentacao)
                .toList();

        YearMonth mesAtual = YearMonth.from(agora);
        List<Map<String, Object>> alertasCategoria = categoriasEmAlerta(mesAtual);
        List<ItemPluggy> bancos = itensPluggy.findAllByOrderByCriadoEmAsc();
        LocalDateTime ultimaSync = bancos.stream()
                .map(ItemPluggy::getUltimaSincronizacao)
                .filter(Objects::nonNull)
                .max(Comparator.naturalOrder())
                .orElse(null);

        Map<String, Object> r = new LinkedHashMap<>();
        r.put("desdeUsado", desde);
        r.put("agora", agora);
        r.put("temNovidades", !novos.isEmpty());
        r.put("totalNovos", novos.size());
        r.put("exibidos", lancamentos.size());
        r.put("somaEntradasNovas", somaEntradas);
        r.put("somaDespesasNovas", somaDespesas);
        r.put("lancamentos", lancamentos);
        r.put("categoriasEmAlerta", alertasCategoria);
        r.put("bancosVinculados", bancos.size());
        r.put("ultimaSincronizacaoBancos", ultimaSync);
        return r;
    }

    public Map<String, Object> confirmarLeituraNovidades(String ateStr) {
        LocalDateTime agora = LocalDateTime.now(clock);
        LocalDateTime cursor = (ateStr != null && !ateStr.isBlank()) ? parseDataHora(ateStr) : agora;
        EstadoIntegracao estado = estados.findById(CHAVE_CURSOR_NOVIDADES)
                .orElseGet(() -> new EstadoIntegracao(CHAVE_CURSOR_NOVIDADES, cursor, agora));
        estado.setUltimoCursor(cursor);
        estado.setAtualizadoEm(agora);
        estados.save(estado);
        return Map.of("ok", true, "cursorSalvo", cursor);
    }

    public Map<String, Object> sincronizarBancos(Boolean apenasDesatualizados) {
        boolean somenteDesatualizados = apenasDesatualizados == null || apenasDesatualizados;
        long totalItens = itensPluggy.count();
        Map<String, Object> resultado = new LinkedHashMap<>(pluggyService.sincronizarTodos(somenteDesatualizados));
        resultado.put("totalItensVinculados", totalItens);
        return resultado;
    }

    public Map<String, Object> registrarLancamento(String descricao, BigDecimal valor, String tipoInformado,
                                                   String dataStr, String categoriaInformada, String contaInformada,
                                                   Boolean recorrente, String chaveIdempotencia) {
        String descLimpa = validarTextoObrigatorio(descricao, "descricao obrigatoria", TAMANHO_DESCRICAO);
        BigDecimal valorValido = validarValorMonetario(valor);
        String tipoFinal = normalizarTipoRegistro(tipoInformado);
        LocalDate data = parseData(dataStr, LocalDate.now(clock));
        String contaLimpa = (contaInformada != null && !contaInformada.isBlank())
                ? limitar(limpar(contaInformada), TAMANHO_CONTA) : null;

        String idExterno = null;
        if (chaveIdempotencia != null && !chaveIdempotencia.isBlank()) {
            String chaveLimpa = limpar(chaveIdempotencia);
            if (chaveLimpa.length() > MAXIMO_CHAVE_IDEMPOTENCIA) {
                throw new IllegalArgumentException("chaveIdempotencia deve ter ate " + MAXIMO_CHAVE_IDEMPOTENCIA + " caracteres.");
            }
            idExterno = "muse:" + chaveLimpa;
            Optional<Movimentacao> existente = movimentacoes.findByIdExterno(idExterno);
            if (existente.isPresent()) {
                Map<String, Object> dup = new LinkedHashMap<>();
                dup.put("criado", false);
                dup.put("duplicado", true);
                dup.put("categoriaAutomatica", false);
                dup.put("avisoPossivelDuplicado", false);
                dup.put("lancamento", resumoMovimentacao(existente.get()));
                return dup;
            }
        }

        boolean categoriaInformadaPeloUsuario = categoriaInformada != null && !categoriaInformada.isBlank();
        String categoria = categoriaInformadaPeloUsuario
                ? canonicalizarCategoria(limitar(limpar(categoriaInformada), TAMANHO_CATEGORIA))
                : categorizador.categorizar(List.of(descLimpa), List.of(tipoFinal), i -> true).get(0);
        boolean categoriaAutomatica = !categoriaInformadaPeloUsuario;

        String descNorm = ExtratoParser.normalizar(descLimpa);
        boolean possivelDuplicado = movimentacoes.findByDataBetweenOrderByDataDesc(data, data).stream()
                .anyMatch(m -> m.getTipo().equals(tipoFinal)
                        && m.getValor().compareTo(valorValido) == 0
                        && ExtratoParser.normalizar(m.getDescricao()).equals(descNorm));

        LocalDateTime agora = LocalDateTime.now(clock);
        Movimentacao novo = new Movimentacao();
        novo.setDescricao(descLimpa);
        novo.setValor(valorValido);
        novo.setData(data);
        novo.setCategoria(categoria);
        novo.setTipo(tipoFinal);
        novo.setConta(contaLimpa);
        novo.setRecorrente(Boolean.TRUE.equals(recorrente));
        novo.setIdExterno(idExterno);
        novo.setCriadoEm(agora);

        Movimentacao salvo;
        try {
            salvo = movimentacoes.saveAndFlush(novo);
        } catch (DataIntegrityViolationException e) {
            if (idExterno != null) {
                Optional<Movimentacao> concorrente = movimentacoes.findByIdExterno(idExterno);
                if (concorrente.isPresent()) {
                    Map<String, Object> dup = new LinkedHashMap<>();
                    dup.put("criado", false);
                    dup.put("duplicado", true);
                    dup.put("categoriaAutomatica", false);
                    dup.put("avisoPossivelDuplicado", false);
                    dup.put("lancamento", resumoMovimentacao(concorrente.get()));
                    return dup;
                }
            }
            throw e;
        }

        Map<String, Object> orcamentoCategoria = null;
        if ("SAIDA".equals(tipoFinal)) {
            YearMonth ym = YearMonth.from(data);
            String catNorm = ExtratoParser.normalizar(categoria);
            LimiteCategoria lc = buscarLimitePorCategoria(catNorm);
            if (lc != null && lc.getLimite() != null && lc.getLimite().signum() > 0) {
                BigDecimal gastoMes = movimentacoes.findByDataBetweenOrderByDataDesc(ym.atDay(1), ym.atEndOfMonth()).stream()
                        .filter(m -> "SAIDA".equals(m.getTipo()) && ExtratoParser.normalizar(m.getCategoria()).equals(catNorm))
                        .map(Movimentacao::getValor)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);
                orcamentoCategoria = blocoOrcamento(lc.getCategoria(), lc.getLimite(), gastoMes);
            }
        }

        Map<String, Object> resposta = new LinkedHashMap<>();
        resposta.put("criado", true);
        resposta.put("duplicado", false);
        resposta.put("categoriaAutomatica", categoriaAutomatica);
        resposta.put("avisoPossivelDuplicado", possivelDuplicado);
        resposta.put("lancamento", resumoMovimentacao(salvo));
        resposta.put("orcamentoCategoria", orcamentoCategoria);
        return resposta;
    }

    private List<Map<String, Object>> categoriasEmAlerta(YearMonth mesAtual) {
        List<LimiteCategoria> todosLimites = limites.findAll().stream()
                .filter(lc -> lc.getLimite() != null && lc.getLimite().signum() > 0)
                .toList();
        if (todosLimites.isEmpty()) return List.of();

        Map<String, BigDecimal> gastosPorNorm = new HashMap<>();
        for (Movimentacao m : movimentacoes.findByDataBetweenOrderByDataDesc(mesAtual.atDay(1), mesAtual.atEndOfMonth())) {
            if ("SAIDA".equals(m.getTipo())) {
                gastosPorNorm.merge(ExtratoParser.normalizar(m.getCategoria()), m.getValor(), BigDecimal::add);
            }
        }

        List<Map<String, Object>> alertas = new ArrayList<>();
        for (LimiteCategoria lc : todosLimites) {
            BigDecimal gasto = gastosPorNorm.getOrDefault(ExtratoParser.normalizar(lc.getCategoria()), BigDecimal.ZERO);
            BigDecimal limiarAlerta = lc.getLimite().multiply(LIMITE_ALERTA_PERCENTUAL);
            if (gasto.compareTo(limiarAlerta) >= 0) {
                alertas.add(blocoOrcamento(lc.getCategoria(), lc.getLimite(), gasto));
            }
        }
        alertas.sort(Comparator.comparing(a -> String.valueOf(a.get("categoria"))));
        return alertas;
    }

    private LimiteCategoria buscarLimitePorCategoria(String catNorm) {
        for (LimiteCategoria lc : limites.findAll()) {
            if (ExtratoParser.normalizar(lc.getCategoria()).equals(catNorm)) return lc;
        }
        return null;
    }

    private String canonicalizarCategoria(String categoria) {
        String norm = ExtratoParser.normalizar(categoria);
        for (String padrao : CATEGORIAS_PADRAO) {
            if (ExtratoParser.normalizar(padrao).equals(norm)) return padrao;
        }
        LimiteCategoria lc = buscarLimitePorCategoria(norm);
        return lc != null ? lc.getCategoria() : categoria;
    }

    private YearMonth parsePeriodo(String periodoTexto) {
        if (periodoTexto == null || periodoTexto.isBlank()) return YearMonth.now(clock);
        try {
            return YearMonth.parse(periodoTexto.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("Periodo invalido. Use AAAA-MM (ex.: 2026-10).");
        }
    }

    private static LocalDate parseData(String dataStr, LocalDate padrao) {
        if (dataStr == null || dataStr.isBlank()) return padrao;
        try {
            return LocalDate.parse(dataStr.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("Data invalida. Use AAAA-MM-DD (ex.: 2026-10-20).");
        }
    }

    private LocalDateTime parseDataHora(String texto) {
        String limpo = texto.trim();
        try {
            return OffsetDateTime.parse(limpo).atZoneSameInstant(clock.getZone()).toLocalDateTime();
        } catch (DateTimeParseException ignored) { /* tenta sem fuso */ }
        try {
            return LocalDateTime.parse(limpo);
        } catch (DateTimeParseException ignored) { /* tenta apenas data */ }
        try {
            return LocalDate.parse(limpo).atStartOfDay();
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("Data/hora invalida. Use ISO-8601 (ex.: 2026-10-20T10:00:00).");
        }
    }

    private static BigDecimal validarValorMonetario(BigDecimal valor) {
        if (valor == null) throw new IllegalArgumentException("valor obrigatorio.");
        if (valor.compareTo(new BigDecimal("0.01")) < 0 || valor.compareTo(MAXIMO_VALOR) > 0) {
            throw new IllegalArgumentException("valor deve estar entre 0.01 e 999999999999.99.");
        }
        if (valor.stripTrailingZeros().scale() > 2) {
            throw new IllegalArgumentException("valor deve ter no maximo 2 casas decimais.");
        }
        return valor.setScale(2, RoundingMode.HALF_UP);
    }

    private static String validarTextoObrigatorio(String texto, String erro, int maximo) {
        String limpo = limpar(texto);
        if (limpo.isBlank()) throw new IllegalArgumentException(erro);
        return limitar(limpo, maximo);
    }

    private static String normalizarFormaPagamento(String formaInformada, int parcelas) {
        if (formaInformada == null || formaPagamentoVazia(formaInformada)) {
            return parcelas > 1 ? "CARTAO" : "CONTA";
        }
        String norm = ExtratoParser.normalizar(formaInformada).toUpperCase(Locale.ROOT);
        if (norm.equals("CARTAO") || norm.equals("CARTAO_CREDITO") || norm.equals("CREDITO") || norm.equals("CARTAO DE CREDITO")) {
            return "CARTAO";
        }
        if (norm.equals("CONTA") || norm.equals("DEBITO") || norm.equals("PIX") || norm.equals("DINHEIRO") || norm.equals("CORRENTE")) {
            return "CONTA";
        }
        throw new IllegalArgumentException("formaPagamento invalida. Use CARTAO ou CONTA.");
    }

    private static boolean formaPagamentoVazia(String s) {
        return s.isBlank();
    }

    private static String normalizarFiltroTipo(String tipoStr) {
        if (tipoStr == null || tipoStr.isBlank() || tipoStr.trim().equalsIgnoreCase("TODOS")) return null;
        String t = tipoStr.trim().toUpperCase(Locale.ROOT);
        if ("ENTRADA".equals(t) || "SAIDA".equals(t)) return t;
        throw new IllegalArgumentException("tipo invalido. Use TODOS, ENTRADA ou SAIDA.");
    }

    private static String normalizarTipoRegistro(String tipoStr) {
        if (tipoStr == null || tipoStr.isBlank()) return "SAIDA";
        String t = tipoStr.trim().toUpperCase(Locale.ROOT);
        if ("ENTRADA".equals(t) || "SAIDA".equals(t)) return t;
        throw new IllegalArgumentException("tipo invalido. Use SAIDA ou ENTRADA.");
    }

    static String origem(Movimentacao m) {
        String id = m.getIdExterno();
        if (id == null || id.isBlank()) return "MANUAL";
        if (id.startsWith("pluggy:")) return "OPEN_FINANCE";
        if (id.startsWith("arq:")) return "EXTRATO";
        if (id.startsWith("muse:")) return "MUSE_WHATSAPP";
        if (id.startsWith("sandbox:")) return "SANDBOX";
        return "MANUAL";
    }

    private static Map<String, Object> resumoMovimentacao(Movimentacao m) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("id", m.getId());
        item.put("data", m.getData());
        item.put("criadoEm", m.getCriadoEm());
        item.put("descricao", m.getDescricao());
        item.put("valor", m.getValor());
        item.put("tipo", m.getTipo());
        item.put("categoria", m.getCategoria());
        item.put("conta", m.getConta());
        item.put("recorrente", m.isRecorrente());
        item.put("origem", origem(m));
        return item;
    }

    private static Map<String, Object> blocoOrcamento(String categoria, BigDecimal limite, BigDecimal gasto) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("categoria", categoria);
        item.put("limite", limite);
        item.put("gasto", gasto);
        if (limite != null && limite.signum() > 0) {
            item.put("restante", limite.subtract(gasto));
            item.put("percentual", gasto.multiply(BigDecimal.valueOf(100)).divide(limite, 1, RoundingMode.HALF_UP));
            item.put("estourado", gasto.compareTo(limite) > 0);
        } else {
            item.put("restante", null);
            item.put("percentual", null);
            item.put("estourado", false);
        }
        return item;
    }

    private static Map<String, Object> resumoMeta(MetaFinanceira meta) {
        BigDecimal atual = meta.getValorAtual() != null ? meta.getValorAtual() : BigDecimal.ZERO;
        BigDecimal alvo = meta.getValorAlvo() != null ? meta.getValorAlvo() : BigDecimal.ZERO;
        BigDecimal falta = alvo.subtract(atual);
        if (falta.signum() < 0) falta = BigDecimal.ZERO;
        int pct = alvo.signum() > 0
                ? Math.min(100, atual.multiply(BigDecimal.valueOf(100)).divide(alvo, 0, RoundingMode.HALF_UP).intValue())
                : 0;
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("id", meta.getId());
        item.put("nome", meta.getNome());
        item.put("valorAtual", atual);
        item.put("valorAlvo", alvo);
        item.put("falta", falta);
        item.put("percentual", pct);
        item.put("prazo", meta.getPrazo());
        return item;
    }

    private static String limpar(String texto) {
        return texto == null ? "" : texto.replaceAll("\\p{Cntrl}", " ").trim();
    }

    private static String limitar(String texto, int maximo) {
        if (texto == null) return "";
        return texto.length() > maximo ? texto.substring(0, maximo).trim() : texto;
    }

    private static String fmt(BigDecimal valor) {
        return valor == null ? "0.00" : valor.setScale(2, RoundingMode.HALF_UP).toPlainString();
    }
}
