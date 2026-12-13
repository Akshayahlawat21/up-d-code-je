import sys, os, types, asyncio
sys.path.insert(0, r'c:\goku\dakini crm\CRM-Backend')
backend_mod = types.ModuleType('backend')
backend_mod.__path__ = [r'c:\goku\dakini crm\CRM-Backend']
sys.modules['backend'] = backend_mod

from backend.app.data.session import get_session_factory
from sqlalchemy import text

async def relax_legacy_not_nulls():
    factory = get_session_factory()
    async with factory() as session:
        statements = [
            "ALTER TABLE deals ALTER COLUMN title DROP NOT NULL;",
            "ALTER TABLE call_transcripts ALTER COLUMN transcript_text DROP NOT NULL;",
            "ALTER TABLE documents ALTER COLUMN title DROP NOT NULL;",
            "ALTER TABLE documents ALTER COLUMN file_path DROP NOT NULL;",
            "ALTER TABLE documents ALTER COLUMN file_type DROP NOT NULL;",
            "ALTER TABLE documents ALTER COLUMN file_size_bytes DROP NOT NULL;",
            "ALTER TABLE lead_signals ALTER COLUMN payload DROP NOT NULL;",
            # Also ensure title column in deals mirrors name or vice versa via trigger
            """
            CREATE OR REPLACE FUNCTION sync_deals_name_title() RETURNS TRIGGER AS $$
            BEGIN
                IF NEW.name IS NOT NULL AND NEW.title IS NULL THEN
                    NEW.title := NEW.name;
                ELSIF NEW.title IS NOT NULL AND NEW.name IS NULL THEN
                    NEW.name := NEW.title;
                END IF;
                RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;
            """,
            """
            DROP TRIGGER IF EXISTS trg_sync_deals_name_title ON deals;
            CREATE TRIGGER trg_sync_deals_name_title
            BEFORE INSERT OR UPDATE ON deals
            FOR EACH ROW EXECUTE FUNCTION sync_deals_name_title();
            """
        ]
        for stmt in statements:
            print("Executing:", stmt.strip()[:60], "...")
            await session.execute(text(stmt))
        await session.commit()
        print("All legacy NOT NULL constraints relaxed and deals trigger installed successfully!")

if __name__ == '__main__':
    asyncio.run(relax_legacy_not_nulls())
