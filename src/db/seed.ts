import "dotenv/config";
import { db, pool } from "./index";
import {
  accounts,
  treasuryAccounts,
  paymentMethods,
  systemSettings,
  warehouses,
} from "./schema";
import { seedAuthRolesAndAdmin } from "./seed-auth";

async function seed() {
  console.log("🚀 بدء زراعة البيانات الأساسية لنظام Tars POS (تَرس POS)...");

  await db.transaction(async (tx) => {
    // 1. إضافة حسابات الخزينة الأساسية (فصل الكاش عن التحويل البنكي)
    const insertedAccounts = await tx
      .insert(treasuryAccounts)
      .values([
        {
          code: "MAIN_CASH",
          name: "خزينة الكاش الرئيسية",
          type: "cash_box",
          currency: "LYD",
          balance: "0.00",
          isDefault: true,
          isActive: true,
        },
        {
          code: "MAIN_BANK",
          name: "حساب التحويل / البنك الرئيسي",
          type: "bank_account",
          currency: "LYD",
          balance: "0.00",
          isDefault: false,
          isActive: true,
        },
      ])
      .onConflictDoUpdate({
        target: treasuryAccounts.code,
        set: { isActive: true },
      })
      .returning();

    const cashAccount = insertedAccounts.find((a) => a.code === "MAIN_CASH");
    const bankAccount = insertedAccounts.find((a) => a.code === "MAIN_BANK");

    if (!cashAccount || !bankAccount) {
      throw new Error("تعذر استرجاع حسابات الخزينة الأساسية بعد الإدراج.");
    }

    console.log("✅ تم تجهيز حسابات الخزينة (cash_box & bank_account).");

    // 2. إضافة طرق الدفع الافتراضية وربط كل طريقة بالخزينة المخصصة لها
    await tx
      .insert(paymentMethods)
      .values([
        {
          code: "cash",
          name: "كاش (نقدي)",
          treasuryAccountId: cashAccount.id,
          requiresReference: false,
          isActive: true,
        },
        {
          code: "bank_transfer",
          name: "تحويل بنكي / إنستاباي",
          treasuryAccountId: bankAccount.id,
          requiresReference: true,
          isActive: true,
        },
        {
          code: "card",
          name: "بطاقة بنكية (فيزا / مدى)",
          treasuryAccountId: bankAccount.id,
          requiresReference: true,
          isActive: true,
        },
      ])
      .onConflictDoNothing({ target: paymentMethods.code });

    console.log("✅ تم تجهيز طرق الدفع الافتراضية (كاش، تحويل بنكي، بطاقة).");

    // 3. إضافة إعدادات النظام الأساسية (بما فيها نسبة 30%)
    await tx
      .insert(systemSettings)
      .values([
        {
          key: "app_name",
          value: "Tars POS (تَرس POS)",
          description: "الاسم الرسمي للنظام",
        },
        {
          key: "target_profit_margin_percent",
          value: "30",
          description: "نسبة هامش الربح المستهدفة افتراضياً (30%)",
        },
        {
          key: "max_credit_ratio",
          value: "30",
          description: "الحد الأقصى لنسبة المبيعات الآجلة المسموح بها (30%)",
        },
        {
          key: "currency_code",
          value: "LYD",
          description: "رمز العملة الافتراضي (الدينار الليبي)",
        },
        {
          key: "currency_symbol",
          value: "د.ل",
          description: "رمز عرض العملة",
        },
      ])
      .onConflictDoNothing({ target: systemSettings.key });

    console.log("✅ تم إدراج إعدادات النظام ونسبة 30% في system_settings.");

    // 4. إضافة المخزن الرئيسي الافتراضي
    await tx
      .insert(warehouses)
      .values({
        code: "WH_MAIN",
        name: "المخزن الرئيسي (قطع الغيار والزيوت)",
        isMain: true,
        isActive: true,
      })
      .onConflictDoNothing({ target: warehouses.code });

    console.log("✅ تم تجهيز المخزن الرئيسي الافتراضي.");

    // 5. إضافة شجرة الحسابات الأساسية للقيد المزدوج
    await tx
      .insert(accounts)
      .values([
        { code: "1010", name: "خزينة الكاش الرئيسية", accountType: "asset", isActive: true },
        { code: "1020", name: "الحساب البنكي / التحويلات", accountType: "asset", isActive: true },
        { code: "1100", name: "ذمم العملاء (المدينون)", accountType: "asset", isActive: true },
        { code: "1200", name: "المخزون السلعي", accountType: "asset", isActive: true },
        { code: "2010", name: "ذمم الموردين (الدائنون)", accountType: "liability", isActive: true },
        { code: "4010", name: "إيرادات المبيعات", accountType: "revenue", isActive: true },
        { code: "4020", name: "مردودات المبيعات", accountType: "revenue", isActive: true },
        { code: "5010", name: "تكلفة البضاعة المباعة", accountType: "expense", isActive: true },
        { code: "5020", name: "مصروفات النقل والشحن", accountType: "expense", isActive: true },
        { code: "5030", name: "خسائر تالف المخزون", accountType: "expense", isActive: true },
      ])
      .onConflictDoNothing({ target: accounts.code });

    console.log("✅ تم تجهيز شجرة الحسابات الأساسية للقيد المزدوج.");

    // 6. زراعة الأدوار والصلاحيات والمستخدم الأولي (admin) بشكل آمن ضد التكرار
    await seedAuthRolesAndAdmin(tx);
  });

  console.log("🎉 اكتملت عملية الزراعة (Seed) بنجاح!");
}

seed()
  .catch((err) => {
    console.error("❌ خطأ أثناء إدخال البيانات الأساسية:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
