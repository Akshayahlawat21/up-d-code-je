import sys, os, types, asyncio
sys.path.insert(0, r'c:\goku\dakini crm\CRM-Backend')
backend_mod = types.ModuleType('backend')
backend_mod.__path__ = [r'c:\goku\dakini crm\CRM-Backend']
sys.modules['backend'] = backend_mod

import backend.app.data.models
from backend.app.data.models.base import Base
from backend.app.data.session import get_session_factory
from sqlalchemy import text

# Mapping of SQLAlchemy types to PostgreSQL DDL types
def get_pg_type(col):
    col_type_str = str(col.type).upper()
    if "UUID" in col_type_str or "CHAR(32)" in col_type_str:
        return "UUID"
    if "DATETIME" in col_type_str or "TIMESTAMP" in col_type_str:
        return "TIMESTAMPTZ"
    if "JSON" in col_type_str:
        return "JSONB"
    if "BOOLEAN" in col_type_str:
        return "BOOLEAN DEFAULT TRUE"
    if "NUMERIC" in col_type_str or "DECIMAL" in col_type_str:
        return col_type_str + " DEFAULT 0.00"
    if "INTEGER" in col_type_str or "INT" in col_type_str:
        return "INTEGER DEFAULT 0"
    if "BIGINT" in col_type_str:
        return "BIGINT DEFAULT 0"
    if "DATE" in col_type_str:
        return "DATE"
    if "VARCHAR" in col_type_str:
        return col_type_str
    if "TEXT" in col_type_str:
        return "TEXT"
    return str(col.type)

async def sync_all_missing_columns():
    factory = get_session_factory()
    async with factory() as session:
        # 1. Fetch current public columns
        res = await session.execute(text("""
            SELECT table_name, column_name 
            FROM information_schema.columns 
            WHERE table_schema = 'public'
        """))
        db_cols = {}
        for row in res.fetchall():
            tbl, col = row[0], row[1]
            if tbl not in db_cols:
                db_cols[tbl] = set()
            db_cols[tbl].add(col)

        # 2. Find missing columns and generate ALTER statements
        alter_statements = []
        for table_name, table in sorted(Base.metadata.tables.items()):
            if table_name not in db_cols:
                continue
            cols_in_db = db_cols[table_name]
            for col in table.columns:
                if col.name not in cols_in_db:
                    pg_type = get_pg_type(col)
                    sql = f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS {col.name} {pg_type};"
                    alter_statements.append((table_name, col.name, sql))

        print(f"Applying {len(alter_statements)} missing column migrations...")
        for tbl, col, sql in alter_statements:
            print(f"Executing: {sql}")
            await session.execute(text(sql))
        
        await session.commit()
        print("All migrations committed successfully!")

if __name__ == '__main__':
    asyncio.run(sync_all_missing_columns())
