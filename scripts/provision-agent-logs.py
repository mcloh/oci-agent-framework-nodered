#!/usr/bin/env python3
"""Provisiona AGENT_LOGS e seus objetos; não altera usuários ou tabelas existentes."""
import os
import re
import sys
from pathlib import Path
import oracledb


def required(name):
    value = os.environ.get(name)
    if not value:
        raise ValueError(f'Variável obrigatória ausente: {name}')
    return value


def main():
    wallet = required('ORACLE_WALLET_DIR')
    common = dict(dsn=required('ORACLE_CONNECT_STRING'), config_dir=wallet,
                  wallet_location=wallet, wallet_password=required('ORACLE_WALLET_PASSWORD'))
    password = required('AGENT_LOGS_DB_PASSWORD')
    if not re.fullmatch(r'[A-Za-z0-9_#-]{16,128}', password):
        raise ValueError('Senha do schema deve ter 16 a 128 caracteres entre letras, dígitos, _, # e -')
    with oracledb.connect(user=required('ORACLE_ADMIN_USER'), password=required('ORACLE_ADMIN_PASSWORD'), **common) as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM DBA_USERS WHERE USERNAME = 'AGENT_LOGS'")
            if cursor.fetchone()[0]:
                raise RuntimeError('O usuário AGENT_LOGS já existe; nenhuma alteração foi feita')
            cursor.execute(f'CREATE USER AGENT_LOGS IDENTIFIED BY "{password}"')
            cursor.execute('ALTER USER AGENT_LOGS QUOTA 256M ON DATA')
            cursor.execute('GRANT CREATE SESSION, CREATE TABLE, CREATE PROCEDURE TO AGENT_LOGS')
    root = Path(__file__).resolve().parent.parent
    with oracledb.connect(user='AGENT_LOGS', password=password, **common) as connection:
        with connection.cursor() as cursor:
            source = '\n'.join(line for line in (root / 'sql/oracle-agent-logs-schema.sql').read_text().splitlines() if not line.lstrip().startswith('--'))
            for statement in source.split(';'):
                if statement.strip():
                    cursor.execute(statement)
            cursor.execute((root / 'sql/oracle-agent-logs-function.sql').read_text())
            cursor.execute("SELECT status FROM user_objects WHERE object_name='GET_AGENT_LOGS' AND object_type='FUNCTION'")
            if cursor.fetchone() != ('VALID',):
                raise RuntimeError('Função criada, mas não compilou; consulte USER_ERRORS no schema')
    print('Schema AGENT_LOGS, tabela, índices e função criados.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Provisionamento interrompido: {type(error).__name__}. Verifique o estado dos objetos antes de repetir.', file=sys.stderr)
        sys.exit(1)
