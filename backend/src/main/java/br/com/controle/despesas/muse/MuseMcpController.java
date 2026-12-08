package br.com.controle.despesas.muse;

import br.com.controle.despesas.openfinance.PluggyIndisponivelException;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.time.format.DateTimeParseException;
import java.util.*;

/**
 * Servidor MCP (Model Context Protocol) via Streamable HTTP sem sessao em /api/mcp
 * para integrar o Meta Muse (WhatsApp) ao Clareza, mais endpoint /api/muse/status para a PWA.
 */
@RestController
@CrossOrigin(origins = "*")
public class MuseMcpController {
    private static final List<String> PROTOCOLOS_SUPORTADOS = List.of("2025-06-18", "2025-03-26", "2024-11-05");
    private static final String PROTOCOLO_PADRAO = "2025-03-26";
    private static final List<Map<String, Object>> FERRAMENTAS = criarDefinicoesFerramentas();

    private final MuseFinanceService museService;
    private final ObjectMapper json;

    public MuseMcpController(MuseFinanceService museService, ObjectMapper json) {
        this.museService = museService;
        this.json = json;
    }

    @GetMapping("/api/muse/status")
    public Map<String, Object> statusMuse() {
        return museService.status();
    }

    @GetMapping({"/api/mcp", "/api/mcp/"})
    public ResponseEntity<Map<String, String>> mcpGetNaoPermitido() {
        return ResponseEntity.status(HttpStatus.METHOD_NOT_ALLOWED)
                .header("Allow", "POST, DELETE, OPTIONS")
                .body(Map.of("erro", "Use POST com JSON-RPC 2.0 (Streamable HTTP stateless)."));
    }

    @DeleteMapping({"/api/mcp", "/api/mcp/"})
    public ResponseEntity<Void> mcpDeleteSessao() {
        return ResponseEntity.noContent().build();
    }

    @PostMapping(value = {"/api/mcp", "/api/mcp/"}, consumes = MediaType.ALL_VALUE)
    public ResponseEntity<Object> mcpPost(@RequestBody(required = false) byte[] rawBody) {
        if (rawBody == null || rawBody.length == 0) {
            return ResponseEntity.badRequest().contentType(MediaType.APPLICATION_JSON)
                    .body(jsonRpcError(null, -32700, "Parse error: corpo vazio."));
        }
        JsonNode root;
        try {
            root = json.readTree(rawBody);
        } catch (Exception e) {
            return ResponseEntity.badRequest().contentType(MediaType.APPLICATION_JSON)
                    .body(jsonRpcError(null, -32700, "Parse error: JSON invalido."));
        }
        if (root == null || !root.isObject()) {
            return ResponseEntity.badRequest().contentType(MediaType.APPLICATION_JSON)
                    .body(jsonRpcError(null, -32600, "Invalid Request: esperado objeto JSON-RPC."));
        }

        Object id = extrairId(root);
        if (!"2.0".equals(root.path("jsonrpc").asText(null)) || !root.path("method").isTextual()) {
            return ResponseEntity.badRequest().contentType(MediaType.APPLICATION_JSON)
                    .body(jsonRpcError(id, -32600, "Invalid Request: jsonrpc 2.0 e method obrigatorios."));
        }

        String method = root.path("method").asText();
        boolean ehNotificacao = !root.has("id");
        if (ehNotificacao) {
            return ResponseEntity.accepted().build();
        }

        JsonNode params = root.path("params");
        return switch (method) {
            case "initialize" -> okJson(jsonRpcResult(id, respostaInitialize(params)));
            case "ping" -> okJson(jsonRpcResult(id, Map.of()));
            case "tools/list" -> okJson(jsonRpcResult(id, Map.of("tools", FERRAMENTAS)));
            case "tools/call" -> executarFerramenta(id, params);
            default -> okJson(jsonRpcError(id, -32601, "Method not found: " + method));
        };
    }

    private ResponseEntity<Object> okJson(Object body) {
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(body);
    }

    private ResponseEntity<Object> executarFerramenta(Object id, JsonNode params) {
        if (params == null || !params.isObject() || !params.path("name").isTextual()) {
            return okJson(jsonRpcError(id, -32602, "Invalid params: params.name obrigatorio."));
        }
        String name = params.path("name").asText();
        JsonNode argsNode = params.get("arguments");
        if (argsNode != null && !argsNode.isNull() && !argsNode.isObject()) {
            return okJson(jsonRpcError(id, -32602, "Invalid params: arguments deve ser um objeto JSON."));
        }
        JsonNode args = argsNode != null && argsNode.isObject() ? argsNode : json.createObjectNode();

        try {
            Object resultado = switch (name) {
                case "resumo_financeiro" -> museService.resumoFinanceiro(textArg(args, "periodo"));
                case "simular_compra" -> museService.simularCompra(
                        decArg(args, "valor"),
                        textArg(args, "descricao"),
                        textArg(args, "categoria"),
                        intArg(args, "parcelas"),
                        textArg(args, "formaPagamento"),
                        textArg(args, "periodo"));
                case "listar_movimentacoes" -> museService.listarMovimentacoes(
                        textArg(args, "inicio"),
                        textArg(args, "fim"),
                        textArg(args, "periodo"),
                        textArg(args, "tipo"),
                        textArg(args, "categoria"),
                        textArg(args, "busca"),
                        intArg(args, "limite"));
                case "novidades_lancamentos" -> museService.novidadesLancamentos(
                        textArg(args, "desde"),
                        intArg(args, "ultimasHoras"),
                        intArg(args, "limite"));
                case "confirmar_leitura_novidades" -> museService.confirmarLeituraNovidades(textArg(args, "ate"));
                case "sincronizar_bancos" -> museService.sincronizarBancos(boolArg(args, "apenasDesatualizados"));
                case "registrar_lancamento" -> museService.registrarLancamento(
                        textArg(args, "descricao"),
                        decArg(args, "valor"),
                        textArg(args, "tipo"),
                        textArg(args, "data"),
                        textArg(args, "categoria"),
                        textArg(args, "conta"),
                        boolArg(args, "recorrente"),
                        textArg(args, "chaveIdempotencia"));
                default -> null;
            };
            if (resultado == null) {
                return okJson(jsonRpcError(id, -32602, "Ferramenta desconhecida: " + name));
            }
            return okJson(jsonRpcResult(id, toolSuccess(resultado)));
        } catch (IllegalArgumentException | DateTimeParseException | PluggyIndisponivelException | DataAccessException e) {
            String msg = e.getMessage() == null || e.getMessage().isBlank() ? e.getClass().getSimpleName() : e.getMessage();
            return okJson(jsonRpcResult(id, toolError(msg)));
        }
    }

    private Map<String, Object> respostaInitialize(JsonNode params) {
        String solicitada = params != null && params.isObject() ? params.path("protocolVersion").asText("") : "";
        String negociada = PROTOCOLOS_SUPORTADOS.contains(solicitada) ? solicitada : PROTOCOLO_PADRAO;

        Map<String, Object> r = new LinkedHashMap<>();
        r.put("protocolVersion", negociada);
        r.put("capabilities", Map.of("tools", Map.of("listChanged", false)));
        r.put("serverInfo", Map.of("name", "clareza-financeiro", "version", "1.0.0"));
        r.put("instructions", "Clareza financeiro pessoal (valores em BRL, fuso America/Sao_Paulo). "
                + "Use simular_compra antes de compras que o usuario consultar. "
                + "Em alertas agendados, chame novidades_lancamentos primeiro, envie resumo ao usuario e so chame confirmar_leitura_novidades depois que ler/notificar. "
                + "Antes de chamar registrar_lancamento, confirme valor e descricao com o usuario e informe chaveIdempotencia.");
        return r;
    }

    private Map<String, Object> toolSuccess(Object payload) {
        try {
            String texto = json.writeValueAsString(payload);
            return Map.of("content", List.of(Map.of("type", "text", "text", texto)), "isError", false);
        } catch (JsonProcessingException e) {
            return toolError("Erro ao serializar resposta.");
        }
    }

    private static Map<String, Object> toolError(String message) {
        return Map.of("content", List.of(Map.of("type", "text", "text", message)), "isError", true);
    }

    private Object extrairId(JsonNode root) {
        if (!root.has("id") || root.get("id").isNull()) return null;
        try {
            return json.treeToValue(root.get("id"), Object.class);
        } catch (JsonProcessingException e) {
            return null;
        }
    }

    private static Map<String, Object> jsonRpcResult(Object id, Object result) {
        Map<String, Object> r = new LinkedHashMap<>();
        r.put("jsonrpc", "2.0");
        r.put("id", id);
        r.put("result", result);
        return r;
    }

    private static Map<String, Object> jsonRpcError(Object id, int code, String message) {
        Map<String, Object> err = new LinkedHashMap<>();
        err.put("code", code);
        err.put("message", message);
        Map<String, Object> r = new LinkedHashMap<>();
        r.put("jsonrpc", "2.0");
        r.put("id", id);
        r.put("error", err);
        return r;
    }

    private static String textArg(JsonNode args, String field) {
        JsonNode node = args.get(field);
        if (node == null || node.isNull()) return null;
        if (!node.isTextual()) throw new IllegalArgumentException(field + " deve ser texto.");
        return node.asText();
    }

    private static BigDecimal decArg(JsonNode args, String field) {
        JsonNode node = args.get(field);
        if (node == null || node.isNull()) return null;
        if (node.isNumber()) return node.decimalValue();
        if (node.isTextual()) {
            String s = node.asText().trim().replace(",", ".");
            if (s.isEmpty()) return null;
            try {
                return new BigDecimal(s);
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException(field + " deve ser um numero valido.");
            }
        }
        throw new IllegalArgumentException(field + " deve ser numerico.");
    }

    private static Integer intArg(JsonNode args, String field) {
        JsonNode node = args.get(field);
        if (node == null || node.isNull()) return null;
        if (node.isIntegralNumber() && node.canConvertToInt()) return node.asInt();
        if (node.isTextual() && !node.asText().isBlank()) {
            try {
                return Integer.parseInt(node.asText().trim());
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException(field + " deve ser um numero inteiro.");
            }
        }
        throw new IllegalArgumentException(field + " deve ser inteiro.");
    }

    private static Boolean boolArg(JsonNode args, String field) {
        JsonNode node = args.get(field);
        if (node == null || node.isNull()) return null;
        if (node.isBoolean()) return node.asBoolean();
        if (node.isTextual()) {
            String s = node.asText().trim().toLowerCase(Locale.ROOT);
            if ("true".equals(s)) return true;
            if ("false".equals(s)) return false;
        }
        throw new IllegalArgumentException(field + " deve ser booleano.");
    }

    private static List<Map<String, Object>> criarDefinicoesFerramentas() {
        return List.of(
                tool("resumo_financeiro",
                        "Consulta patrimonio atual (saldo em contas, faturas abertas, limite livre, investimentos), totais do mes, limites por categoria, metas, previstos e projecao de fim de mes.",
                        schema(Map.of(
                                "periodo", prop("string", "Mes no formato AAAA-MM (opcional; padrao = mes atual).")
                        ), List.of()),
                        annotations(true, false, true, false)),

                tool("simular_compra",
                        "Simula o impacto de uma compra ANTES de gastar: verifica limite da categoria, limite livre do cartao (pelo valor total), projecao do saldo no fim do mes (pela parcela), metas ativas e retorna parecer objetivo e alertas.",
                        schema(Map.of(
                                "valor", prop("number", "Valor total da compra em reais (BRL), maior que zero e ate 2 casas decimais."),
                                "descricao", prop("string", "O que o usuario pretende comprar ou estabelecimento (ex.: Tenis Nike, Mercado)."),
                                "categoria", prop("string", "Categoria opcional (ex.: Alimentacao, Transporte, Lazer). Se omitida, a IA categoriza automaticamente."),
                                "parcelas", prop("integer", "Numero de parcelas de 1 a 48 (padrao 1)."),
                                "formaPagamento", propEnum("string", "CARTAO ou CONTA (padrao: CARTAO se parcelas > 1, senao CONTA).", List.of("CARTAO", "CONTA")),
                                "periodo", prop("string", "Mes AAAA-MM da simulacao (opcional; padrao = mes atual).")
                        ), List.of("valor", "descricao")),
                        annotations(true, false, true, false)),

                tool("listar_movimentacoes",
                        "Lista entradas e despesas filtradas por periodo, tipo, categoria ou busca textual.",
                        schema(Map.of(
                                "inicio", prop("string", "Data inicial AAAA-MM-DD (opcional)."),
                                "fim", prop("string", "Data final AAAA-MM-DD (opcional)."),
                                "periodo", prop("string", "Mes AAAA-MM caso inicio/fim sejam omitidos (padrao = mes atual)."),
                                "tipo", propEnum("string", "Filtrar por TODOS, ENTRADA ou SAIDA.", List.of("TODOS", "ENTRADA", "SAIDA")),
                                "categoria", prop("string", "Nome exato da categoria (opcional)."),
                                "busca", prop("string", "Termo de busca na descricao, categoria ou conta (opcional)."),
                                "limite", prop("integer", "Maximo de itens retornados de 1 a 100 (padrao 50).")
                        ), List.of()),
                        annotations(true, false, true, false)),

                tool("novidades_lancamentos",
                        "Consulta novos lancamentos gravados desde a ultima leitura confirmada (ou desde ultimasHoras/desde), alem de categorias com >= 80% do limite e status de sincronizacao dos bancos. Somente leitura.",
                        schema(Map.of(
                                "desde", prop("string", "Data/hora ISO-8601 opcional para sobrepor o cursor salvo."),
                                "ultimasHoras", prop("integer", "Janela em horas (1 a 720) se quiser consultar periodo relativo em vez do cursor salvo."),
                                "limite", prop("integer", "Maximo de lancamentos exibidos de 1 a 100 (padrao 30).")
                        ), List.of()),
                        annotations(true, false, true, false)),

                tool("confirmar_leitura_novidades",
                        "Atualiza o cursor persistente de novidades apos o Muse ler ou avisar o usuario no WhatsApp.",
                        schema(Map.of(
                                "ate", prop("string", "Timestamp ISO-8601 retornado em agora de novidades_lancamentos (padrao = agora).")
                        ), List.of()),
                        annotations(false, false, true, false)),

                tool("sincronizar_bancos",
                        "Sincroniza os bancos conectados pelo Meu Pluggy (Open Finance). Quando apenasDesatualizados=true (padrao), pula bancos atualizados nas ultimas 6 horas.",
                        schema(Map.of(
                                "apenasDesatualizados", prop("boolean", "Se true (padrao), evita ressincronizar bancos atualizados ha menos de 6 horas.")
                        ), List.of()),
                        annotations(false, false, true, true)),

                tool("registrar_lancamento",
                        "Registra uma nova entrada ou despesa no Clareza com categorizacao automatica pela IA se categoria nao for informada. Confirme com o usuario antes de gravar e envie chaveIdempotencia para evitar duplicidade.",
                        schema(Map.of(
                                "descricao", prop("string", "Descricao do gasto ou entrada (ate 100 caracteres)."),
                                "valor", prop("number", "Valor positivo em BRL com ate 2 casas decimais."),
                                "tipo", propEnum("string", "SAIDA (padrao) ou ENTRADA.", List.of("SAIDA", "ENTRADA")),
                                "data", prop("string", "Data AAAA-MM-DD (padrao = hoje)."),
                                "categoria", prop("string", "Categoria opcional; se omitida, IA classifica."),
                                "conta", prop("string", "Conta ou cartao opcional (ex.: Nubank)."),
                                "recorrente", prop("boolean", "Marcar como recorrente (padrao false)."),
                                "chaveIdempotencia", prop("string", "Identificador unico da mensagem/confirmacao (ate 80 chars) para evitar duplicar.")
                        ), List.of("descricao", "valor")),
                        annotations(false, false, false, false))
        );
    }

    private static Map<String, Object> tool(String name, String description, Map<String, Object> inputSchema,
                                            Map<String, Object> annotations) {
        Map<String, Object> t = new LinkedHashMap<>();
        t.put("name", name);
        t.put("description", description);
        t.put("inputSchema", inputSchema);
        t.put("annotations", annotations);
        return t;
    }

    private static Map<String, Object> schema(Map<String, Object> properties, List<String> required) {
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("type", "object");
        s.put("properties", properties);
        if (!required.isEmpty()) s.put("required", required);
        s.put("additionalProperties", false);
        return s;
    }

    private static Map<String, Object> prop(String type, String description) {
        return Map.of("type", type, "description", description);
    }

    private static Map<String, Object> propEnum(String type, String description, List<String> values) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("type", type);
        p.put("description", description);
        p.put("enum", values);
        return p;
    }

    private static Map<String, Object> annotations(boolean readOnly, boolean destructive, boolean idempotent, boolean openWorld) {
        Map<String, Object> a = new LinkedHashMap<>();
        a.put("readOnlyHint", readOnly);
        a.put("destructiveHint", destructive);
        a.put("idempotentHint", idempotent);
        a.put("openWorldHint", openWorld);
        return a;
    }
}
