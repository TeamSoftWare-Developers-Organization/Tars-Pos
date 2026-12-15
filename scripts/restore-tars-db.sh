#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Tars POS (تَرس POS) — سكربت الاستعادة الآمنة لقاعدة بيانات tars_pos_db
# يتحقق من الملف والخدمة، يأخذ نسخة أمان فورية (pre_restore_safety)، ثم يستعيد تلقائياً
# عبر pg_restore (لملفات PGDMP / .dump) أو psql (لملفات .sql النصية)
# ==============================================================================

if [ $# -lt 1 ]; then
  echo "الاستخدام: $0 <مسار-ملف-النسخة-الاحتياطية (.dump أو .sql)>"
  exit 1
fi

BACKUP_FILE="$1"
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

if [ -f ".env" ]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "❌ متغير DATABASE_URL غير مضبوط في .env."
  exit 1
fi

echo "=== [1/4] التحقق من ملف النسخة الاحتياطية ==="
if [ ! -f "$BACKUP_FILE" ] || [ ! -r "$BACKUP_FILE" ]; then
  echo "❌ الملف غير موجود أو لا يمكن قراءته: $BACKUP_FILE"
  exit 1
fi
if [ ! -s "$BACKUP_FILE" ]; then
  echo "❌ ملف النسخة الاحتياطية فارغ (0 بايت): $BACKUP_FILE"
  exit 1
fi

echo "=== [2/4] التحقق من جاهزية PostgreSQL ==="
pg_isready -d "$DATABASE_URL" >/dev/null 2>&1 || {
  echo "❌ خادم PostgreSQL لا يستجيب على DATABASE_URL."
  exit 1
}

echo "=== [3/4] أخذ نسخة أمان فورية قبل الاستعادة (pre_restore_safety) ==="
BACKUP_DIR="${TARS_BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
SAFETY_FILE="${BACKUP_DIR}/pre_restore_safety_$(date +%Y%m%d_%H%M%S).sql"
pg_dump --dbname="$DATABASE_URL" --format=plain --no-owner --no-privileges --file="$SAFETY_FILE"
echo "✅ تم حفظ نسخة الأمان المسبقة في: $SAFETY_FILE"

echo "=== [4/4] اكتشاف صيغة الملف وتنفيذ الاستعادة ==="
HEADER="$(head -c 5 "$BACKUP_FILE" 2>/dev/null || true)"
if [ "$HEADER" = "PGDMP" ]; then
  echo "📦 تم اكتشاف صيغة مخصصة (PGDMP) — جاري الاستعادة عبر pg_restore..."
  pg_restore --dbname="$DATABASE_URL" --clean --if-exists --no-owner --no-privileges "$BACKUP_FILE"
else
  echo "📄 تم اكتشاف صيغة نصية (.sql) — جاري الاستعادة عبر psql..."
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$BACKUP_FILE"
fi

echo "🎉 تمت الاستعادة بنجاح! (إذا كانت النسخة من إصدار أقدم، شغّل: npm run db:migrate)"
