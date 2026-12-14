"""
اختبارات pytest لمحرك الذكاء الاصطناعي المحلي (ai-engine/main.py) في مشروع Tars POS.
تعمل بمعزل كامل عن قاعدة البيانات عبر monkeypatch للتحقق من:
  - حساب هامش الربح ونسبة 30% واقتراح السعر المستهدف
  - توقعات إعادة الطلب (reorder_forecast)
  - رصد تجاوز نسبة المبيعات الآجلة 30% وفروقات إغلاق اليومية
  - حذف التوصيات غير المحلولة (is_resolved = false) قبل الإدراج وطباعة TARS_AI_OK
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

# ضمان إمكانية استيراد main.py سواء شُغّل pytest من جذر المشروع أو من ai-engine/
AI_ENGINE_DIR = Path(__file__).resolve().parent
if str(AI_ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(AI_ENGINE_DIR))

import main as ai_main


def _make_fake_query_runner(scenario: str):
    """يحاكي نتائج استعلامات PostgreSQL (run_psql_json_query) حسب سيناريو الاختبار."""

    def fake_query(_database_url: str, sql: str) -> list[dict[str, Any]]:
        normalized = " ".join(sql.split()).upper()

        if "FROM SYSTEM_SETTINGS" in normalized:
            return [
                {"key": "target_profit_margin_percent", "value": "30"},
                {"key": "max_credit_ratio", "value": "30"},
            ]

        if "LEFT JOIN WAREHOUSE_STOCK" in normalized:
            if scenario in ("low_margin_and_reorder", "reorder_only"):
                return [
                    {
                        "id": 1,
                        "sku": "OIL-5W30",
                        "name": "زيت محرك تخليقي 5W30",
                        "product_type": "oil",
                        "viscosity_grade": "5W-30",
                        "min_stock": 5.0,
                        "current_qty": 2.0,
                    }
                ]
            return []

        if "SELLING_PRICE - COST_PRICE" in normalized:
            if scenario == "low_margin_and_reorder":
                return [
                    {
                        "id": 1,
                        "sku": "OIL-5W30",
                        "name": "زيت محرك تخليقي 5W30",
                        "cost": 80.0,
                        "price": 100.0,
                        "margin_pct": 25.0,
                    }
                ]
            return []

        if "FROM DAILY_CLOSINGS" in normalized:
            if scenario == "anomalies":
                return [{"id": 7, "diff": -35.5, "closed_at": "2026-12-14 07:00:00"}]
            return []

        if "FROM SALES_INVOICES" in normalized:
            if scenario == "anomalies":
                return [{"total_sales": 1000.0, "total_credit": 450.0}]  # 45% > 30%
            return [{"total_sales": 1000.0, "total_credit": 200.0}]  # 20% <= 30%

        return []

    return fake_query


def test_profit_margin_30_percent_and_reorder_forecast(monkeypatch):
    saved_predictions: list[dict[str, Any]] = []

    monkeypatch.setattr(
        ai_main, "run_psql_json_query", _make_fake_query_runner("low_margin_and_reorder")
    )
    monkeypatch.setattr(
        ai_main,
        "upsert_prediction_via_psql",
        lambda db_url, insight_type, title, payload, product_id=None, confidence_score=90.0: saved_predictions.append(
            {
                "insight_type": insight_type,
                "title": title,
                "payload": payload,
                "product_id": product_id,
                "confidence_score": confidence_score,
            }
        ),
    )

    result = ai_main.analyze_database("postgresql://test:test@localhost/test", "full_analysis")

    assert result["success"] is True
    assert result["insightsCount"] == 2
    assert "TARS_AI_OK: generated=2" in result["summary"]

    # 1. التحقق من تنبيه إعادة الطلب (min_stock=5.0, current_qty=2.0 -> 5*2.5 - 2 = 10.5)
    reorder = [p for p in saved_predictions if p["insight_type"] == "reorder_forecast"]
    assert len(reorder) == 1
    assert reorder[0]["product_id"] == 1
    assert reorder[0]["payload"]["suggestedReorderQty"] == 10.5

    # 2. التحقق من تنبيه هامش الربح أقل من 30% (تكلفة 80 -> سعر مقترح لتحقيق 30% = 104.0)
    margin = [p for p in saved_predictions if p["insight_type"] == "margin_alert"]
    assert len(margin) == 1
    assert margin[0]["product_id"] == 1
    assert margin[0]["payload"]["targetMarginPercent"] == 30.0
    assert margin[0]["payload"]["suggestedSellingPrice"] == 104.0


def test_credit_ratio_above_30_and_daily_closing_anomaly(monkeypatch):
    saved_predictions: list[dict[str, Any]] = []

    monkeypatch.setattr(ai_main, "run_psql_json_query", _make_fake_query_runner("anomalies"))
    monkeypatch.setattr(
        ai_main,
        "upsert_prediction_via_psql",
        lambda db_url, insight_type, title, payload, product_id=None, confidence_score=90.0: saved_predictions.append(
            {
                "insight_type": insight_type,
                "title": title,
                "payload": payload,
                "product_id": product_id,
            }
        ),
    )

    result = ai_main.analyze_database("postgresql://test:test@localhost/test", "anomaly_detection")

    assert result["success"] is True
    types = {p["insight_type"] for p in saved_predictions}
    assert types == {"anomaly_detection", "credit_ratio_alert"}

    credit_alert = next(p for p in saved_predictions if p["insight_type"] == "credit_ratio_alert")
    assert credit_alert["payload"]["currentCreditRatioPercent"] == 45.0
    assert credit_alert["payload"]["maxAllowedRatioPercent"] == 30.0


def test_upsert_deletes_unresolved_before_insert(monkeypatch):
    executed_sqls: list[str] = []

    def fake_run(cmd, capture_output=True, text=True, check=False):
        executed_sqls.append(cmd[-1])
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(ai_main.subprocess, "run", fake_run)

    ai_main.upsert_prediction_via_psql(
        "postgresql://test:test@localhost/test",
        "margin_alert",
        "تنبيه هامش ربح",
        {"sku": "OIL-5W30"},
        product_id=1,
        confidence_score=95.0,
    )

    assert len(executed_sqls) == 1
    sql = executed_sqls[0]
    assert "DELETE FROM ai_insights_predictions" in sql
    assert "is_resolved = false" in sql
    assert "INSERT INTO ai_insights_predictions" in sql
    assert "COMMIT;" in sql


def test_cli_main_prints_tars_ai_ok_json(monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", "postgresql://test:test@localhost/test")
    monkeypatch.setattr(sys, "argv", ["main.py", "--task", "full_analysis"])
    monkeypatch.setattr(ai_main, "run_psql_json_query", _make_fake_query_runner("empty"))

    exit_code = ai_main.main()
    captured = capsys.readouterr()

    assert exit_code == 0
    parsed = json.loads(captured.out)
    assert parsed["success"] is True
    assert "TARS_AI_OK: generated=0" in parsed["summary"]
