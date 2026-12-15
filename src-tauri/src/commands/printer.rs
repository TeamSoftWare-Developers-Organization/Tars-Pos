use std::io::Write;
use std::process::{Command, Stdio};

/// إرسال نص إيصال خام مباشرة إلى طابعة CUPS على Linux/Fedora عبر أداة `lp` (طباعة صامتة دون مربع حوار)
pub fn print_raw_receipt_linux_impl(
    receipt_text: String,
    printer_name: Option<String>,
) -> Result<String, String> {
    if receipt_text.trim().is_empty() {
        return Err("لا يمكن طباعة إيصال فارغ.".to_string());
    }

    let mut cmd = Command::new("lp");
    if let Some(name) = printer_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        cmd.arg("-d").arg(name);
    }

    let mut child = cmd
        .arg("-o")
        .arg("raw")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            format!(
                "تعذر تشغيل أداة الطباعة lp (تأكد من تثبيت وتشغيل CUPS على Fedora): {}",
                e
            )
        })?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(receipt_text.as_bytes())
            .map_err(|e| format!("فشل إرسال بيانات الإيصال إلى الطابعة: {}", e))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("خطأ أثناء انتظار استجابة أداة الطباعة lp: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("فشلت الطباعة عبر lp: {}", stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Ok(if stdout.is_empty() {
        "تم إرسال الإيصال إلى الطابعة الافتراضية بنجاح.".to_string()
    } else {
        stdout
    })
}
