use serde::de::DeserializeOwned;
use serde_json::json;
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

use crate::{
    AuthenticateRequest, AuthenticateResponse, BiometricAvailableResponse, ScreenSecurityRequest,
    UnwrapRequest, UnwrapResponse, WrapRequest, WrapResponse,
};

const PLUGIN_IDENTIFIER: &str = "com.magpieauth.android";

pub fn init<R: Runtime, C: DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> Result<MagpieAndroid<R>, Box<dyn std::error::Error>> {
    let handle = api.register_android_plugin(PLUGIN_IDENTIFIER, "MagpieAndroidPlugin")?;
    Ok(MagpieAndroid(handle))
}

pub struct MagpieAndroid<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> MagpieAndroid<R> {
    pub fn wrap_imk(&self, req: WrapRequest) -> Result<WrapResponse, String> {
        self.0
            .run_mobile_plugin("wrapImk", req)
            .map_err(|e| e.to_string())
    }

    pub fn unwrap_imk(&self, req: UnwrapRequest) -> Result<UnwrapResponse, String> {
        self.0
            .run_mobile_plugin("unwrapImk", req)
            .map_err(|e| e.to_string())
    }

    pub fn check_biometric_available(&self) -> Result<BiometricAvailableResponse, String> {
        self.0
            .run_mobile_plugin("checkBiometricAvailable", json!({}))
            .map_err(|e| e.to_string())
    }

    pub fn authenticate(&self, req: AuthenticateRequest) -> Result<AuthenticateResponse, String> {
        self.0
            .run_mobile_plugin("authenticateBiometric", req)
            .map_err(|e| e.to_string())
    }

    pub fn set_screen_security(&self, req: ScreenSecurityRequest) -> Result<(), String> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin("setScreenSecurity", req)
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn move_to_background(&self) -> Result<(), String> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin("moveToBackground", json!({}))
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}
