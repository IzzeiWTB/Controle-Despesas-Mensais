package br.com.controle.despesas.resumo;

import br.com.controle.despesas.Movimentacao;
import br.com.controle.despesas.MovimentacaoRepository;
import br.com.controle.despesas.importacao.ExtratoParser;
import br.com.controle.despesas.openfinance.ContaConectada;
import br.com.controle.despesas.openfinance.ContaConectadaRepository;
import br.com.controle.despesas.openfinance.Investimento;
import br.com.controle.despesas.openfinance.InvestimentoRepository;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Visao geral do dinheiro: patrimonio pelas contas conectadas (saldo, faturas, investimentos),
 * lancamentos previstos para o mes e projecao do fim do mes.
 *
 * Previstos (so para o mes atual ou futuros), sem duplicar o que ja foi lancado no periodo:
 * - RECORRENTE: marcado como recorrente no mes anterior e ainda nao trazido;
 * - PARCELA: compra parcelada "N/M" no mes anterior com N &lt; M (proxima parcela);
 * - DETECTADO: mesma descricao em pelo menos 2 dos 3 meses anteriores, ate 2 vezes por mes e valor estavel
 *   (contas fixas, assinaturas, salario).
 */
@Service
public class ResumoService {
    static final Pattern PARCELA = Pattern.compile("\\b(\\d{1,2})\\s*/\\s*(\\d{1,2})\\b");
    private static final int MESES_HISTORICO = 3;
    private static final BigDecimal VARIACAO_MAXIMA = new BigDecimal("1.5");
    private static final int DIA_MINIMO_PARA_RITMO = 5;

    private final MovimentacaoRepository movimentacoes;
    private final ContaConectadaRepository contas;
    private final InvestimentoRepository investimentos;
    private final Clock clock;

    public ResumoService(MovimentacaoRepository movimentacoes, ContaConectadaRepository contas,
                         InvestimentoRepository investimentos, Clock clock) {
        this.movimentacoes = movimentacoes;
        this.contas = contas;
        this.investimentos = investimentos;
        this.clock = clock;
    }

    public record Previsto(String descricao, BigDecimal valor, String tipo, LocalDate dataPrevista,
                           String categoria, String conta, String origem) {}

    public Map<String, Object> resumo(YearMonth periodo) {
        return resumo(periodo, "MES");
    }

    public Map<String, Object> resumo(YearMonth periodo, String janela) {
        String janelaNorm = janela == null || janela.isBlank() ? "MES" : janela.trim().toUpperCase(Locale.ROOT);
        LocalDate hoje = LocalDate.now(clock);
        YearMonth mesAtual = YearMonth.from(hoje);
        List<ContaConectada> todasContas = contas.findAll();
        Map<String, Object> patrimonio = patrimonio(todasContas);

        List<Movimentacao> doPeriodo = movimentacoes.findByDataBetweenOrderByDataDesc(periodo.atDay(1), periodo.atEndOfMonth());
        List<Previsto> previstos = periodo.isBefore(mesAtual) ? List.of() : previstos(periodo, doPeriodo);
        BigDecimal saidasPrevistas = soma(previstos, "SAIDA");
        BigDecimal entradasPrevistas = soma(previstos, "ENTRADA");

        Map<String, Object> resposta = new LinkedHashMap<>();
        resposta.put("periodo", periodo.toString());
        resposta.put("mesAtual", periodo.equals(mesAtual));
        resposta.put("patrimonio", patrimonio);
        resposta.put("faturas", faturas(todasContas));
        resposta.put("previstos", previstos);
        resposta.put("totalPrevistoSaidas", saidasPrevistas);
        resposta.put("totalPrevistoEntradas", entradasPrevistas);
        // Saldo das contas hoje + entradas previstas - gastos previstos - faturas abertas.
        resposta.put("saldoPrevistoFimMes", periodo.equals(mesAtual) && (boolean) patrimonio.get("temContas")
                ? ((BigDecimal) patrimonio.get("saldoContas")).add(entradasPrevistas).subtract(saidasPrevistas)
                        .subtract((BigDecimal) patrimonio.get("faturasAbertas"))
                : null);
        resposta.put("ritmo", periodo.equals(mesAtual) && hoje.getDayOfMonth() >= DIA_MINIMO_PARA_RITMO
                ? ritmo(doPeriodo, hoje) : null);
        resposta.put("fluxoCaixa", fluxoCaixa(hoje, janelaNorm, doPeriodo, previstos));
        return resposta;
    }

    private Map<String, Object> patrimonio(List<ContaConectada> todasContas) {
        BigDecimal saldoContas = BigDecimal.ZERO, faturas = BigDecimal.ZERO, limiteDisponivel = BigDecimal.ZERO;
        int quantidadeContas = 0, quantidadeCartoes = 0;
        LocalDateTime atualizadoEm = null;
        for (ContaConectada c : todasContas) {
            if ("CARTAO_CREDITO".equals(c.getTipo())) {
                quantidadeCartoes++;
                BigDecimal fatura = positivo(c.getFaturaAtual());
                BigDecimal utilizado = limiteUtilizadoCartao(c, fatura);
                faturas = faturas.add(fatura);
                limiteDisponivel = limiteDisponivel.add(limiteDisponivelCartao(c, utilizado));
            } else {
                quantidadeContas++;
                if (c.getSaldo() != null) saldoContas = saldoContas.add(c.getSaldo());
            }
            if (c.getAtualizadoEm() != null && (atualizadoEm == null || c.getAtualizadoEm().isAfter(atualizadoEm))) atualizadoEm = c.getAtualizadoEm();
        }
        BigDecimal investido = investimentos.findAll().stream()
                .map(Investimento::getValorInvestido).filter(Objects::nonNull).reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, Object> p = new LinkedHashMap<>();
        p.put("temContas", quantidadeContas + quantidadeCartoes > 0);
        p.put("quantidadeContas", quantidadeContas);
        p.put("quantidadeCartoes", quantidadeCartoes);
        p.put("saldoContas", saldoContas);
        p.put("faturasAbertas", faturas);
        p.put("limiteDisponivel", limiteDisponivel);
        p.put("investimentos", investido);
        p.put("patrimonioLiquido", saldoContas.add(investido).subtract(faturas));
        p.put("atualizadoEm", atualizadoEm);
        return p;
    }

    private Map<String, Object> faturas(List<ContaConectada> todasContas) {
        List<ContaConectada> cartoesOrdenados = todasContas.stream()
                .filter(c -> "CARTAO_CREDITO".equals(c.getTipo()))
                .sorted(Comparator.<ContaConectada, BigDecimal>comparing(c -> positivo(c.getFaturaAtual()), Comparator.reverseOrder())
                        .thenComparing(c -> c.getInstituicao() == null ? "" : c.getInstituicao())
                        .thenComparing(c -> c.getNome() == null ? "" : c.getNome()))
                .toList();

        BigDecimal totalFaturas = BigDecimal.ZERO, limiteTotal = BigDecimal.ZERO,
                limiteDisponivelTotal = BigDecimal.ZERO, limiteUtilizadoTotal = BigDecimal.ZERO;
        List<Map<String, Object>> listaCartoes = new ArrayList<>(cartoesOrdenados.size());
        for (ContaConectada c : cartoesOrdenados) {
            BigDecimal fatura = positivo(c.getFaturaAtual());
            BigDecimal utilizado = limiteUtilizadoCartao(c, fatura);
            BigDecimal limite = c.getLimiteCredito();
            BigDecimal disponivel = c.getLimiteDisponivel() != null
                    ? positivo(c.getLimiteDisponivel())
                    : (limite != null ? positivo(limite.subtract(utilizado)) : null);
            double percentualUso = limite != null && limite.signum() > 0
                    ? utilizado.multiply(BigDecimal.valueOf(100)).divide(limite, 1, RoundingMode.HALF_UP).doubleValue()
                    : 0.0;

            totalFaturas = totalFaturas.add(fatura);
            limiteUtilizadoTotal = limiteUtilizadoTotal.add(utilizado);
            if (limite != null) limiteTotal = limiteTotal.add(positivo(limite));
            limiteDisponivelTotal = limiteDisponivelTotal.add(limiteDisponivelCartao(c, utilizado));

            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", c.getId());
            item.put("instituicao", c.getInstituicao());
            item.put("nome", c.getNome());
            item.put("rotuloConta", c.getRotuloConta() != null && !c.getRotuloConta().isBlank() ? c.getRotuloConta() : c.getInstituicao());
            item.put("faturaAtual", fatura);
            item.put("limiteUtilizado", utilizado);
            item.put("statusFatura", c.getStatusFatura());
            item.put("limiteCredito", limite);
            item.put("limiteDisponivel", disponivel);
            item.put("percentualUso", percentualUso);
            item.put("fechamentoFatura", c.getFechamentoFatura());
            item.put("vencimentoFatura", c.getVencimentoFatura());
            item.put("atualizadoEm", c.getAtualizadoEm());
            listaCartoes.add(item);
        }

        Map<String, Object> f = new LinkedHashMap<>();
        f.put("total", totalFaturas);
        f.put("limiteTotal", limiteTotal);
        f.put("limiteDisponivel", limiteDisponivelTotal);
        f.put("limiteUtilizadoTotal", limiteUtilizadoTotal);
        f.put("quantidadeCartoes", listaCartoes.size());
        f.put("cartoes", listaCartoes);
        return f;
    }

    private static BigDecimal limiteUtilizadoCartao(ContaConectada c, BigDecimal fatura) {
        return c.getLimiteUtilizado() != null ? positivo(c.getLimiteUtilizado()) : fatura;
    }

    private static BigDecimal limiteDisponivelCartao(ContaConectada c, BigDecimal utilizado) {
        if (c.getLimiteDisponivel() != null) return positivo(c.getLimiteDisponivel());
        if (c.getLimiteCredito() != null) return positivo(c.getLimiteCredito().subtract(utilizado));
        return BigDecimal.ZERO;
    }

    private List<Previsto> previstos(YearMonth periodo, List<Movimentacao> doPeriodo) {
        Set<String> jaLancadas = doPeriodo.stream().map(ResumoService::chave).collect(Collectors.toSet());
        Set<UUID> origensTrazidas = doPeriodo.stream().map(Movimentacao::getRecorrenciaOrigemId)
                .filter(Objects::nonNull).collect(Collectors.toSet());
        YearMonth anterior = periodo.minusMonths(1);
        List<Movimentacao> historico = movimentacoes.findByDataBetweenOrderByDataDesc(
                periodo.minusMonths(MESES_HISTORICO).atDay(1), periodo.atDay(1).minusDays(1));

        Map<String, Previsto> previstos = new LinkedHashMap<>();
        // Mais recente primeiro: vale a ultima ocorrencia de cada descricao.
        for (Movimentacao m : historico) {
            if (!YearMonth.from(m.getData()).equals(anterior)) continue;
            String chave = chave(m);
            if (jaLancadas.contains(chave) || previstos.containsKey(chave)) continue;
            String proximaParcela = proximaParcela(m.getDescricao());
            if (proximaParcela != null) {
                previstos.put(chave, previsto(m, proximaParcela, periodo, "PARCELA"));
            } else if (m.isRecorrente() && !origensTrazidas.contains(m.getId())) {
                previstos.put(chave, previsto(m, m.getDescricao(), periodo, "RECORRENTE"));
            }
        }

        Map<String, List<Movimentacao>> porDescricao = historico.stream()
                .filter(m -> PARCELA.matcher(m.getDescricao()).find() == false)
                .collect(Collectors.groupingBy(ResumoService::chave, LinkedHashMap::new, Collectors.toList()));
        porDescricao.forEach((chave, ocorrencias) -> {
            if (chave.endsWith("|") || jaLancadas.contains(chave) || previstos.containsKey(chave)) return;
            Map<YearMonth, Long> porMes = ocorrencias.stream()
                    .collect(Collectors.groupingBy(m -> YearMonth.from(m.getData()), Collectors.counting()));
            if (porMes.size() < 2 || porMes.values().stream().anyMatch(n -> n > 2)) return;
            if (!porMes.containsKey(anterior) && !porMes.containsKey(anterior.minusMonths(1))) return;
            BigDecimal menor = ocorrencias.stream().map(Movimentacao::getValor).min(BigDecimal::compareTo).orElseThrow();
            BigDecimal maior = ocorrencias.stream().map(Movimentacao::getValor).max(BigDecimal::compareTo).orElseThrow();
            if (menor.signum() <= 0 || maior.compareTo(menor.multiply(VARIACAO_MAXIMA)) > 0) return;
            Movimentacao ultima = ocorrencias.get(0);
            previstos.put(chave, previsto(ultima, ultima.getDescricao(), periodo, "DETECTADO"));
        });

        return previstos.values().stream()
                .sorted(Comparator.comparing(Previsto::dataPrevista).thenComparing(Previsto::descricao))
                .toList();
    }

    private Map<String, Object> ritmo(List<Movimentacao> doPeriodo, LocalDate hoje) {
        BigDecimal despesas = doPeriodo.stream()
                .filter(m -> "SAIDA".equals(m.getTipo()) && !m.getData().isAfter(hoje))
                .map(Movimentacao::getValor).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal mediaDiaria = despesas.divide(BigDecimal.valueOf(hoje.getDayOfMonth()), 2, RoundingMode.HALF_UP);
        Map<String, Object> r = new LinkedHashMap<>();
        r.put("despesasAteHoje", despesas);
        r.put("mediaDiaria", mediaDiaria);
        r.put("projecaoDespesasMes", mediaDiaria.multiply(BigDecimal.valueOf(hoje.lengthOfMonth())).setScale(2, RoundingMode.HALF_UP));
        r.put("diasRestantes", hoje.lengthOfMonth() - hoje.getDayOfMonth());
        return r;
    }

    private static Previsto previsto(Movimentacao m, String descricao, YearMonth periodo, String origem) {
        int dia = Math.min(m.getData().getDayOfMonth(), periodo.lengthOfMonth());
        return new Previsto(descricao, m.getValor(), m.getTipo(), periodo.atDay(dia), m.getCategoria(), m.getConta(), origem);
    }

    /** "LOJA X 03/10" vira "LOJA X 04/10"; null se nao for parcela ou se for a ultima. */
    static String proximaParcela(String descricao) {
        Matcher parcela = PARCELA.matcher(descricao == null ? "" : descricao);
        if (!parcela.find()) return null;
        int atual = Integer.parseInt(parcela.group(1)), total = Integer.parseInt(parcela.group(2));
        if (atual < 1 || total < 2 || atual >= total) return null;
        String proxima = String.format("%0" + parcela.group(1).length() + "d", atual + 1) + "/" + parcela.group(2);
        return descricao.substring(0, parcela.start()) + proxima + descricao.substring(parcela.end());
    }

    private record ItemFluxo(String categoria, BigDecimal valor) {}

    private Map<String, Object> fluxoCaixa(LocalDate hoje, String janela,
                                           List<Movimentacao> doPeriodo, List<Previsto> previstos) {
        List<Movimentacao> baseDespesas = switch (janela) {
            case "90D" -> movimentacoes.findByTipoAndDataBetweenOrderByDataDesc("SAIDA", hoje.minusDays(89), hoje)
                    .stream().filter(m -> !ehFuturaOuPendente(m, hoje)).toList();
            case "TUDO" -> movimentacoes.findByTipoOrderByDataDesc("SAIDA")
                    .stream().filter(m -> !ehFuturaOuPendente(m, hoje)).toList();
            default -> doPeriodo.stream()
                    .filter(m -> "SAIDA".equals(m.getTipo()) && !ehFuturaOuPendente(m, hoje)).toList();
        };
        List<ItemFluxo> itensDespesas = baseDespesas.stream()
                .map(m -> new ItemFluxo(m.getCategoria(), m.getValor())).toList();

        List<Movimentacao> pendentes = movimentacoes.buscarDespesasFuturasOuPendentes(hoje);
        Set<String> chavesPendentes = pendentes.stream().map(ResumoService::chave).collect(Collectors.toSet());
        List<ItemFluxo> itensFuturos = new ArrayList<>();
        for (Movimentacao m : pendentes) {
            itensFuturos.add(new ItemFluxo(m.getCategoria(), m.getValor()));
        }
        int qtdPrevistos = 0;
        for (Previsto p : previstos) {
            if ("SAIDA".equals(p.tipo()) && !chavesPendentes.contains(chave("SAIDA", p.descricao()))) {
                itensFuturos.add(new ItemFluxo(p.categoria(), p.valor()));
                qtdPrevistos++;
            }
        }
        Map<String, Object> resumoFuturas = resumoCategorias(itensFuturos);
        resumoFuturas.put("quantidadePendentes", pendentes.size());
        resumoFuturas.put("quantidadePrevistos", qtdPrevistos);

        return Map.of(
                "janela", janela,
                "despesas", resumoCategorias(itensDespesas),
                "despesasFuturas", resumoFuturas
        );
    }

    private static boolean ehFuturaOuPendente(Movimentacao m, LocalDate hoje) {
        return "PENDING".equalsIgnoreCase(m.getStatus()) || m.getData().isAfter(hoje);
    }

    private static Map<String, Object> resumoCategorias(List<ItemFluxo> itens) {
        Map<String, BigDecimal> totais = new LinkedHashMap<>();
        Map<String, Integer> contagens = new LinkedHashMap<>();
        BigDecimal totalGeral = BigDecimal.ZERO;
        for (ItemFluxo item : itens) {
            if (item.valor() == null || item.valor().signum() <= 0) continue;
            String cat = item.categoria() == null || item.categoria().isBlank() ? "Outros" : item.categoria().trim();
            totais.merge(cat, item.valor(), BigDecimal::add);
            contagens.merge(cat, 1, Integer::sum);
            totalGeral = totalGeral.add(item.valor());
        }
        final BigDecimal divisor = totalGeral;
        List<Map<String, Object>> categorias = totais.entrySet().stream()
                .sorted(Comparator.<Map.Entry<String, BigDecimal>>comparingInt(e -> 0)
                        .thenComparing(Map.Entry::getValue, Comparator.reverseOrder())
                        .thenComparing(Map.Entry::getKey))
                .map(e -> {
                    double pct = divisor.signum() > 0
                            ? e.getValue().multiply(BigDecimal.valueOf(100))
                                    .divide(divisor, 1, RoundingMode.HALF_UP).doubleValue()
                            : 0.0;
                    Map<String, Object> linha = new LinkedHashMap<>();
                    linha.put("categoria", e.getKey());
                    linha.put("total", e.getValue());
                    linha.put("quantidade", contagens.getOrDefault(e.getKey(), 0));
                    linha.put("percentual", pct);
                    return linha;
                }).toList();

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("total", totalGeral);
        resp.put("quantidade", contagens.values().stream().mapToInt(Integer::intValue).sum());
        resp.put("categorias", categorias);
        return resp;
    }

    /** Tipo + descricao sem acentos, numeros e pontuacao: "NETFLIX.COM 10/12" e "Netflix com" coincidem. */
    static String chave(String tipo, String descricao) {
        String texto = ExtratoParser.normalizar(descricao).replaceAll("[0-9()_]", " ").replaceAll("\\s+", " ").trim();
        return tipo + "|" + texto;
    }

    static String chave(Movimentacao m) {
        return chave(m.getTipo(), m.getDescricao());
    }

    private static BigDecimal soma(List<Previsto> previstos, String tipo) {
        return previstos.stream().filter(p -> tipo.equals(p.tipo())).map(Previsto::valor).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static BigDecimal positivo(BigDecimal valor) {
        return valor == null || valor.signum() < 0 ? BigDecimal.ZERO : valor;
    }
}
