# Meta Muse AI no WhatsApp (Conector MCP)

O **Clareza** expõe um servidor **MCP (Model Context Protocol)** stateless via Streamable HTTP em `/api/mcp` para trabalhar em tempo real junto com o **Meta Muse** (`muse.ai`) no WhatsApp.

## 1. Configurar a chave no Render

Para isolar permissões, o conector MCP **não** usa a sua `APP_API_KEY` principal e **não** expõe ferramentas de exclusão ou edição de lançamentos antigos.

1. Gere uma senha longa e exclusiva (diferente da `APP_API_KEY`).
2. No painel do **Render** (*Environment*), adicione a variável:
   - `MUSE_API_KEY` = *(sua nova chave exclusiva para o Muse)*
3. Salve e aguarde o deploy reiniciar. Nunca cole essa chave diretamente no chat do WhatsApp nem a envie em capturas de tela.

## 2. Conectar o Clareza ao Meta Muse

1. Abra o **Clareza** (web ou Android) e toque em **✦ Muse AI (WhatsApp)** no card *Clareza em Foco*.
2. Confira se o status aparece como **Conector MCP ativo**.
3. Toque em **Copiar prompt de conexão** e envie no chat com o **Meta Muse** (no WhatsApp ou `muse.ai`):
   - Endpoint: `https://controle-despesas-mensais.onrender.com/api/mcp`
   - Transporte: `Streamable HTTP`
   - Autenticação: cabeçalho `Authorization: Bearer <MUSE_API_KEY>` preenchido exclusivamente pelo **cofre seguro de credenciais (Secure Credentials Store)** do Muse.

## 3. Ativar avisos automáticos no WhatsApp

O Meta Muse consumidor não recebe webhooks externos abertos para disparo instantâneo pelo servidor. Em vez disso, ele executa **tarefas agendadas** diretamente no seu chat do WhatsApp:

1. No mesmo diálogo **Muse AI no WhatsApp** do Clareza, toque em **Copiar prompt de avisos**.
2. Envie o prompt no chat do Muse para criar a rotina periódica (ex.: `09:00` e `20:00`).
3. O Muse executará: `sincronizar_bancos` → `novidades_lancamentos` (usando um cursor persistente no banco do Clareza) → só envia mensagem no WhatsApp quando houver novidades, categoria em `>= 80%` do limite ou erro de sincronização → confirma a leitura via `confirmar_leitura_novidades`.

> Lançamentos antigos que já existiam antes da migração `V6` não possuem `criado_em`, evitando uma enxurrada de avisos na primeira verificação.

## 4. Consultar antes de comprar e registrar gastos

- **Simulação em tempo real:** pergunte no WhatsApp antes de gastar:
  > *"Quero comprar um tênis de R$ 450 em 3x no cartão, cabe no orçamento?"*
  O Muse chama `simular_compra` e verifica limite livre nos cartões (pelo valor total), teto da categoria no mês (pela parcela), projeção de saldo no fim do mês e metas ativas.
- **Registrar novo gasto pelo WhatsApp:** peça ao Muse para lançar após confirmar valor, descrição e conta. A IA categoriza automaticamente se você não informar a categoria, e uma `chaveIdempotencia` impede duplicação.

## 5. Ferramentas MCP disponíveis (`/api/mcp`)

| Ferramenta | Tipo | Descrição |
| --- | --- | --- |
| `resumo_financeiro` | Somente leitura | Patrimônio atual, totais do mês, limites por categoria, metas e previstos. |
| `simular_compra` | Somente leitura | Analisa impacto da compra (à vista ou parcelada) no limite, saldo projetado e metas. |
| `listar_movimentacoes` | Somente leitura | Lista movimentações filtradas por período, tipo, categoria ou busca textual. |
| `novidades_lancamentos` | Somente leitura | Lista lançamentos criados após o último cursor + categorias em alerta (`>= 80%`). |
| `confirmar_leitura_novidades` | Idempotente | Atualiza o cursor persistente após o Muse notificar o usuário. |
| `sincronizar_bancos` | Externa | Aciona `sincronizarTodos` no Meu Pluggy (pula bancos atualizados há < 6 h por padrão). |
| `registrar_lancamento` | Escrita aditiva | Cria novo lançamento com categorização automática e proteção contra duplicidade. |

## Segurança e limitações conhecidas

- **Isolamento de chaves:** `APP_API_KEY` não autentica `/api/mcp`, e `MUSE_API_KEY` não autentica `/api/movimentacoes` nem demais rotas da interface. Sem `MUSE_API_KEY` no servidor, `/api/mcp` responde HTTP `503`.
- **Sem exclusão ou edição:** nenhuma ferramenta MCP apaga ou altera lançamentos já existentes.
- **Atualização bancária (Meu Pluggy):** o Meu Pluggy atualiza os dados dos bancos aproximadamente uma vez a cada 24 h; lançamentos manuais ou importados via OFX/CSV aparecem imediatamente.
- **Cold start no Render:** no plano gratuito, após inatividade, a primeira requisição pode levar de 30 a 60 segundos para acordar o servidor.
- **Estado de validação:** endpoint MCP, autenticação isolada, cursor persistente, simulação e registro foram verificados em testes automatizados locais com H2 e relógio fixo; ainda **não** verificado ao vivo com a conta real do Meta Muse no WhatsApp do titular.
