#!/usr/bin/env python3
"""Registra endpoints ORDS sem publicá-los. Execute como RAG_OWNER.

A conexão e a credencial são obtidas exclusivamente do ambiente; consulte
README e docs/oracle-rag.md. Requer python-oracledb em modo thin.
"""
import os
from pathlib import Path
import sys

try:
    import oracledb
except ImportError:
    sys.exit('Instale python-oracledb no seu ambiente Python.')


def required(name):
    value = os.environ.get(name)
    if not value:
        raise ValueError(f'Variável obrigatória ausente: {name}')
    return value


def main():
    user = required('RAG_DB_USER')
    if user.upper() != 'RAG_OWNER':
        raise ValueError('A instalação dos handlers deve ser executada como RAG_OWNER.')
    kwargs = dict(user=user, password=required('RAG_DB_PASSWORD'), dsn=required('RAG_DB_DSN'))
    if os.environ.get('RAG_WALLET_DIR'):
        kwargs.update(config_dir=os.environ['RAG_WALLET_DIR'], wallet_location=os.environ['RAG_WALLET_DIR'], wallet_password=required('RAG_WALLET_PASSWORD'))
    source = (Path(__file__).resolve().parent.parent / 'sql' / 'oracle-rag-rest.sql').read_text(encoding='utf-8')
    with oracledb.connect(**kwargs) as con:
        with con.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM USER_ORDS_MODULES WHERE NAME = 'rag.agent.v1'")
            if cur.fetchone()[0]:
                raise RuntimeError('O módulo ORDS já existe; nenhuma alteração foi feita.')
            cur.execute("BEGIN ORDS.DEFINE_MODULE(p_module_name=>'rag.agent.v1', p_base_path=>'/rag/v1/', p_status=>'NOT_PUBLISHED'); END;")
            for operation in ('ingest', 'search'):
                handler = source.replace(':operation', "'" + operation + "'")
                cur.execute("""BEGIN
                  ORDS.DEFINE_TEMPLATE(p_module_name=>'rag.agent.v1', p_pattern=>:pattern);
                  ORDS.DEFINE_HANDLER(p_module_name=>'rag.agent.v1', p_pattern=>:pattern,
                    p_method=>'POST', p_source_type=>ORDS.source_type_plsql, p_source=>:source);
                  ORDS.DEFINE_PARAMETER(p_module_name=>'rag.agent.v1', p_pattern=>:pattern,
                    p_method=>'POST', p_name=>'X-API-Key', p_bind_variable_name=>'app_token',
                    p_source_type=>'HEADER', p_param_type=>'STRING', p_access_method=>'IN');
                END;""", pattern=operation, source=handler)
            con.commit()
    print('Módulo criado como NOT_PUBLISHED. Revise a autenticação antes de publicar.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Não imprimir detalhes do driver, que podem incluir informações de conexão.
        print(f'Falha ao registrar ORDS: {type(error).__name__}', file=sys.stderr)
        sys.exit(1)
