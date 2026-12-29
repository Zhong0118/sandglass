use super::{error, Failure, Result};
use sqlx::{sqlite::SqliteConnectOptions, Connection, SqliteConnection};
use std::path::PathBuf;

const STORAGE: Failure = error("无法读写模型用量，请检查本机存储空间或权限");

// 沿用原有月份和计数。仅为展示记录服务返回的用量，不保存请求或凭证。
pub(super) struct Meter {
    dir: Option<PathBuf>,
    month: String,
}

impl Meter {
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self { dir, month: chrono::Local::now().format("%Y-%m").to_string() }
    }

    async fn open(&self) -> Result<SqliteConnection> {
        let dir = self.dir.as_ref().ok_or(STORAGE)?;
        std::fs::create_dir_all(dir).map_err(|_| STORAGE)?;
        let opts =
            SqliteConnectOptions::new().filename(dir.join("assistant-usage.sqlite")).create_if_missing(true);
        let mut db = SqliteConnection::connect_with(&opts).await.map_err(|_| STORAGE)?;
        sqlx::query("CREATE TABLE IF NOT EXISTS monthly (month TEXT PRIMARY KEY, used INTEGER NOT NULL CHECK(used >= 0))")
            .execute(&mut db).await.map_err(|_| STORAGE)?;
        Ok(db)
    }

    pub async fn used(&self) -> Result<i64> {
        Ok(sqlx::query_scalar("SELECT used FROM monthly WHERE month = ?")
            .bind(&self.month)
            .fetch_optional(&mut self.open().await?)
            .await
            .map_err(|_| STORAGE)?
            .unwrap_or(0))
    }

    pub async fn record(&self, tokens: i64) -> Result<()> {
        if tokens > 0 {
            sqlx::query(
                "INSERT INTO monthly (month, used) VALUES (?, ?)
                 ON CONFLICT(month) DO UPDATE SET used = used + excluded.used",
            )
            .bind(&self.month)
            .bind(tokens)
            .execute(&mut self.open().await?)
            .await
            .map_err(|_| STORAGE)?;
        }
        Ok(())
    }
}

#[cfg(test)]
#[test]
fn month_rollover_keeps_late_usage_in_the_original_month() {
    tauri::async_runtime::block_on(async {
        let dir = tempfile::tempdir().unwrap();
        let mut old = Meter::new(Some(dir.path().to_owned()));
        old.month = "2001-12".into();
        let current = Meter::new(Some(dir.path().to_owned()));
        current.record(80).await.unwrap();
        old.record(12).await.unwrap();
        assert_eq!(old.used().await.unwrap(), 12);
        assert_eq!(current.used().await.unwrap(), 80);
    });
}
