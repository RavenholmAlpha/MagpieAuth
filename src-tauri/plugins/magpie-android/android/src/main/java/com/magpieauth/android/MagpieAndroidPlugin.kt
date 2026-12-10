package com.magpieauth.android

import android.app.Activity
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.view.WindowManager
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import java.security.ProviderException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class WrapArgs {
    var plaintextBase64: String = ""
}

@InvokeArg
class UnwrapArgs {
    var ciphertextBase64: String = ""
}

@InvokeArg
class AuthArgs {
    var title: String = "MagpieAuth"
    var subtitle: String = "Verify your identity to unlock MagpieAuth"
}

@InvokeArg
class ScreenSecurityArgs {
    var enabled: Boolean = true
}

@TauriPlugin
class MagpieAndroidPlugin(private val activity: Activity) : Plugin(activity) {
    companion object {
        private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
        private const val KEY_ALIAS = "com.magpieauth.imk.wrapping_key.v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_IV_LEN = 12
        private const val GCM_TAG_BITS = 128
    }

    private var webView: WebView? = null
    private var backCallbackRegistered: Boolean = false

    override fun load(webView: WebView) {
        super.load(webView)
        this.webView = webView
        // Enable FLAG_SECURE by default to protect OTP codes and passwords from screenshots
        // and recent-apps task switcher thumbnails. Users can toggle this in Settings.
        activity.runOnUiThread {
            activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)

            // Intercept Android back button / edge swipe-back gesture above Tauri's default AppPlugin
            // so the React app can close drawers/modals/scanner gracefully instead of exiting immediately.
            if (!backCallbackRegistered) {
                val appCompat = activity as? AppCompatActivity
                if (appCompat != null) {
                    backCallbackRegistered = true
                    appCompat.onBackPressedDispatcher.addCallback(
                        appCompat,
                        object : OnBackPressedCallback(true) {
                            override fun handleOnBackPressed() {
                                val wv = this@MagpieAndroidPlugin.webView
                                if (wv != null) {
                                    wv.post {
                                        wv.evaluateJavascript(
                                            "window.dispatchEvent(new CustomEvent('magpie-android-back'));",
                                            null
                                        )
                                    }
                                } else {
                                    activity.moveTaskToBack(true)
                                }
                            }
                        }
                    )
                }
            }
        }
    }

    private fun getOrCreateWrappingKey(): SecretKey {
        val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER)
        keyStore.load(null)

        val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) {
            return existing
        }

        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)

        // Prefer StrongBox hardware security module on Android 9+ when supported, fall back to TEE
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                val strongBoxSpec = KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .setIsStrongBoxBacked(true)
                    .build()
                keyGenerator.init(strongBoxSpec)
                return keyGenerator.generateKey()
            } catch (_: ProviderException) {
                // StrongBox unavailable on this device; fall back to standard hardware TEE Keystore
            }
        }

        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    @Command
    fun wrapImk(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(WrapArgs::class.java)
            val plaintext = Base64.decode(args.plaintextBase64, Base64.DEFAULT)
            val key = getOrCreateWrappingKey()
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, key)

            val iv = cipher.iv
            val ciphertext = cipher.doFinal(plaintext)
            val combined = ByteArray(iv.size + ciphertext.size)
            System.arraycopy(iv, 0, combined, 0, iv.size)
            System.arraycopy(ciphertext, 0, combined, iv.size, ciphertext.size)

            val ret = JSObject()
            ret.put("ciphertextBase64", Base64.encodeToString(combined, Base64.NO_WRAP))
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject("Android Keystore wrap failed: ${e.message}")
        }
    }

    @Command
    fun unwrapImk(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(UnwrapArgs::class.java)
            val combined = Base64.decode(args.ciphertextBase64, Base64.DEFAULT)
            if (combined.size <= GCM_IV_LEN) {
                invoke.reject("Invalid wrapped IMK payload")
                return
            }

            val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER)
            keyStore.load(null)
            val key = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
            if (key == null) {
                invoke.reject("Android Keystore wrapping key not found")
                return
            }

            val iv = combined.copyOfRange(0, GCM_IV_LEN)
            val ciphertext = combined.copyOfRange(GCM_IV_LEN, combined.size)

            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(GCM_TAG_BITS, iv))
            val plaintext = cipher.doFinal(ciphertext)

            val ret = JSObject()
            ret.put("plaintextBase64", Base64.encodeToString(plaintext, Base64.NO_WRAP))
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject("Android Keystore unwrap failed: ${e.message}")
        }
    }

    private fun allowedAuthenticators(): Int {
        // Android 11 (API 30)+ allows combining BIOMETRIC_STRONG with DEVICE_CREDENTIAL.
        // API 24-29 requires BIOMETRIC_WEAK | DEVICE_CREDENTIAL per Jetpack Biometric 1.1.0 spec.
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.BIOMETRIC_WEAK or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else {
            BiometricManager.Authenticators.BIOMETRIC_WEAK or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        }
    }

    @Command
    fun checkBiometricAvailable(invoke: Invoke) {
        try {
            val manager = BiometricManager.from(activity)
            val canAuth = manager.canAuthenticate(allowedAuthenticators())
            val ret = JSObject()
            ret.put("available", canAuth == BiometricManager.BIOMETRIC_SUCCESS)
            invoke.resolve(ret)
        } catch (e: Exception) {
            val ret = JSObject()
            ret.put("available", false)
            invoke.resolve(ret)
        }
    }

    @Command
    fun authenticateBiometric(invoke: Invoke) {
        val fragmentActivity = activity as? FragmentActivity
        if (fragmentActivity == null) {
            invoke.reject("Host activity is not a FragmentActivity")
            return
        }

        val args = invoke.parseArgs(AuthArgs::class.java)
        val executor = ContextCompat.getMainExecutor(fragmentActivity)

        fragmentActivity.runOnUiThread {
            try {
                val callback = object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        val ret = JSObject()
                        ret.put("verified", true)
                        invoke.resolve(ret)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        if (
                            errorCode == BiometricPrompt.ERROR_USER_CANCELED ||
                            errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON ||
                            errorCode == BiometricPrompt.ERROR_CANCELED
                        ) {
                            val ret = JSObject()
                            ret.put("verified", false)
                            invoke.resolve(ret)
                        } else {
                            invoke.reject("Biometric authentication error ($errorCode): $errString")
                        }
                    }

                    override fun onAuthenticationFailed() {
                        // Individual attempt failed (e.g. unrecognized fingerprint); prompt stays open
                    }
                }

                val promptInfo = BiometricPrompt.PromptInfo.Builder()
                    .setTitle(args.title.ifBlank { "MagpieAuth" })
                    .setSubtitle(args.subtitle.ifBlank { "Verify your identity to unlock" })
                    .setAllowedAuthenticators(allowedAuthenticators())
                    .build()

                val biometricPrompt = BiometricPrompt(fragmentActivity, executor, callback)
                biometricPrompt.authenticate(promptInfo)
            } catch (e: Exception) {
                invoke.reject("Failed to launch BiometricPrompt: ${e.message}")
            }
        }
    }

    @Command
    fun setScreenSecurity(invoke: Invoke) {
        val args = invoke.parseArgs(ScreenSecurityArgs::class.java)
        activity.runOnUiThread {
            if (args.enabled) {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            } else {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
            val ret = JSObject()
            ret.put("enabled", args.enabled)
            invoke.resolve(ret)
        }
    }

    @Command
    fun moveToBackground(invoke: Invoke) {
        activity.runOnUiThread {
            activity.moveTaskToBack(true)
            val ret = JSObject()
            ret.put("moved", true)
            invoke.resolve(ret)
        }
    }
}
