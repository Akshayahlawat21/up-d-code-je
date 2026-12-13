import uuid
import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from datetime import date

from backend.app.analytics.reports import (
    overview,
    revenue_trend,
    pipeline_by_stage,
    lead_sources,
    conversion_funnel,
)


@pytest.mark.asyncio
async def test_overview_with_campaign_and_product_filter():
    conn = MagicMock()
    result_mock = MagicMock()
    result_mock.scalar_one.return_value = 42

    mappings_mock = MagicMock()
    mappings_mock.one.return_value = {
        "count": 5, "value": 150000.0, "weighted_value": 75000.0
    }
    mappings_mock.__iter__.return_value = [
        {"count": 5, "value": 150000.0, "currency": "USD", "revenue": 50000.0}
    ]
    result_mock.mappings.return_value = mappings_mock
    conn.execute = AsyncMock(return_value=result_mock)

    with patch("backend.app.analytics.reports.get_columns", new_callable=AsyncMock) as mock_cols:
        mock_cols.return_value = {
            "id", "organization_id", "created_at", "stage", "amount", "status", "close_date", "currency"
        }
        with patch("backend.app.analytics.reports.table_exists", new_callable=AsyncMock) as mock_table:
            mock_table.return_value = False

            camp_id = uuid.uuid4()
            prod_id = uuid.uuid4()
            res = await overview(conn, "org-123", "month", campaign_id=camp_id, product_id=prod_id)

            assert res["total_leads"] == 42
            assert res["open_opportunities"] == 5
            assert res["open_pipeline_value"] == 150000.0
            assert conn.execute.called


@pytest.mark.asyncio
async def test_pipeline_by_stage_with_product_filter():
    conn = MagicMock()
    result_mock = MagicMock()
    result_mock.mappings.return_value = [
        {"stage": "Qualified", "opportunity_count": 3, "value": 90000.0, "weighted_value": 45000.0},
        {"stage": "Won", "opportunity_count": 2, "value": 60000.0, "weighted_value": 60000.0},
    ]
    conn.execute = AsyncMock(return_value=result_mock)

    with patch("backend.app.analytics.reports.get_columns", new_callable=AsyncMock) as mock_cols:
        mock_cols.return_value = {
            "id", "organization_id", "stage", "amount", "status", "opportunity_id"
        }
        prod_id = uuid.uuid4()
        res = await pipeline_by_stage(conn, "org-123", product_id=prod_id)

        assert len(res["data"]) == 2
        assert res["data"][0]["stage"] == "Qualified"
        assert res["data"][0]["opportunity_count"] == 3
        assert res["data"][0]["value"] == 90000.0
