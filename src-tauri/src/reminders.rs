//! 定时提醒（交付到期摘要、每日复盘）。
//!
//! 前端根据数据算好「什么时候发什么」，通过 `reminders_set` 整体替换；
//! 这里的后台线程按时发系统通知。放在 Rust 侧是因为窗口隐藏到状态栏后，
//! WebView 里的定时器会被系统节流，不能保证准点。

use serde::Deserialize;
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_notification::NotificationExt;

pub const REMINDER_FIRED_EVENT: &str = "sandglass:reminder-fired";
const TICK: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub id: String,
    pub title: String,
    pub body: String,
    pub fire_at: u64,
    pub expires_at: u64,
}

pub struct ReminderStore {
    items: Mutex<Vec<Reminder>>,
    /// 本次运行中已发过的 id（前端也会记住，跨重启不重复）
    fired: Mutex<HashSet<String>>,
    /// 系统通知总开关；专注结束的通知也看它
    enabled: AtomicBool,
}

impl Default for ReminderStore {
    fn default() -> Self {
        Self {
            items: Mutex::new(Vec::new()),
            fired: Mutex::new(HashSet::new()),
            enabled: AtomicBool::new(true),
        }
    }
}

impl ReminderStore {
    pub fn notifications_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 到点、未过期、本次运行还没发过的提醒
fn take_due(items: &[Reminder], fired: &HashSet<String>, now: u64) -> Vec<Reminder> {
    items
        .iter()
        .filter(|r| r.fire_at <= now && now < r.expires_at && !fired.contains(&r.id))
        .cloned()
        .collect()
}

#[tauri::command]
pub fn reminders_set(store: State<'_, ReminderStore>, enabled: bool, items: Vec<Reminder>) {
    store.enabled.store(enabled, Ordering::Relaxed);
    if let Ok(mut list) = store.items.lock() {
        *list = if enabled { items } else { Vec::new() };
    }
}

pub fn spawn_scheduler(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(TICK);
        let store = app.state::<ReminderStore>();
        if !store.notifications_enabled() {
            continue;
        }
        let now = now_ms();
        let due = {
            let (Ok(items), Ok(fired)) = (store.items.lock(), store.fired.lock()) else {
                continue;
            };
            take_due(&items, &fired, now)
        };
        for r in due {
            if let Ok(mut fired) = store.fired.lock() {
                fired.insert(r.id.clone());
            }
            let _ = app.notification().builder().title(&r.title).body(&r.body).show();
            let _ = app.emit(REMINDER_FIRED_EVENT, &r.id);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(id: &str, fire_at: u64, expires_at: u64) -> Reminder {
        Reminder { id: id.into(), title: String::new(), body: String::new(), fire_at, expires_at }
    }

    #[test]
    fn only_due_unexpired_unfired_reminders_are_taken() {
        let items = vec![r("early", 100, 1000), r("later", 500, 1000), r("expired", 50, 200), r("done", 100, 1000)];
        let fired: HashSet<String> = ["done".to_string()].into_iter().collect();
        let ids: Vec<String> = take_due(&items, &fired, 300).into_iter().map(|x| x.id).collect();
        assert_eq!(ids, vec!["early".to_string()]);
    }
}
