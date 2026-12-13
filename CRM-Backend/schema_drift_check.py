import sys, os, types, asyncio
sys.path.insert(0, r'c:\goku\dakini crm\CRM-Backend')
backend_mod = types.ModuleType('backend')
backend_mod.__path__ = [r'c:\goku\dakini crm\CRM-Backend']
sys.modules['backend'] = backend_mod

# Import all models via models package
import backend.app.data.models

from backend.app.data.models.base import Base
from backend.app.data.session import get_session_factory
from sqlalchemy import text

async def check_schema_drift():
    factory = get_session_factory()
    async with factory() as session:
        query = text("""
            SELECT table_name, column_name, data_type 
            FROM information_schema.columns 
            WHERE table_schema = 'public'
        """)
        res = await session.execute(query)
        db_cols = {}
        for row in res.fetchall():
            tbl, col, dtype = row[0], row[1], row[2]
            if tbl not in db_cols:
                db_cols[tbl] = set()
            db_cols[tbl].add(col)
        
        missing = []
        for table_name, table in sorted(Base.metadata.tables.items()):
            if table_name not in db_cols:
                print(f"MISSING TABLE in DB: {table_name}")
                continue
            cols_in_db = db_cols[table_name]
            for col in table.columns:
                if col.name not in cols_in_db:
                    missing.append((table_name, col.name, str(col.type)))
                    print(f"MISSING COLUMN: {table_name}.{col.name} ({col.type})")
        
        print(f"\nTotal missing columns: {len(missing)}")

if __name__ == '__main__':
    asyncio.run(check_schema_drift())
