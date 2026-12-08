package br.com.controle.despesas.muse;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.LocalDateTime;

/** Guarda o cursor persistente de leitura de integracoes externas (ex.: Meta Muse). */
@Entity
@Table(name = "estado_integracao")
public class EstadoIntegracao {

    @Id
    @Column(length = 60)
    private String chave;

    @Column(name = "ultimo_cursor")
    private LocalDateTime ultimoCursor;

    @Column(name = "atualizado_em", nullable = false)
    private LocalDateTime atualizadoEm;

    protected EstadoIntegracao() {}

    public EstadoIntegracao(String chave, LocalDateTime ultimoCursor, LocalDateTime atualizadoEm) {
        this.chave = chave;
        this.ultimoCursor = ultimoCursor;
        this.atualizadoEm = atualizadoEm;
    }

    public String getChave() { return chave; }
    public LocalDateTime getUltimoCursor() { return ultimoCursor; }
    public void setUltimoCursor(LocalDateTime ultimoCursor) { this.ultimoCursor = ultimoCursor; }
    public LocalDateTime getAtualizadoEm() { return atualizadoEm; }
    public void setAtualizadoEm(LocalDateTime atualizadoEm) { this.atualizadoEm = atualizadoEm; }
}
