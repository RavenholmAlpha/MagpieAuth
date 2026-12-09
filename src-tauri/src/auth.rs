//! Cross-platform native system authentication module.
//!
//! - Windows: Windows Hello (`UserConsentVerifier` — PIN / Fingerprint / Face)
//! - macOS:   Apple LocalAuthentication (`LAContext` — Touch ID / Apple Watch / Account Password)
//! - Android: Jetpack `BiometricPrompt` via `tauri-plugin-magpie-android` (Fingerprint / Face / Device Credential)

#[cfg(windows)]
use windows::core::HSTRING;
#[cfg(windows)]
use windows::Security::Credentials::UI::{
    UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
};
#[cfg(windows)]
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;

#[cfg(target_os = "macos")]
extern "C" {
    fn magpie_macos_auth_available() -> i32;
    fn magpie_macos_verify_user(reason_utf8: *const std::os::raw::c_char) -> i32;
}

/// Verify user identity via platform-native OS authentication.
/// Returns `Ok(true)` if verified, `Ok(false)` if cancelled/denied.
pub async fn verify_user(
    #[allow(unused_variables)] app: &tauri::AppHandle,
    #[allow(unused_variables)] window: tauri::Window,
) -> Result<bool, String> {
    #[cfg(windows)]
    {
        let msg = HSTRING::from("MagpieAuth requires your identity to unlock the secure vault.");
        let hwnd_raw = window
            .hwnd()
            .map_err(|e| format!("Get HWND error: {}", e))?;
        let hwnd = windows::Win32::Foundation::HWND(hwnd_raw.0 as isize);

        let interop_future = if let Ok(factory) =
            windows::core::factory::<UserConsentVerifier, IUserConsentVerifierInterop>()
        {
            unsafe { factory.RequestVerificationForWindowAsync(hwnd, &msg).ok() }
        } else {
            None
        };

        if let Some(future) = interop_future {
            let future: windows::Foundation::IAsyncOperation<UserConsentVerificationResult> =
                future;
            let result = future
                .await
                .map_err(|e| format!("Verification await failed: {}", e))?;
            return Ok(result == UserConsentVerificationResult::Verified);
        }

        let future = UserConsentVerifier::RequestVerificationAsync(&msg)
            .map_err(|e| format!("Failed to request verification: {}", e))?;

        let result = future
            .await
            .map_err(|e| format!("Verification await failed: {}", e))?;

        return Ok(result == UserConsentVerificationResult::Verified);
    }

    #[cfg(target_os = "macos")]
    {
        let outcome = tauri::async_runtime::spawn_blocking(|| {
            let reason = std::ffi::CString::new(
                "MagpieAuth requires your identity to unlock the secure vault.",
            )
            .unwrap();
            unsafe { magpie_macos_verify_user(reason.as_ptr()) }
        })
        .await
        .map_err(|e| format!("macOS auth task failed: {}", e))?;

        return match outcome {
            1 => Ok(true),
            0 => Ok(false),
            _ => Err("macOS LocalAuthentication is unavailable on this device".into()),
        };
    }

    #[cfg(target_os = "android")]
    {
        use tauri_plugin_magpie_android::{AuthenticateRequest, MagpieAndroidExt};
        let handle = app.clone();
        let res = tauri::async_runtime::spawn_blocking(move || {
            handle.magpie_android().authenticate(AuthenticateRequest {
                title: "MagpieAuth".to_string(),
                subtitle: "Verify your identity to unlock the secure vault".to_string(),
            })
        })
        .await
        .map_err(|e| format!("Android biometric task failed: {}", e))??;
        return Ok(res.verified);
    }

    #[cfg(not(any(windows, target_os = "macos", target_os = "android")))]
    {
        Err("System authentication is not supported on this platform. Please use Pattern Lock.".into())
    }
}

/// Check if the current device supports platform-native biometric / OS credential verification.
pub async fn is_auth_available(#[allow(unused_variables)] app: &tauri::AppHandle) -> bool {
    #[cfg(windows)]
    {
        if let Ok(future) = UserConsentVerifier::CheckAvailabilityAsync() {
            if let Ok(result) = future.await {
                return result == UserConsentVerifierAvailability::Available;
            }
        }
        return false;
    }

    #[cfg(target_os = "macos")]
    {
        return tauri::async_runtime::spawn_blocking(|| unsafe {
            magpie_macos_auth_available() == 1
        })
        .await
        .unwrap_or(false);
    }

    #[cfg(target_os = "android")]
    {
        use tauri_plugin_magpie_android::MagpieAndroidExt;
        let handle = app.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            handle
                .magpie_android()
                .check_biometric_available()
                .map(|r| r.available)
                .unwrap_or(false)
        })
        .await
        .unwrap_or(false);
    }

    #[cfg(not(any(windows, target_os = "macos", target_os = "android")))]
    {
        false
    }
}
