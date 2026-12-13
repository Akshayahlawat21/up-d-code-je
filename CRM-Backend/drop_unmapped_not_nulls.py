import sys, os, types, asyncio
sys.path.insert(0, r'c:\goku\dakini crm\CRM-Backend')
backend_mod = types.ModuleType('backend')
backend_mod.__path__ = [r'c:\goku\dakini crm\CRM-Backend']
sys.modules['backend'] = backend_mod

from backend.app.data.session import get_session_factory
from sqlalchemy import text

async def drop_unmapped_not_nulls():
    factory = get_session_factory()
    async with factory() as session:
        statements = [
            "ALTER TABLE sales_targets ALTER COLUMN period DROP NOT NULL;",
            "ALTER TABLE lead_signals ALTER COLUMN organization_id DROP NOT NULL;",
            "ALTER TABLE user_deal_columns ALTER COLUMN pipeline_id DROP NOT NULL;",
            "ALTER TABLE campaign_responses ALTER COLUMN campaign_id DROP NOT NULL;",
            "ALTER TABLE lead_conversions ALTER COLUMN organization_id DROP NOT NULL;",
            "ALTER TABLE document_relations ALTER COLUMN entity_type DROP NOT NULL;",
            "ALTER TABLE document_relations ALTER COLUMN entity_id DROP NOT NULL;",
            "ALTER TABLE document_versions ALTER COLUMN file_path DROP NOT NULL;",
        ]
        for stmt in statements:
            print("Executing:", stmt)
            await session.execute(text(stmt))
        await session.commit()
        print("All 8 unmapped NOT NULL constraints dropped successfully!")

if __name__ == '__main__':
    asyncio.run(drop_unmapped_not_nulls())
