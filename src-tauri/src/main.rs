#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "desktop")]
fn main() {
    tars_pos_lib::run();
}

#[cfg(not(feature = "desktop"))]
#[tokio::main]
async fn main() {
    println!("⚙️ Tars POS Core CLI — جاهز للعمل (فحص الفواتير، إغلاق اليومية، النسخ الاحتياطي، الذكاء الاصطناعي المحلي)");
}
