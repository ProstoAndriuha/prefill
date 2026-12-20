//! Outgoing email: verifying an address, security notices, and warnings after a plan ends.
//!
//! Hosted production can use Loops, Resend or SMTP.
//! Self-hosters without a mail server can either turn verification off or log
//! the messages (`LOG_EMAILS=true`), which is also what local dev uses.

use lettre::{
    message::Mailbox, transport::smtp::AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
};

pub struct Loops {
    http: reqwest::Client,
    key: String,
    verify: String,
    change: String,
    notice: String,
    welcome: String,
}

impl Loops {
    pub fn new(config: &prefill_service_config::Config, key: String) -> anyhow::Result<Self> {
        let required = |name: &str| -> anyhow::Result<String> {
            let value = config.var(name).unwrap_or_default();
            anyhow::ensure!(!value.trim().is_empty(), "{name} is required with LOOPS_API_KEY");
            Ok(value)
        };
        Ok(Self {
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            key,
            verify: required("LOOPS_VERIFY_ID")?,
            change: required("LOOPS_CHANGE_ID")?,
            notice: required("LOOPS_NOTICE_ID")?,
            welcome: required("LOOPS_WELCOME_ID")?,
        })
    }

    fn payload(id: &str, to: &str, data: serde_json::Value) -> serde_json::Value {
        serde_json::json!({
            "transactionalId": id, "email": to, "addToAudience": false, "dataVariables": data
        })
    }

    async fn deliver(&self, id: &str, to: &str, data: serde_json::Value) -> anyhow::Result<()> {
        let response = self.http.post("https://app.loops.so/api/v1/transactional")
            .bearer_auth(&self.key)
            .json(&Self::payload(id, to, data))
            .send().await?;
        // Never log response bodies, which may contain addresses or tokens.
        anyhow::ensure!(response.status().is_success(), "Loops rejected email ({})", response.status());
        let result: serde_json::Value = response.json().await?;
        anyhow::ensure!(result["success"] == true, "Loops did not accept email");
        Ok(())
    }
}

pub enum Mailer {
    Loops(Loops),
    Smtp {
        transport: Box<AsyncSmtpTransport<Tokio1Executor>>,
        from: Mailbox,
    },
    /// Resend's HTTP API: one request per message, no SMTP connection to keep alive.
    Resend {
        http: reqwest::Client,
        key: String,
        from: String,
    },
    /// Writes the message to the log instead of sending it. Development only:
    /// the log then contains working verification links.
    Log,
}

impl Mailer {
    /// `smtp_url` like `smtps://user:password@smtp.example.com:465`.
    pub fn smtp(smtp_url: &str, from: &str) -> anyhow::Result<Self> {
        let from: Mailbox = from
            .parse()
            .map_err(|e| anyhow::anyhow!("MAIL_FROM must look like `prefill <no-reply@example.com>`: {e}"))?;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::from_url(smtp_url)
            .map_err(|e| anyhow::anyhow!("SMTP_URL is not valid: {e}"))?
            .build();
        Ok(Self::Smtp { transport: Box::new(transport), from })
    }

    /// `from` like `prefill <no-reply@example.com>`; the domain must be verified in Resend.
    pub fn resend(key: &str, from: &str) -> anyhow::Result<Self> {
        from.parse::<Mailbox>()
            .map_err(|e| anyhow::anyhow!("MAIL_FROM must look like `prefill <no-reply@example.com>`: {e}"))?;
        Ok(Self::Resend { http: reqwest::Client::new(), key: key.to_owned(), from: from.to_owned() })
    }

    pub async fn send_verification(&self, to: &str, link: &str) -> anyhow::Result<()> {
        if let Self::Loops(api) = self {
            return api.deliver(&api.verify, to, serde_json::json!({"link": link})).await;
        }
        let (subject, body) = verification_email(link);
        self.send(to, subject, body).await
    }

    pub async fn send_change(&self, to: &str, link: &str) -> anyhow::Result<()> {
        if let Self::Loops(api) = self {
            return api.deliver(&api.change, to, serde_json::json!({"link": link})).await;
        }
        let (subject, body) = email_change_email(link);
        self.send(to, subject, body).await
    }

    pub async fn welcome(&self, to: &str) -> anyhow::Result<()> {
        if let Self::Loops(api) = self {
            api.deliver(&api.welcome, to, serde_json::json!({})).await?;
        }
        Ok(())
    }

    pub async fn send(&self, to: &str, subject: &str, body: String) -> anyhow::Result<()> {
        match self {
            Self::Loops(api) => api.deliver(&api.notice, to, serde_json::json!({
                "subject": subject, "message": body
            })).await,
            Self::Smtp { transport, from } => {
                let message = Message::builder()
                    .from(from.clone())
                    .to(to.parse()?)
                    .subject(subject)
                    .body(body)?;
                transport.send(message).await?;
                Ok(())
            }
            Self::Resend { http, key, from } => {
                let res = http
                    .post("https://api.resend.com/emails")
                    .bearer_auth(key)
                    .json(&serde_json::json!({ "from": from, "to": [to], "subject": subject, "text": body }))
                    .send()
                    .await?;
                if !res.status().is_success() {
                    let status = res.status();
                    anyhow::bail!("Resend refused the message ({status}): {}", res.text().await.unwrap_or_default());
                }
                Ok(())
            }
            Self::Log => {
                tracing::info!(to, subject, "email not sent (LOG_EMAILS):\n{body}");
                Ok(())
            }
        }
    }
}

pub fn verification_email(link: &str) -> (&'static str, String) {
    (
        "Verify your email for prefill",
        format!(
            "Open this link to verify your email address:\n\n{link}\n\n\
             It works once and expires in 24 hours. If you didn't create a prefill account, \
             you can ignore this email.\n"
        ),
    )
}

/// A heads-up that something security-relevant happened to the account.
pub fn email_change_email(link: &str) -> (&'static str, String) {
    (
        "Confirm your new email for prefill",
        format!(
            "Open this link to make this the email address for your prefill account:\n\n{link}\n\n\
             It works once and expires in 24 hours. Until you open it, your account keeps its \
             current address. If you didn't ask for this, you can ignore this email.\n"
        ),
    )
}

pub fn security_notice_email(what: &str) -> (&'static str, String) {
    (
        "Security notice for your prefill account",
        format!(
            "{what}.\n\n\
             If that was you, there's nothing to do. If it wasn't, someone may have your password \
             or recovery key: log in and change your password and make a new recovery key now.\n"
        ),
    )
}

fn links(apps: &[&str]) -> String {
    apps.iter().map(|a| format!("  {a}\n")).collect()
}

pub fn files_warning_email(date: &str, apps: &[&str]) -> (&'static str, String) {
    (
        "Action needed to keep your prefill data",
        format!(
            "Your plan ended and your account exceeds 100 MB. On {date} we will permanently delete items across your apps until you fit the free limit. Trash goes first, then oldest files and attachments, then oldest documents and records if necessary.\n\nOpen Drive and choose Review cleanup to see the affected items and choose what to keep. Download what you need and free space or renew before then.\n\n{}",
            links(apps)
        ),
    )
}

pub fn files_deleted_email(apps: &[&str]) -> (&'static str, String) {
    (
        "Your prefill storage was reduced",
        format!("After the reminders and grace period, we removed items to bring your account within 100 MB. Open your apps to see what remains.\n\n{}", links(apps)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    // Loops accepts example.com recipients without delivering messages.
    #[tokio::test]
    #[ignore = "requires a Loops key and published transactional IDs"]
    async fn loops_transactional_contract() -> anyhow::Result<()> {
        let config = prefill_service_config::Config::from_env();
        anyhow::ensure!(!config.get("LOOPS_API_KEY").is_empty(), "Loops key required");
        let mail = crate::mail_config(&config, true)?;
        assert!(matches!(mail, Mailer::Loops(_)));
        let to = "prefill-test@example.com";
        mail.send_verification(to, "https://prefill.here/drive/verify#token=TEST-ONLY").await?;
        mail.send_change(to, "https://prefill.here/drive/confirm-email#token=TEST-ONLY").await?;
        let (subject, body) = security_notice_email("Test notice");
        mail.send(to, subject, body).await?;
        mail.welcome(to).await?;
        Ok(())
    }

    #[test]
    fn transactional_mail_preserves_fragment_and_never_subscribes() {
        let link = "https://prefill.here/drive/verify#token=example";
        let payload = Loops::payload("verify", "a@example.org", serde_json::json!({"link": link}));
        assert_eq!(payload["addToAudience"], false);
        assert_eq!(payload["dataVariables"]["link"], link);
        assert!(payload.get("mailingLists").is_none());
    }

    #[test]
    fn verification_email_contains_the_link() {
        let (subject, body) = verification_email("https://app.example.com/verify#abc");
        assert!(subject.contains("Verify"));
        assert!(body.contains("https://app.example.com/verify#abc"));
    }

    #[test]
    fn smtp_config_is_validated() {
        assert!(Mailer::smtp("smtps://u:p@smtp.example.com:465", "prefill <no-reply@example.com>").is_ok());
        assert!(Mailer::smtp("not a url", "prefill <no-reply@example.com>").is_err());
        assert!(Mailer::smtp("smtps://u:p@smtp.example.com:465", "not an address").is_err());
    }
}
