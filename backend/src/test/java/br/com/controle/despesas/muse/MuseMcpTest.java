package br.com.controle.despesas.muse;

import br.com.controle.despesas.LimiteCategoria;
import br.com.controle.despesas.LimiteCategoriaRepository;
import br.com.controle.despesas.MetaFinanceira;
import br.com.controle.despesas.MetaFinanceiraRepository;
import br.com.controle.despesas.Movimentacao;
import br.com.controle.despesas.MovimentacaoRepository;
import br.com.controle.despesas.openfinance.ContaConectada;
import br.com.controle.despesas.openfinance.ContaConectadaRepository;
import br.com.controle.despesas.openfinance.Investimento;
import br.com.controle.despesas.openfinance.InvestimentoRepository;
import br.com.controle.despesas.openfinance.ItemPluggyRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.Map;

import static org.hamcrest.Matchers.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Relogio fixo em 20/10/2026 12:00 America/Sao_Paulo. */
@SpringBootTest(properties = {
        "APP_API_KEY=integration-test-only",
        "MUSE_API_KEY=muse-integration-only",
        "spring.datasource.url=jdbc:h2:mem:clareza-muse;DB_CLOSE_DELAY=-1",
        "spring.datasource.driver-class-name=org.h2.Driver",
        "gemini.api.key=",
        "pluggy.client.id=",
        "pluggy.client.secret="
})
@AutoConfigureMockMvc
class MuseMcpTest {
    private static final String APP_KEY = "integration-test-only";
    private static final String MUSE_KEY = "muse-integration-only";

    @TestConfiguration
    static class RelogioMuseFixo {
        @Bean
        @Primary
        Clock clockFixo() {
            return Clock.fixed(Instant.parse("2026-10-20T15:00:00Z"), ZoneId.of("America/Sao_Paulo"));
        }
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired MovimentacaoRepository movimentacoes;
    @Autowired ContaConectadaRepository contas;
    @Autowired InvestimentoRepository investimentos;
    @Autowired LimiteCategoriaRepository limites;
    @Autowired MetaFinanceiraRepository metas;
    @Autowired ItemPluggyRepository itensPluggy;
    @Autowired EstadoIntegracaoRepository estados;

    @BeforeEach
    void limparEBancoBase() {
        movimentacoes.deleteAll();
        contas.deleteAll();
        investimentos.deleteAll();
        limites.deleteAll();
        metas.deleteAll();
        itensPluggy.deleteAll();
        estados.deleteAll();

        ContaConectada cc = new ContaConectada();
        cc.setItemId("item-1");
        cc.setInstituicao("Nubank");
        cc.setNome("Conta Corrente");
        cc.setTipo("CORRENTE");
        cc.setSaldo(new BigDecimal("1500.00"));
        cc.setAtualizadoEm(LocalDateTime.of(2026, 10, 20, 10, 0));
        contas.save(cc);

        ContaConectada cartao = new ContaConectada();
        cartao.setItemId("item-1");
        cartao.setInstituicao("Nubank");
        cartao.setNome("Cartao");
        cartao.setTipo("CARTAO_CREDITO");
        cartao.setFaturaAtual(new BigDecimal("400.00"));
        cartao.setLimiteCredito(new BigDecimal("1000.00"));
        cartao.setAtualizadoEm(LocalDateTime.of(2026, 10, 20, 10, 0));
        contas.save(cartao);

        Investimento inv = new Investimento();
        inv.setItemId("item-1");
        inv.setInstituicao("Nubank");
        inv.setNome("Tesouro Selic");
        inv.setTipo("RENDA_FIXA");
        inv.setValorInvestido(new BigDecimal("5000.00"));
        inv.setAtualizadoEm(LocalDateTime.of(2026, 10, 20, 10, 0));
        investimentos.save(inv);

        limites.save(new LimiteCategoria("Alimentação", new BigDecimal("500.00")));
        limites.save(new LimiteCategoria("Lazer", new BigDecimal("300.00")));

        MetaFinanceira meta = new MetaFinanceira();
        meta.setNome("Reserva");
        meta.setValorAlvo(new BigDecimal("10000.00"));
        meta.setValorAtual(new BigDecimal("2500.00"));
        metas.save(meta);

        criarMovimentacao("Salario", "3000.00", "ENTRADA", LocalDate.of(2026, 10, 5),
                "Salário", "Nubank", null, LocalDateTime.of(2026, 10, 5, 9, 0));
        criarMovimentacao("Supermercado", "410.00", "SAIDA", LocalDate.of(2026, 10, 10),
                "Alimentação", "Nubank", null, LocalDateTime.of(2026, 10, 10, 18, 0));
        criarMovimentacao("Aluguel", "500.00", "SAIDA", LocalDate.of(2026, 9, 10),
                "Moradia", "Nubank", true, LocalDateTime.of(2026, 9, 10, 10, 0));
    }

    private Movimentacao criarMovimentacao(String desc, String valor, String tipo, LocalDate data,
                                             String categoria, String conta, Boolean recorrente,
                                             LocalDateTime criadoEm) {
        Movimentacao m = new Movimentacao();
        m.setDescricao(desc);
        m.setValor(new BigDecimal(valor));
        m.setTipo(tipo);
        m.setData(data);
        m.setCategoria(categoria);
        m.setConta(conta);
        m.setRecorrente(Boolean.TRUE.equals(recorrente));
        m.setCriadoEm(criadoEm);
        return movimentacoes.save(m);
    }

    private JsonNode chamarTool(int id, String name, Map<String, Object> arguments) throws Exception {
        String body = json.writeValueAsString(Map.of(
                "jsonrpc", "2.0",
                "id", id,
                "method", "tools/call",
                "params", Map.of("name", name, "arguments", arguments)
        ));
        String resp = mvc.perform(post("/api/mcp")
                        .header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(resp).path("result");
    }

    @Test void isolamentoDeChavesEStatus() throws Exception {
        String init = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"}";
        mvc.perform(post("/api/mcp").contentType(MediaType.APPLICATION_JSON).content(init))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("WWW-Authenticate", "Bearer realm=\"clareza-mcp\""));
        mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + APP_KEY)
                        .contentType(MediaType.APPLICATION_JSON).content(init))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/movimentacoes").header("X-API-Key", MUSE_KEY))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/muse/status"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/muse/status").header("X-API-Key", APP_KEY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.configurado").value(true))
                .andExpect(jsonPath("$.endpoint").value("/api/mcp"))
                .andExpect(jsonPath("$.ferramentas", hasSize(7)));

        mvc.perform(post("/api/mcp").header("X-API-Key", MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON).content(init))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.serverInfo.name").value("clareza-financeiro"));
    }

    @Test void protocoloMcpStreamableHttpEListaDeFerramentasSegura() throws Exception {
        mvc.perform(get("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(header().string("Allow", containsString("POST")));
        mvc.perform(delete("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY))
                .andExpect(status().isNoContent());
        mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON).content("{json-invalido"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value(-32700));
        mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"jsonrpc\":\"1.0\",\"id\":1,\"method\":\"ping\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value(-32600));
        mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}"))
                .andExpect(status().isAccepted());
        mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"ping\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result").isMap());
        mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"metodo/desconhecido\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32601));
        mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/call\",\"params\":{\"name\":\"excluir_tudo\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.error.code").value(-32602));

        String listResp = mvc.perform(post("/api/mcp").header("Authorization", "Bearer " + MUSE_KEY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"tools/list\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.result.tools", hasSize(7)))
                .andExpect(jsonPath("$.result.tools[?(@.name=='excluir_lancamento')]").isEmpty())
                .andReturn().getResponse().getContentAsString();
        JsonNode tools = json.readTree(listResp).path("result").path("tools");
        for (JsonNode tool : tools) {
            assertFalse(tool.path("annotations").path("destructiveHint").asBoolean());
            String name = tool.path("name").asText();
            boolean expectedReadOnly = name.equals("resumo_financeiro") || name.equals("simular_compra")
                    || name.equals("listar_movimentacoes") || name.equals("novidades_lancamentos");
            assertEquals(expectedReadOnly, tool.path("annotations").path("readOnlyHint").asBoolean(), name);
        }
    }

    @Test void resumoFinanceiroRetornaPatrimonioTotaisLimitesEMetas() throws Exception {
        JsonNode res = chamarTool(1, "resumo_financeiro", Map.of("periodo", "2026-10"));
        assertFalse(res.path("isError").asBoolean());
        JsonNode payload = json.readTree(res.path("content").path(0).path("text").asText());
        assertEquals(1500.0, payload.path("patrimonio").path("saldoContas").asDouble());
        assertEquals(400.0, payload.path("patrimonio").path("faturasAbertas").asDouble());
        assertEquals(600.0, payload.path("patrimonio").path("limiteDisponivel").asDouble());
        assertEquals(3000.0, payload.path("totaisMes").path("entradas").asDouble());
        assertEquals(410.0, payload.path("totaisMes").path("despesas").asDouble());
        assertEquals(2590.0, payload.path("totaisMes").path("saldoMes").asDouble());
        assertEquals("Reserva", payload.path("metas").path(0).path("nome").asText());
        assertTrue(payload.path("previstos").size() >= 1);
    }

    @Test void simularCompraAvaliaConfortavelEstouroDeLimiteECartaoParcelado() throws Exception {
        // 1. Confortavel: Lazer tem limite 300, gasto 0, saldo previsto = 1500 - 500(Aluguel) - 400(fatura) = 600
        JsonNode r1 = chamarTool(1, "simular_compra", Map.of("valor", 80, "descricao", "Cinema", "periodo", "2026-10"));
        assertFalse(r1.path("isError").asBoolean());
        JsonNode p1 = json.readTree(r1.path("content").path(0).path("text").asText());
        assertEquals("Lazer", p1.path("categoria").asText());
        assertEquals("CONFORTAVEL", p1.path("parecerObjetivo").asText());
        assertFalse(p1.path("orcamentoCategoria").path("estouraLimite").asBoolean());

        // 2. Estoura limite de Alimentacao (ja gastou 410 de 500 -> +150 = 560 -> ATENCAO)
        JsonNode r2 = chamarTool(2, "simular_compra", Map.of("valor", 150, "descricao", "iFood Pizza", "periodo", "2026-10"));
        JsonNode p2 = json.readTree(r2.path("content").path(0).path("text").asText());
        assertEquals("Alimentação", p2.path("categoria").asText());
        assertTrue(p2.path("categoriaAutomatica").asBoolean());
        assertTrue(p2.path("orcamentoCategoria").path("estouraLimite").asBoolean());
        assertEquals(60.0, p2.path("orcamentoCategoria").path("excedente").asDouble());
        assertEquals("ATENCAO", p2.path("parecerObjetivo").asText());

        // 3. Compra parcelada 3x de 900 no cartao (limite disponivel 600 -> fica -300 -> APERTADO)
        JsonNode r3 = chamarTool(3, "simular_compra", Map.of(
                "valor", 900, "descricao", "Tenis corrida", "categoria", "Lazer",
                "parcelas", 3, "formaPagamento", "CARTAO", "periodo", "2026-10"));
        JsonNode p3 = json.readTree(r3.path("content").path(0).path("text").asText());
        assertEquals("APERTADO", p3.path("parecerObjetivo").asText());
        assertEquals(300.0, p3.path("valorParcela").asDouble());
        assertFalse(p3.path("contasECartoes").path("cabeNoLimiteCartao").asBoolean());
        assertEquals(-300.0, p3.path("contasECartoes").path("limiteDisponivelAposCompra").asDouble());
    }

    @Test void novidadesLancamentosECursorPersistenteIgnoramLegadoSemCriadoEm() throws Exception {
        Movimentacao legado = criarMovimentacao("Gasto legado pre-V6", "50.00", "SAIDA", LocalDate.of(2026, 10, 1),
                "Outros", "Nubank", false, null);
        jdbc.update("update movimentacao set criado_em = null where id = ?", legado.getId());

        // Novo gasto hoje as 11:30
        criarMovimentacao("Padaria Central", "25.00", "SAIDA", LocalDate.of(2026, 10, 20),
                "Alimentação", "Nubank", false, LocalDateTime.of(2026, 10, 20, 11, 30));

        // Cursor inicial = null -> padrao ultimas 24h (desde 19/10 12:00) -> traz Padaria, ignora legado null e gastos antigos
        JsonNode nov1 = chamarTool(1, "novidades_lancamentos", Map.of());
        assertFalse(nov1.path("isError").asBoolean());
        JsonNode p1 = json.readTree(nov1.path("content").path(0).path("text").asText());
        assertTrue(p1.path("temNovidades").asBoolean());
        assertEquals(1, p1.path("totalNovos").asInt());
        assertEquals("Padaria Central", p1.path("lancamentos").path(0).path("descricao").asText());
        // Alimentacao = 410 + 25 = 435 (>= 80% de 500 = 400) -> aparece em categoriasEmAlerta
        assertEquals("Alimentação", p1.path("categoriasEmAlerta").path(0).path("categoria").asText());

        // Confirmar leitura usando agora retornado
        String agora = p1.path("agora").asText();
        JsonNode conf = chamarTool(2, "confirmar_leitura_novidades", Map.of("ate", agora));
        assertTrue(json.readTree(conf.path("content").path(0).path("text").asText()).path("ok").asBoolean());

        // Proxima leitura sem parametros -> 0 novidades
        JsonNode nov2 = chamarTool(3, "novidades_lancamentos", Map.of());
        JsonNode p2 = json.readTree(nov2.path("content").path(0).path("text").asText());
        assertFalse(p2.path("temNovidades").asBoolean());
        assertEquals(0, p2.path("totalNovos").asInt());

        mvc.perform(get("/api/muse/status").header("X-API-Key", APP_KEY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.novidadesPendentes").value(0));
    }

    @Test void registrarLancamentoIdempotenteListarESincronizarBancos() throws Exception {
        long antes = movimentacoes.count();

        JsonNode reg1 = chamarTool(1, "registrar_lancamento", Map.of(
                "descricao", "Uber Centro",
                "valor", 32.50,
                "conta", "Nubank",
                "chaveIdempotencia", "msg-whatsapp-123"
        ));
        assertFalse(reg1.path("isError").asBoolean());
        JsonNode p1 = json.readTree(reg1.path("content").path(0).path("text").asText());
        assertTrue(p1.path("criado").asBoolean());
        assertFalse(p1.path("duplicado").asBoolean());
        assertTrue(p1.path("categoriaAutomatica").asBoolean());
        assertEquals("Transporte", p1.path("lancamento").path("categoria").asText());
        assertEquals("MUSE_WHATSAPP", p1.path("lancamento").path("origem").asText());
        assertEquals(antes + 1, movimentacoes.count());

        // Repeticao idempotente nao duplica
        JsonNode reg2 = chamarTool(2, "registrar_lancamento", Map.of(
                "descricao", "Uber Centro",
                "valor", 32.50,
                "chaveIdempotencia", "msg-whatsapp-123"
        ));
        JsonNode p2 = json.readTree(reg2.path("content").path(0).path("text").asText());
        assertFalse(p2.path("criado").asBoolean());
        assertTrue(p2.path("duplicado").asBoolean());
        assertEquals(antes + 1, movimentacoes.count());

        // Valor invalido retorna isError=true dentro do payload MCP
        JsonNode invalido = chamarTool(3, "registrar_lancamento", Map.of("descricao", "Teste", "valor", 10.001));
        assertTrue(invalido.path("isError").asBoolean());

        // Filtrar movimentacoes
        JsonNode list = chamarTool(4, "listar_movimentacoes", Map.of("periodo", "2026-10", "busca", "Uber"));
        JsonNode pList = json.readTree(list.path("content").path(0).path("text").asText());
        assertEquals(1, pList.path("totalEncontrado").asInt());

        // Sincronizar bancos sem itens vinculados
        JsonNode sync = chamarTool(5, "sincronizar_bancos", Map.of());
        assertFalse(sync.path("isError").asBoolean());
        JsonNode pSync = json.readTree(sync.path("content").path(0).path("text").asText());
        assertEquals(0, pSync.path("totalItensVinculados").asInt());
        assertEquals(0, pSync.path("sincronizados").asInt());
    }
}
