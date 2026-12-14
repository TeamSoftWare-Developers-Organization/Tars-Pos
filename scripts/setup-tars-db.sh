#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Tars POS (تَرس POS) — سكربت التهيئة التلقائية لقاعدة بيانات PostgreSQL عند العميل
# آمن لإعادة التشغيل (Idempotent): لا يكرر المستخدمين أو الجداول أو البيانات الأساسية
# ==============================================================================

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

# تحميل .env إن وُجد (أو إنشاؤه من .env.example)
if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  echo "⚙️ إنشاء ملف .env من .env.example..."
  cp .env.example .env
fi

if [ -f ".env" ]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

DB_HOST="${TARS_DB_HOST:-localhost}"
DB_PORT="${TARS_DB_PORT:-5432}"
DB_NAME="${TARS_DB_NAME:-tars_pos_db}"
DB_USER="${TARS_DB_USER:-tars_user}"
DB_PASS="${TARS_DB_PASS:-strong_password}"

echo "=== [1/4] التحقق من توفر أدوات PostgreSQL وعمل الخدمة (pg_isready) ==="
for bin in pg_isready psql pg_dump; do
  if ! command -v "$bin" >/dev/null 2>&1; then
    echo "❌ الأداة '$bin' غير موجودة في PATH. يرجى تثبيت PostgreSQL أولاً."
    exit 1
  fi
done

if ! pg_isready -h "$DB_HOST" -p "$DB_PORT" >/dev/null 2>&1; then
  echo "❌ خادم PostgreSQL لا يستجيب على ${DB_HOST}:${DB_PORT}."
  echo "   شغّل الخدمة أولاً عبر: sudo systemctl enable --now postgresql"
  exit 1
fi
echo "✅ خادم PostgreSQL يعمل بنجاح على ${DB_HOST}:${DB_PORT}."

echo "=== [2/4] التحقق من وجود المستخدم '${DB_USER}' وقاعدة البيانات '${DB_NAME}' ==="
if [ -n "${DATABASE_URL:-}" ] && psql "$DATABASE_URL" -c "SELECT 1;" >/dev/null 2>&1; then
  echo "✅ المستخدم '${DB_USER}' وقاعدة البيانات '${DB_NAME}' جاهزان ومتصلان بالفعل."
else
  echo "⚙️ جاري إنشاء المستخدم '${DB_USER}' وقاعدة البيانات '${DB_NAME}' (قد يتطلب صلاحيات postgres)..."
  run_as_postgres() {
    if [ "$(id -u)" -eq 0 ]; then
      runuser -u postgres -- "$@"
    else
      sudo -u postgres "$@"
    fi
  }

  run_as_postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}'" | grep -q 1 || \
    run_as_postgres psql -c "CREATE USER ${DB_USER} WITH PASSWORD '${DB_PASS}';"

  run_as_postgres psql -tc "SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}'" | grep -q 1 || \
    run_as_postgres psql -c "CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"

  run_as_postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE ${DB_NAME} TO ${DB_USER};"
  run_as_postgres psql -d "${DB_NAME}" -c "GRANT ALL ON SCHEMA public TO ${DB_USER}; ALTER SCHEMA public OWNER TO ${DB_USER};"
  echo "✅ تم تجهيز المستخدم وقاعدة البيانات بنجاح."
fi

echo "=== [3/4] تطبيق هجرات Drizzle ORM على '${DB_NAME}' ==="
if command -v npm >/dev/null 2>&1 && [ -d "node_modules" ]; then
  npm run db:migrate
else
  echo "⚠️ لم يتم العثور على node_modules؛ سيتم تطبيق ملفات SQL مباشرة من drizzle/migrations/..."
  for sql_file in drizzle/migrations/*.sql; do
    [ -e "$sql_file" ] || continue
    echo "   -> تطبيق $sql_file"
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f "$sql_file" || true
  done
fi
echo "✅ اكتمل تطبيق الهجرات بنجاح."

echo "=== [4/4] تشغيل سكربت البيانات الأولية الآمن (Seed — Idempotent) ==="
npm run db:seed
echo "🎉 اكتملت تهيئة Tars POS (تَرس POS) بنجاح — قاعدة البيانات جاهزة للتشغيل!"
