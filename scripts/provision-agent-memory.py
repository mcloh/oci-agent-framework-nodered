#!/usr/bin/env python3
"""Provisiona AGENT_MEMORY e seus objetos; não altera usuários ou tabelas existentes."""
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
    password = required('AGENT_MEMORY_DB_PASSWORD')
    if not re.fullmatch(r'[A-Za-z0-9_#-]{16,128}', password):
        raise ValueError('Senha do schema deve ter 16 a 128 caracteres entre letras, dígitos, _, # e -')
    with oracledb.connect(user=required('ORACLE_ADMIN_USER'), password=required('ORACLE_ADMIN_PASSWORD'), **common) as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT COUNT(*) FROM DBA_USERS WHERE USERNAME = 'AGENT_MEMORY'")
            if cursor.fetchone()[0]:
                raise RuntimeError('O usuário AGENT_MEMORY já existe; nenhuma alteração foi feita')
            cursor.execute(f'CREATE USER AGENT_MEMORY IDENTIFIED BY "{password}"')
            cursor.execute('ALTER USER AGENT_MEMORY QUOTA 256M ON DATA')
            cursor.execute('GRANT CREATE SESSION, CREATE TABLE TO AGENT_MEMORY')
    root = Path(__file__).resolve().parent.parent
    with oracledb.connect(user='AGENT_MEMORY', password=password, **common) as connection:
        with connection.cursor() as cursor:
            for sql_file in ('oracle-agent-memory-schema.sql', 'oracle-agent-state-schema.sql'):
                source = '\n'.join(line for line in (root / 'sql' / sql_file).read_text().splitlines() if not line.lstrip().startswith('--'))
                for statement in source.split(';'):
                    if statement.strip():
                        cursor.execute(statement)
    print('Schema AGENT_MEMORY, tabelas e índice criados.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(f'Provisionamento interrompido: {type(error).__name__}. Verifique o estado dos objetos antes de repetir.', file=sys.stderr)
        sys.exit(1)
