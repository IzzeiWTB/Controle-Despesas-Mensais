alter table movimentacao add column status varchar(20);
create index idx_movimentacao_status on movimentacao (status);
