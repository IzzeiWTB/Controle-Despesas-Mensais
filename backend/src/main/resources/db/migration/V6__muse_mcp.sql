alter table movimentacao add column criado_em timestamp(6);
create index idx_movimentacao_criado_em on movimentacao (criado_em);

create table estado_integracao (
    chave varchar(60) not null,
    ultimo_cursor timestamp(6),
    atualizado_em timestamp(6) not null,
    primary key (chave)
);
