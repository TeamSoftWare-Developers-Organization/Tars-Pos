#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

TEST_DB_URL="${TARS_TEST_DATABASE_URL:-${DATABASE_URL:-postgresql://tars_user:strong_password@127.0.0.1:5432/tars_pos_test_db}}"

echo "=== [1/5] فحص اختبارات التشفير (AES-256-GCM) والترخيص (Ed25519 / Hardware ID) في Rust ==="
(
  cd "$PROJECT_ROOT/src-tauri"
  cargo test --offline backup_crypto -- --nocapture
  cargo test --offline licensing -- --nocapture
)

echo "=== [2/5] فحص جميع اختبارات نواة Rust ==="
(
  cd "$PROJECT_ROOT/src-tauri"
  cargo test --offline
)

echo "=== [3/5] فحص اختبارات محرك الذكاء الاصطناعي المحلي (Python) ==="
(
  cd "$PROJECT_ROOT/ai-engine"
  if [ -x ".venv/bin/pytest" ]; then
    .venv/bin/pytest -q
  elif command -v pytest >/dev/null 2>&1; then
    pytest -q
  else
    echo "تحذير: لم يتم العثور على pytest في .venv أو PATH." >&2
    exit 1
  fi
)

echo "=== [4/5] فحص اختبارات التكامل على PostgreSQL (بما في ذلك RBAC وسجل التدقيق) ==="
DATABASE_URL="$TEST_DB_URL" npx vitest run src/tests/integration/

echo "=== [5/5] فحص بناء الواجهة الأمامية للإنتاج ==="
npm run build

echo "نجحت جميع فحوصات التشفير والترخيص والصلاحيات والبناء — الحزمة جاهزة للاعتماد!"
