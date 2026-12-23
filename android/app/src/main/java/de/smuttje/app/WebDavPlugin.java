package de.smuttje.app;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Native Android HTTP transport for WebDAV.
 * Android's built-in HttpURLConnection (used by CapacitorHttp) rejects WebDAV
 * methods like PROPFIND and MKCOL; OkHttp supports arbitrary HTTP methods.
 */
@CapacitorPlugin(name = "WebDav")
public class WebDavPlugin extends Plugin {
    private static final Set<String> ALLOWED_METHODS = new HashSet<>(
        Arrays.asList("PROPFIND", "MKCOL", "GET", "PUT", "DELETE", "HEAD")
    );

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final OkHttpClient client = new OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build();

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
