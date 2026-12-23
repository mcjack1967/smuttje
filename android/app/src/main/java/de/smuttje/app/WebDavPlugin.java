package de.smuttje.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Native Android HTTP transport and Keystore-backed credential storage for WebDAV.
 * Android's built-in HttpURLConnection (used by CapacitorHttp) rejects WebDAV
 * methods like PROPFIND and MKCOL; OkHttp supports arbitrary HTTP methods.
 */
@CapacitorPlugin(name = "WebDav")
public class WebDavPlugin extends Plugin {
    private static final Set<String> ALLOWED_METHODS = new HashSet<>(
        Arrays.asList("PROPFIND", "MKCOL", "GET", "PUT", "DELETE", "HEAD")
    );
    private static final String KEYCHAIN_SENTINEL = "__DESKTOP_KEYCHAIN__";
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "de.smuttje.app.webdav.key";
    private static final String PREFS_NAME = "smuttje_webdav_secure";
    private static final String PREF_IV = "password_iv";
    private static final String PREF_DATA = "password_data";
    private static final String CIPHER_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final OkHttpClient client = new OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build();

    private SharedPreferences getSecurePrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private synchronized SecretKey getOrCreateSecretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }
        KeyGenerator keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        keyGenerator.init(spec);
        return keyGenerator.generateKey();
    }

    private String readStoredPassword() {
        try {
            SharedPreferences prefs = getSecurePrefs();
            String ivB64 = prefs.getString(PREF_IV, null);
            String dataB64 = prefs.getString(PREF_DATA, null);
            if (ivB64 == null || dataB64 == null) return "";
            byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
            byte[] ciphertext = Base64.decode(dataB64, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
            return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    private String resolveAuthHeader(String value) {
        if (value == null || !value.startsWith("Basic ")) return value;
        try {
            String decoded = new String(Base64.decode(value.substring(6), Base64.DEFAULT), StandardCharsets.UTF_8);
            int colon = decoded.indexOf(':');
            if (colon >= 0 && KEYCHAIN_SENTINEL.equals(decoded.substring(colon + 1))) {
                String user = decoded.substring(0, colon);
                String combined = user + ":" + readStoredPassword();
                return "Basic " + Base64.encodeToString(combined.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
            }
        } catch (IllegalArgumentException ignored) {
            // Leave malformed header unchanged
        }
        return value;
    }

    @PluginMethod
    public void savePassword(PluginCall call) {
        String password = call.getString("password", "");
        if (password == null || password.isEmpty()) {
            call.reject("WebDAV password is required");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance(CIPHER_TRANSFORMATION);
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey());
            byte[] ciphertext = cipher.doFinal(password.getBytes(StandardCharsets.UTF_8));
            byte[] iv = cipher.getIV();
            getSecurePrefs()
                .edit()
                .putString(PREF_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                .putString(PREF_DATA, Base64.encodeToString(ciphertext, Base64.NO_WRAP))
                .apply();
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : e.toString(), e);
        }
    }

    @PluginMethod
    public void hasPassword(PluginCall call) {
        JSObject result = new JSObject();
        result.put("hasPassword", !readStoredPassword().isEmpty());
        call.resolve(result);
    }

    @PluginMethod
    public void clearPassword(PluginCall call) {
        getSecurePrefs().edit().remove(PREF_IV).remove(PREF_DATA).apply();
        call.resolve();
    }

    @PluginMethod
    public void request(PluginCall call) {
        String url = call.getString("url", "");
        String rawMethod = call.getString("method", "GET");
        String method = rawMethod == null ? "GET" : rawMethod.toUpperCase(Locale.ROOT);
        if (url == null || !url.startsWith("https://")) {
            call.reject("WebDAV URL must use https://");
            return;
        }
        if (!ALLOWED_METHODS.contains(method)) {
            call.reject("Unsupported WebDAV method: " + method);
            return;
        }

        JSObject headersObj = call.getObject("headers", new JSObject());
        String bodyStr = call.getString("body");
        boolean bodyIsBase64 = Boolean.TRUE.equals(call.getBoolean("bodyIsBase64", false));

        executor.execute(() -> {
            try {
                Request.Builder builder = new Request.Builder().url(url);
                String contentType = null;
                if (headersObj != null) {
                    Iterator<String> keys = headersObj.keys();
                    while (keys.hasNext()) {
                        String key = keys.next();
                        String value = headersObj.getString(key);
                        if (value != null) {
                            if ("authorization".equalsIgnoreCase(key)) {
                                value = resolveAuthHeader(value);
                            }
                            builder.header(key, value);
                            if ("content-type".equalsIgnoreCase(key)) {
                                contentType = value;
                            }
                        }
                    }
                }

                RequestBody requestBody = null;
                boolean acceptsBody = !"GET".equals(method) && !"HEAD".equals(method);
                if (acceptsBody && bodyStr != null) {
                    byte[] bytes = bodyIsBase64
                        ? Base64.decode(bodyStr, Base64.DEFAULT)
                        : bodyStr.getBytes(StandardCharsets.UTF_8);
                    MediaType mediaType = contentType != null ? MediaType.parse(contentType) : null;
                    requestBody = RequestBody.create(bytes, mediaType);
                } else if ("PUT".equals(method)) {
                    MediaType mediaType = contentType != null ? MediaType.parse(contentType) : null;
                    requestBody = RequestBody.create(new byte[0], mediaType);
                }

                builder.method(method, requestBody);

                try (Response response = client.newCall(builder.build()).execute()) {
                    JSObject respHeaders = new JSObject();
                    for (int i = 0; i < response.headers().size(); i++) {
                        respHeaders.put(
                            response.headers().name(i).toLowerCase(Locale.ROOT),
                            response.headers().value(i)
                        );
                    }
                    ResponseBody respBody = response.body();
                    byte[] bytes = respBody != null ? respBody.bytes() : new byte[0];

                    JSObject result = new JSObject();
                    result.put("status", response.code());
                    result.put("headers", respHeaders);
                    result.put("body", Base64.encodeToString(bytes, Base64.NO_WRAP));
                    call.resolve(result);
                }
            } catch (IOException | IllegalArgumentException e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.toString(), e);
            }
        });
    }
}
