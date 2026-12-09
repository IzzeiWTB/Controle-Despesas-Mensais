package br.com.controle.despesas;

import org.springframework.data.jpa.repository.JpaRepository;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MovimentacaoRepository extends JpaRepository<Movimentacao, UUID> {
    List<Movimentacao> findByDataBetweenOrderByDataDesc(LocalDate inicio, LocalDate fim);
    List<Movimentacao> findByRecorrenteTrueAndDataBetweenOrderByDataAsc(LocalDate inicio, LocalDate fim);
    boolean existsByIdExterno(String idExterno);
    Optional<Movimentacao> findByIdExterno(String idExterno);
    List<Movimentacao> findByCriadoEmAfterOrderByCriadoEmDesc(LocalDateTime desde);
    long countByCriadoEmAfter(LocalDateTime desde);
    List<Movimentacao> findByDataAndIdExternoIsNull(LocalDate data);
    boolean existsByRecorrenciaOrigemId(UUID recorrenciaOrigemId);

    List<Movimentacao> findByIdExternoStartingWith(String prefixo);
    List<Movimentacao> findByIdExternoIn(java.util.Collection<String> idsExternos);
    List<Movimentacao> findByIdExternoIsNullAndDescricaoIn(java.util.Collection<String> descricoes);
    List<Movimentacao> findByIdExternoIsNullAndConta(String conta);
    List<Movimentacao> findByTipoOrderByDataDesc(String tipo);
    List<Movimentacao> findByTipoAndDataBetweenOrderByDataDesc(String tipo, LocalDate inicio, LocalDate fim);

    @org.springframework.data.jpa.repository.Query("select m from Movimentacao m where m.tipo = 'SAIDA' and (m.data > :hoje or m.status = 'PENDING') order by m.data asc")
    List<Movimentacao> buscarDespesasFuturasOuPendentes(@org.springframework.data.repository.query.Param("hoje") LocalDate hoje);
}
