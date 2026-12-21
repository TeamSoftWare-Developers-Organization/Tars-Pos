#!/usr/bin/env python3
"""
Tars POS (تَرس POS) — محرك الذكاء الاصطناعي والتحليلات التنبؤية المحلي (بدون API خارجي)
يُستدعى مباشرة من نواة Rust عبر الأمر run_ai_engine
المزايا:
  - قراءة بيانات المبيعات والمخزون والإعدادات من PostgreSQL (tars_pos_db)
  - تطبيق منطق نسبة 30% (هامش الربح المستهدف، سقف المبيعات الآجلة، وتوقعات إعادة الطلب)
  - حذف التوصيات غير المحلولة (is_resolved = false) القديمة لنفس النوع/الصنف لمنع التكرار
  - حفظ التوصيات المحدّثة في جدول ai_insights_predictions
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

# فرض ترميز UTF-8 على stdout/stderr داخل النسخة التنفيذية على Windows لمنع أخطاء cp1252 مع العربية
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def resolve_psql_bin() -> str:
    """البحث عن ملف psql المدمج داخل حزمة Tars POS قبل الرجوع إلى PATH النظام."""
    exe_name = "psql.exe" if os.name == "nt" else "psql"

    explicit = os.environ.get("TARS_PSQL_PATH", "").strip()
    if explicit and Path(explicit).is_file():
        return explicit

    pg_bin_dir = os.environ.get("PG_BIN_DIR", "").strip()
    if pg_bin_dir:
        candidate = Path(pg_bin_dir) / exe_name
        if candidate.is_file():
            return str(candidate)

    # البحث النسبي انطلاقاً من موقع الملف التنفيذي (PyInstaller) أو السكربت
    search_bases: list[Path] = []
    if getattr(sys, "frozen", False):
        exe_dir = Path(sys.executable).resolve().parent
        search_bases.extend([exe_dir, exe_dir.parent, exe_dir.parent.parent, exe_dir.parent.parent.parent])
    script_dir = Path(__file__).resolve().parent
    search_bases.extend([script_dir, script_dir.parent, Path.cwd()])

    for base in search_bases:
        for rel in (
            Path("pg-runtime/pgsql/bin") / exe_name,
            Path("_up_/pg-runtime/pgsql/bin") / exe_name,
            Path("pgsql/bin") / exe_name,
        ):
            candidate = base / rel
            if candidate.is_file():
                return str(candidate)

    return exe_name


def _subprocess_kwargs() -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "capture_output": True,
        "text": True,
        "encoding": "utf-8",
        "errors": "replace",
        "check": False,
    }
    if os.name == "nt":
        kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
    return kwargs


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
    """تنفيذ استعلام SQL وإرجاع النتائج كقائمة JSON باستخدام عميل psql المحلي."""
    wrapped_sql = f"SELECT COALESCE(json_agg(t), '[]'::json) FROM ({sql}) t;"
    cmd = [resolve_psql_bin(), database_url, "-X", "-q", "-t", "-A", "-c", wrapped_sql]
    proc = subprocess.run(cmd, **_subprocess_kwargs())
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "فشل تنفيذ استعلام psql")
    out = proc.stdout.strip()
    return json.loads(out) if out else []


def upsert_prediction_via_psql(
    database_url: str,
    insight_type: str,
    title: str,
    payload: dict[str, Any],
    product_id: int | None = None,
    confidence_score: float = 90.0,
) -> None:
    """
    حذف التوصية غير المحلولة (is_resolved = false) القديمة لنفس النوع/الصنف
    ثم إدراج التوصية المحدّثة في ai_insights_predictions لمنع التكرار.
    """
    payload_json = json.dumps(payload, ensure_ascii=False).replace("'", "''")
    title_safe = title.replace("'", "''")
    type_safe = insight_type.replace("'", "''")

    if product_id is not None:
        prod_int = int(product_id)
        delete_where = (
            f"insight_type = '{type_safe}' AND product_id = {prod_int} AND is_resolved = false"
        )
        prod_val = str(prod_int)
    else:
        delete_where = (
            f"insight_type = '{type_safe}' AND product_id IS NULL AND is_resolved = false"
        )
        prod_val = "NULL"

    sql = (
        "BEGIN; "
        f"DELETE FROM ai_insights_predictions WHERE {delete_where}; "
        "INSERT INTO ai_insights_predictions (insight_type, product_id, title, payload, confidence_score) "
        f"VALUES ('{type_safe}', {prod_val}, '{title_safe}', '{payload_json}'::jsonb, {confidence_score:.2f}); "
        "COMMIT;"
    )
    proc = subprocess.run(
        [resolve_psql_bin(), database_url, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql],
        **_subprocess_kwargs(),
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or "فشل حفظ التوصية في ai_insights_predictions")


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
            WHERE p.is_active = true AND p.product_type != 'service'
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
            upsert_prediction_via_psql(
                database_url,
                "reorder_forecast",
                f"تنبيه إعادة طلب: {item['name']}",
                rec,
                product_id=item["id"],
                confidence_score=92.0 if item["current_qty"] <= 0 else 86.0,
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
            upsert_prediction_via_psql(
                database_url,
                "margin_alert",
                f"تنبيه هامش ربح ({item['margin_pct']}%): {item['name']}",
                rec,
                product_id=item["id"],
                confidence_score=95.0,
            )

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
        if closing_anomalies:
            latest = closing_anomalies[0]
            rec = {
                "type": "anomaly_detection",
                "severity": "high",
                "dailyClosingId": latest["id"],
                "cashDifference": latest["diff"],
                "totalFlaggedShifts": len(closing_anomalies),
                "message": (
                    f"تم رصد فرق نقدي في درج الكاش بقيمة ({latest['diff']}) في إغلاق الوردية رقم #{latest['id']}."
                ),
            }
            recommendations.append(rec)
            upsert_prediction_via_psql(
                database_url,
                "anomaly_detection",
                f"فرق نقدي في إغلاق الوردية #{latest['id']}",
                rec,
                product_id=None,
                confidence_score=98.0,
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
                rec = {
                    "type": "credit_ratio_alert",
                    "severity": "high",
                    "currentCreditRatioPercent": ratio,
                    "maxAllowedRatioPercent": max_credit_ratio,
                    "message": (
                        f"إجمالي نسبة المبيعات الآجلة الحالية ({ratio}%) يتجاوز سقف الأمان "
                        f"المحدد في النظام ({max_credit_ratio}%)."
                    ),
                }
                recommendations.append(rec)
                upsert_prediction_via_psql(
                    database_url,
                    "credit_ratio_alert",
                    f"تنبيه تجاوز نسبة الآجل ({ratio}%)",
                    rec,
                    product_id=None,
                    confidence_score=94.0,
                )

    generated = len(recommendations)
    return {
        "success": True,
        "task": task,
        "insightsCount": generated,
        "summary": (
            f"TARS_AI_OK: generated={generated} | "
            f"اكتمل التحليل الذكي لمشروع Tars POS (المهمة: {task}) استناداً لمعيار {target_margin}%."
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
            "summary": "TARS_AI_OK: generated=0 | محرك الذكاء الاصطناعي المحلي جاهز (في انتظار ضبط DATABASE_URL).",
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
        return 1


if __name__ == "__main__":
    sys.exit(main())
