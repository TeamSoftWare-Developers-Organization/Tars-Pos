@echo off
chcp 65001 >nul
echo === [1/3] التحقق من توفر psql و pg_dump ===
where psql >nul 2>nul
if errorlevel 1 (
  echo [خطأ] أداة psql غير موجودة في PATH. يرجى تثبيت PostgreSQL وإضافة مجلد bin إلى PATH.
  exit /b 1
)
where pg_dump >nul 2>nul
if errorlevel 1 (
  echo [خطأ] أداة pg_dump غير موجودة في PATH.
  exit /b 1
)

if not exist .env (
  echo إنشاء ملف .env من .env.example...
  copy .env.example .env >nul
)

echo === [2/3] تطبيق هجرات Drizzle ORM على tars_pos_db ===
call npm run db:migrate
if errorlevel 1 exit /b 1

echo === [3/3] إدخال البيانات الأولية الأساسية (Seed) ===
call npm run db:seed
if errorlevel 1 exit /b 1

echo [تم] اكتملت تهيئة قاعدة بيانات Tars POS بنجاح!
