alter table conta_conectada add column limite_disponivel numeric(38,2);
alter table conta_conectada add column fechamento_fatura date;
alter table conta_conectada add column vencimento_fatura date;
alter table conta_conectada add column rotulo_conta varchar(60);
