#!/usr/bin/env bash
set -euo pipefail

# سكربت تهيئة قاعدة بيانات Tars POS على جهاز العميل (Linux / Fedora)
echo "=== [1/3] التحقق من توفر psql و pg_dump ==="
command -v psql >/dev/null 2>&1 || { echo "❌ أداة psql غير موجودة في PATH. يرجى تثبيت PostgreSQL."; exit 1; }
command -v pg_dump >/dev/null 2>&1 || { echo "❌ أداة pg_dump غير موجودة في PATH. يرجى تثبيت PostgreSQL."; exit 1; }

if [ ! -f .env ]; then
  echo "⚙️ إنشاء ملف .env من .env.example..."
  cp .env.example .env
fi

echo "=== [2/3] تطبيق هجرات Drizzle ORM على tars_pos_db ==="
npm run db:migrate

echo "=== [3/3] إدخال البيانات الأولية الأساسية (Seed: الكاش، البنك، طرق الدفع، نسبة 30%) ==="
npm run db:seed

echo "✅ اكتملت تهيئة قاعدة بيانات Tars POS بنجاح!"
