#!/usr/bin/env python3
"""
Tars POS (تَرس POS) — محرك الذكاء الاصطناعي والتحليلات التنبؤية المحلي
يُستدعى مباشرة من نواة Rust عبر الأمر run_local_ai_engine
المهام المدعومة:
  - full_analysis      : تحليل شامل للمخزون وهوامش الربح (30%) والمديونيات
  - reorder_forecast   : توقعات إعادة طلب قطع الغيار والزيوت منخفضة المخزون
  - margin_audit       : رصد الأصناف ذات هامش الربح الأقل من target_profit_margin_percent
  - anomaly_detection  : رصد فروقات إغلاق اليومية وتجاوز سقف المبيعات الآجلة (30%)
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any


def load_dotenv_file(dotenv_path: Path) -> None:
    if not dotenv_path.exists():
        return
    for raw_line in dotenv_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        os.environ.setdefault(key, val)


def run_psql_json_query(database_url: str, sql: str) -> list[dict[str, Any]]:
    """تنفيذ استعلام SQL وإرجاع النتائج كقائمة JSON باستخدام عميل psql المحلي بدون الاعتماد على حزم خارجية."""
    wrapped_sql = f"SELECT COALESCE(json_agg(t), '[]'::json) FROM ({sql}) t;"
    cmd = ["psql", database_url, "-X", "-q", "-t", "-A", "-c", wrapped_sql]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "فشل تنفيذ استعلام psql")
    out = proc.stdout.strip()
    return json.loads(out) if out else []


def save_insight_via_psql(
    database_url: str,
    insight_type: str,
    title: str,
    payload: dict[str, Any],
    product_id: int | None = None,
) -> None:
    payload_json = json.dumps(payload, ensure_ascii=False).replace("'", "''")
    title_safe = title.replace("'", "''")
    type_safe = insight_type.replace("'", "''")
    prod_val = str(int(product_id)) if product_id is not None else "NULL"
    sql = (
        "INSERT INTO ai_insights_predictions (insight_type, product_id, title, payload, confidence_score) "
        f"VALUES ('{type_safe}', {prod_val}, '{title_safe}', '{payload_json}'::jsonb, 90.00);"
    )
    subprocess.run(
        ["psql", database_url, "-X", "-q", "-c", sql],
        capture_output=True,
        text=True,
        check=False,
    )


def analyze_database(database_url: str, task: str) -> dict[str, Any]:
    recommendations: list[dict[str, Any]] = []

    # جلب إعدادات النسب المعيارية (افتراضياً 30%)
    settings_rows = run_psql_json_query(
        database_url,
        "SELECT key, value FROM system_settings WHERE key IN ('target_profit_margin_percent', 'max_credit_ratio')",
    )
    settings = {row["key"]: row["value"] for row in settings_rows}
    target_margin = float(settings.get("target_profit_margin_percent", "30") or 30.0)
    max_credit_ratio = float(settings.get("max_credit_ratio", "30") or 30.0)

    # 1. توقعات إعادة الطلب لقطع الغيار والزيوت (Reorder Forecast)
    if task in ("full_analysis", "reorder_forecast"):
        low_stock_rows = run_psql_json_query(
            database_url,
            """
            SELECT p.id, p.sku, p.name, p.product_type::text AS product_type,
                   p.viscosity_grade, p.min_stock_alert::float8 AS min_stock,
                   COALESCE(SUM(ws.quantity), 0)::float8 AS current_qty
            FROM products p
            LEFT JOIN warehouse_stock ws ON ws.product_id = p.id
            WHERE p.is_active = true
            GROUP BY p.id
            HAVING COALESCE(SUM(ws.quantity), 0) <= p.min_stock_alert
            ORDER BY COALESCE(SUM(ws.quantity), 0) ASC
            LIMIT 25
            """,
        )
        for item in low_stock_rows:
            suggested_order = max(round((item["min_stock"] * 2.5) - item["current_qty"], 2), 5.0)
            rec = {
                "type": "reorder_forecast",
                "severity": "high" if item["current_qty"] <= 0 else "medium",
                "productId": item["id"],
                "sku": item["sku"],
                "productName": item["name"],
                "currentQty": item["current_qty"],
                "minStockAlert": item["min_stock"],
                "suggestedReorderQty": suggested_order,
                "message": (
                    f"الصنف '{item['name']}' وصل إلى ({item['current_qty']}) وهو دون حد التنبيه "
                    f"({item['min_stock']}). يُوصى بطلب كمية ({suggested_order})."
                ),
            }
            recommendations.append(rec)
            save_insight_via_psql(
                database_url,
                "reorder_forecast",
                f"تنبيه إعادة طلب: {item['name']}",
                rec,
                product_id=item["id"],
            )

    # 2. تدقيق هامش الربح مقارنة بنسبة 30% (Margin Audit)
    if task in ("full_analysis", "margin_audit"):
        margin_rows = run_psql_json_query(
            database_url,
            f"""
            SELECT id, sku, name, cost_price::float8 AS cost, selling_price::float8 AS price,
                   ROUND((((selling_price - cost_price) / NULLIF(cost_price, 0)) * 100)::numeric, 2)::float8 AS margin_pct
            FROM products
            WHERE is_active = true
              AND cost_price > 0
              AND (((selling_price - cost_price) / cost_price) * 100) < {target_margin}
            ORDER BY margin_pct ASC
            LIMIT 25
            """,
        )
        for item in margin_rows:
            target_price = round(item["cost"] * (1.0 + target_margin / 100.0), 2)
            rec = {
                "type": "margin_alert",
                "severity": "critical" if item["margin_pct"] < 0 else "warning",
                "productId": item["id"],
                "sku": item["sku"],
                "productName": item["name"],
                "currentMarginPercent": item["margin_pct"],
                "targetMarginPercent": target_margin,
                "suggestedSellingPrice": target_price,
                "message": (
                    f"هامش ربح '{item['name']}' هو {item['margin_pct']}% (أقل من المستهدف {target_margin}%). "
                    f"السعر المقترح لتحقيق الهامش: {target_price}."
                ),
            }
            recommendations.append(rec)

    # 3. رصد الشذوذ في إغلاق اليومية أو ارتفاع نسبة المبيعات الآجلة عن 30%
    if task in ("full_analysis", "anomaly_detection"):
        closing_anomalies = run_psql_json_query(
            database_url,
            """
            SELECT id, cash_difference::float8 AS diff, closed_at::text AS closed_at
            FROM daily_closings
            WHERE status = 'closed' AND ABS(COALESCE(cash_difference, 0)) > 0.01
            ORDER BY id DESC
            LIMIT 10
            """,
        )
        for row in closing_anomalies:
            recommendations.append(
                {
                    "type": "anomaly_detection",
                    "severity": "high",
                    "dailyClosingId": row["id"],
                    "cashDifference": row["diff"],
                    "message": f"تم رصد فرق نقدي في درج الكاش بقيمة ({row['diff']}) في إغلاق الوردية رقم #{row['id']}.",
                }
            )

        credit_stats = run_psql_json_query(
            database_url,
            """
            SELECT COALESCE(SUM(total_amount), 0)::float8 AS total_sales,
                   COALESCE(SUM(remaining_amount), 0)::float8 AS total_credit
            FROM sales_invoices
            WHERE status != 'cancelled'
            """,
        )
        if credit_stats and credit_stats[0]["total_sales"] > 0:
            total_sales = credit_stats[0]["total_sales"]
            total_credit = credit_stats[0]["total_credit"]
            ratio = round((total_credit / total_sales) * 100.0, 2)
            if ratio > max_credit_ratio:
                recommendations.append(
                    {
                        "type": "credit_ratio_alert",
                        "severity": "high",
                        "currentCreditRatioPercent": ratio,
                        "maxAllowedRatioPercent": max_credit_ratio,
                        "message": (
                            f"إجمالي نسبة المبيعات الآجلة الحالية ({ratio}%) يتجاوز سقف الأمان "
                            f"المحدد في النظام ({max_credit_ratio}%)."
                        ),
                    }
                )

    return {
        "success": True,
        "task": task,
        "insightsCount": len(recommendations),
        "summary": (
            f"اكتمل التحليل الذكي لمشروع Tars POS (المهمة: {task}) — "
            f"تم استخراج {len(recommendations)} توصية/تنبيه استناداً لمعيار الربح والائتمان ({target_margin}%)."
        ),
        "recommendations": recommendations,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Tars POS Local AI Engine")
    parser.add_argument(
        "--task",
        default="full_analysis",
        choices=["full_analysis", "reorder_forecast", "margin_audit", "anomaly_detection"],
    )
    args = parser.parse_args()

    project_root = Path(__file__).resolve().parent.parent
    load_dotenv_file(project_root / ".env")
    database_url = os.environ.get("DATABASE_URL", "")

    if not database_url:
        result = {
            "success": True,
            "task": args.task,
            "insightsCount": 0,
            "summary": "محرك الذكاء الاصطناعي المحلي جاهز (في انتظار ضبط DATABASE_URL في ملف .env).",
            "recommendations": [],
        }
        print(json.dumps(result, ensure_ascii=False))
        return 0

    try:
        result = analyze_database(database_url, args.task)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as exc:
        fallback = {
            "success": False,
            "task": args.task,
            "insightsCount": 0,
            "summary": f"تعذر إكمال التحليل من قاعدة البيانات: {exc}",
            "recommendations": [],
        }
        print(json.dumps(fallback, ensure_ascii=False))
        return 0


if __name__ == "__main__":
    sys.exit(main())
