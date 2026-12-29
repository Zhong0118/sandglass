//! Resolve recorded executable stems locally. Only the requested names and PNGs leave this worker.
use super::{on_console, process_path, GetCurrentProcessId, ProcessIdToSessionId};
use image::{codecs::png::PngEncoder, ExtendedColorType, ImageEncoder};
use std::{
    collections::{BTreeMap, BTreeSet},
    mem::size_of,
    path::{Component, Path, PathBuf, Prefix},
};
use windows::{
    core::{Owned, HSTRING, PCWSTR},
    Win32::{
        Graphics::Imaging::{
            CLSID_WICImagingFactory, GUID_WICPixelFormat32bppRGBA, IWICImagingFactory,
            WICConvertBitmapSource,
        },
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
                COINIT_MULTITHREADED,
            },
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            Registry::{
                RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_EXPAND_SZ,
                RRF_RT_REG_SZ, RRF_SUBKEY_WOW6432KEY,
            },
        },
        UI::{Shell::SHDefExtractIconW, WindowsAndMessaging::HICON},
    },
};

// Query full paths only for requested executables in our own login session.
fn running(wanted: &BTreeSet<String>) -> BTreeMap<String, PathBuf> {
    let mut paths = BTreeMap::new();
    let mut session = 0;
    unsafe {
        if !ProcessIdToSessionId(GetCurrentProcessId(), &mut session).as_bool() {
            return paths;
        }
        let Ok(handle) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return paths;
        };
        let snapshot = Owned::new(handle);
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut next = Process32FirstW(*snapshot, &mut entry);
        while next.is_ok() {
            let file = entry
                .szExeFile
                .split(|&c| c == 0)
                .next()
                .unwrap_or_default();
            let exe = String::from_utf16_lossy(file).to_lowercase();
            let pid = entry.th32ProcessID;
            if wanted.contains(&exe) && !paths.contains_key(&exe) && on_console(pid, session) {
                if let Some(path) = process_path(pid) {
                    paths.insert(exe, path);
                }
            }
            next = Process32NextW(*snapshot, &mut entry);
        }
    }
    paths
}

// App Paths also covers installed applications that have since exited.
fn registered(exe: &str, root: HKEY, wow32: bool) -> Option<PathBuf> {
    let key = HSTRING::from(format!(
        r"Software\Microsoft\Windows\CurrentVersion\App Paths\{exe}"
    ));
    let mut flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ;
    if wow32 {
        flags |= RRF_SUBKEY_WOW6432KEY;
    }
    let mut path = vec![0u16; 32_768];
    let mut size = size_of_val(path.as_slice()) as u32;
    unsafe {
        RegGetValueW(
            root,
            &key,
            PCWSTR::null(),
            flags,
            None,
            Some(path.as_mut_ptr().cast()),
            Some(&mut size),
        )
        .ok()
        .ok()?;
    }
    let end = path.iter().position(|&c| c == 0)?;
    Some(
        String::from_utf16(&path[..end])
            .ok()?
            .trim_matches('"')
            .into(),
    )
}

fn matches_exe(path: &Path, exe: &str) -> bool {
    path.is_absolute()
        && matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_)))
        && path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.to_lowercase() == exe)
}

fn png(factory: &IWICImagingFactory, path: &Path) -> Option<Vec<u8>> {
    let mut icon = HICON::default();
    let (mut width, mut height) = (0, 0);
    let pixels = unsafe {
        SHDefExtractIconW(&HSTRING::from(path), 0, 0, Some(&mut icon), None, 64)
            .ok()
            .ok()?;
        if icon.is_invalid() {
            return None;
        }
        let icon = Owned::new(icon);
        let bitmap = factory.CreateBitmapFromHICON(*icon).ok()?;
        let rgba = WICConvertBitmapSource(&GUID_WICPixelFormat32bppRGBA, &bitmap).ok()?;
        rgba.GetSize(&mut width, &mut height).ok()?;
        if !(1..=64).contains(&width) || !(1..=64).contains(&height) {
            return None;
        }
        let mut pixels = vec![0; (width * height * 4) as usize];
        rgba.CopyPixels(std::ptr::null(), width * 4, &mut pixels)
            .ok()?;
        pixels
    };
    let mut bytes = Vec::new();
    PngEncoder::new(&mut bytes)
        .write_image(&pixels, width, height, ExtendedColorType::Rgba8)
        .ok()?;
    Some(bytes)
}

pub(crate) fn load(names: Vec<String>) -> BTreeMap<String, Vec<u8>> {
    let mut found = BTreeMap::new();
    let names: Vec<_> = names
        .into_iter()
        .filter(|s| !s.is_empty() && !s.contains(['\\', '/', ':', '\0']))
        .map(|name| (format!("{}.exe", name.to_lowercase()), name))
        .collect();
    if names.is_empty() || unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
        return found;
    }
    struct Apartment;
    impl Drop for Apartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }
    let _apartment = Apartment;
    let Ok(factory) =
        (unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) })
    else {
        return found;
    };
    let paths = running(&names.iter().map(|(exe, _)| exe.clone()).collect());
    let system = std::env::var_os("SystemRoot").map(PathBuf::from);
    for (exe, name) in names {
        let path = paths
            .get(&exe)
            .cloned()
            .or_else(|| registered(&exe, HKEY_CURRENT_USER, false))
            .or_else(|| registered(&exe, HKEY_LOCAL_MACHINE, false))
            .or_else(|| registered(&exe, HKEY_LOCAL_MACHINE, true))
            .or_else(|| {
                let root = system.as_ref()?;
                let path = if exe == "explorer.exe" {
                    root.join(&exe)
                } else {
                    root.join("System32").join(&exe)
                };
                path.is_file().then_some(path)
            });
        if let Some(bytes) = path
            .filter(|p| matches_exe(p, &exe))
            .and_then(|p| png(&factory, &p))
        {
            found.insert(name, bytes);
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_only_requested_processes_in_this_session() {
        let current = std::env::current_exe().unwrap();
        let exe = current
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_lowercase();
        let paths = running(&BTreeSet::from([exe.clone()]));
        assert_eq!(paths.len(), 1);
        assert!(matches_exe(&paths[&exe], &exe));
        assert!(matches_exe(
            Path::new(r"C:\Apps\工具.Reader.exe"),
            "工具.reader.exe"
        ));
        assert!(!matches_exe(Path::new(r"C:\Apps\other.exe"), "reader.exe"));
        assert!(!matches_exe(
            Path::new(r"\\server\apps\reader.exe"),
            "reader.exe"
        ));
    }

    #[test]
    fn returns_png_by_original_name_and_ignores_paths_and_unknown_apps() {
        let found = load(vec![
            "Explorer".into(),
            r"C:\Windows\explorer".into(),
            "no-such-sandglass-app".into(),
        ]);
        assert_eq!(found.len(), 1);
        let image =
            image::load_from_memory_with_format(&found["Explorer"], image::ImageFormat::Png)
                .unwrap();
        assert_eq!((image.width(), image.height()), (64, 64));
        assert!(image.to_rgba8().pixels().any(|p| p[3] > 0));
    }
}
