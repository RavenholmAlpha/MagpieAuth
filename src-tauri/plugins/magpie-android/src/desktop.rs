use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::{
    AuthenticateRequest, AuthenticateResponse, BiometricAvailableResponse, ScreenSecurityRequest,
    UnwrapRequest, UnwrapResponse, WrapRequest, WrapResponse,
};

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> Result<MagpieAndroid<R>, Box<dyn std::error::Error>> {
    Ok(MagpieAndroid(app.clone()))
}

pub struct MagpieAndroid<R: Runtime>(#[allow(dead_code)] AppHandle<R>);

impl<R: Runtime> MagpieAndroid<R> {
    pub fn wrap_imk(&self, _req: WrapRequest) -> Result<WrapResponse, String> {
        Err("Android Keystore is only available on Android".into())
    }

    pub fn unwrap_imk(&self, _req: UnwrapRequest) -> Result<UnwrapResponse, String> {
        Err("Android Keystore is only available on Android".into())
    }

    pub fn check_biometric_available(&self) -> Result<BiometricAvailableResponse, String> {
        Ok(BiometricAvailableResponse { available: false })
    }

    pub fn authenticate(&self, _req: AuthenticateRequest) -> Result<AuthenticateResponse, String> {
        Err("Android BiometricPrompt is only available on Android".into())
    }

    pub fn set_screen_security(&self, _req: ScreenSecurityRequest) -> Result<(), String> {
        Ok(())
    }

    pub fn move_to_background(&self) -> Result<(), String> {
        Ok(())
    }
}
