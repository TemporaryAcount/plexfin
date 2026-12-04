package com.rashidi.plexfin;

import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

@CapacitorPlugin(name = "NativeWebDav")
public class WebDavPlugin extends Plugin {
    private final ExecutorService executor = Executors.newCachedThreadPool();

    @PluginMethod
    public void request(PluginCall call) {
        final String urlStr = call.getString("url");
        final String method = call.getString("method", "PROPFIND").toUpperCase(Locale.US);
        final JSObject headers = call.getObject("headers", new JSObject());
        final String body = call.getString("body", "");
        final int timeoutMs = call.getInt("timeoutMs", 12000);

        if (urlStr == null || urlStr.trim().isEmpty()) {
            call.reject("Missing url");
            return;
        }

        executor.execute(() -> {
            try {
                JSObject result = executeRawHttp(urlStr, method, headers, body, timeoutMs, 0, false);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName(), e);
            }
        });
    }

    @PluginMethod
    public void getBase64(PluginCall call) {
        final String urlStr = call.getString("url");
        final JSObject headers = call.getObject("headers", new JSObject());
        final int timeoutMs = call.getInt("timeoutMs", 10000);

        if (urlStr == null || urlStr.trim().isEmpty()) {
            call.reject("Missing url");
            return;
        }

        executor.execute(() -> {
            try {
                JSObject result = executeRawHttp(urlStr, "GET", headers, "", timeoutMs, 0, true);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName(), e);
            }
        });
    }

    private JSObject executeRawHttp(
        String urlStr,
        String method,
        JSObject headers,
        String body,
        int timeoutMs,
        int redirectCount,
        boolean asBase64
    ) throws IOException {
        URL url = new URL(urlStr);
        String protocol = url.getProtocol().toLowerCase(Locale.US);
        boolean isHttps = "https".equals(protocol);
        String host = url.getHost();
        int port = url.getPort() != -1 ? url.getPort() : (isHttps ? 443 : 80);
        String path = url.getFile();
        if (path == null || path.isEmpty()) {
            path = "/";
        }

        Socket socket = null;
        try {
            if (isHttps) {
                SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                SSLSocket sslSocket = (SSLSocket) factory.createSocket();
                sslSocket.connect(new InetSocketAddress(host, port), timeoutMs);
                sslSocket.setSoTimeout(timeoutMs);
                sslSocket.startHandshake();
                socket = sslSocket;
            } else {
                socket = new Socket();
                socket.connect(new InetSocketAddress(host, port), timeoutMs);
                socket.setSoTimeout(timeoutMs);
            }

            byte[] bodyBytes = body != null && !body.isEmpty()
                ? body.getBytes(StandardCharsets.UTF_8)
                : new byte[0];

            StringBuilder req = new StringBuilder();
            req.append(method).append(" ").append(path).append(" HTTP/1.1\r\n");
            String hostHeader = (url.getPort() != -1) ? (host + ":" + port) : host;
            req.append("Host: ").append(hostHeader).append("\r\n");
            req.append("User-Agent: Plexfin/1.0\r\n");
            req.append("Connection: close\r\n");

            boolean hasContentLength = false;
            if (headers != null) {
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    String val = headers.getString(key);
                    if (val != null) {
                        if ("content-length".equalsIgnoreCase(key)) {
                            hasContentLength = true;
                        }
                        req.append(key).append(": ").append(val).append("\r\n");
                    }
                }
            }

            if (bodyBytes.length > 0 && !hasContentLength) {
                req.append("Content-Length: ").append(bodyBytes.length).append("\r\n");
            }
            req.append("\r\n");

            OutputStream out = socket.getOutputStream();
            out.write(req.toString().getBytes(StandardCharsets.US_ASCII));
            if (bodyBytes.length > 0) {
                out.write(bodyBytes);
            }
            out.flush();

            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            String statusLine = readLine(in);
            if (statusLine == null || statusLine.isEmpty()) {
                throw new IOException("Empty response from server");
            }

            int status = 0;
            String[] parts = statusLine.split(" ", 3);
            if (parts.length >= 2) {
                try {
                    status = Integer.parseInt(parts[1].trim());
                } catch (NumberFormatException ignored) {
                }
            }

            JSObject respHeaders = new JSObject();
            int contentLength = -1;
            boolean isChunked = false;
            String location = null;

            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    String hName = line.substring(0, idx).trim().toLowerCase(Locale.US);
                    String hVal = line.substring(idx + 1).trim();
                    respHeaders.put(hName, hVal);
                    if ("content-length".equals(hName)) {
                        try {
                            contentLength = Integer.parseInt(hVal);
                        } catch (NumberFormatException ignored) {
                        }
                    } else if ("transfer-encoding".equals(hName) && hVal.toLowerCase(Locale.US).contains("chunked")) {
                        isChunked = true;
                    } else if ("location".equals(hName)) {
                        location = hVal;
                    }
                }
            }

            if ((status == 301 || status == 302 || status == 307 || status == 308) && location != null && redirectCount < 3) {
                URL nextUrl = new URL(url, location);
                return executeRawHttp(nextUrl.toString(), method, headers, body, timeoutMs, redirectCount + 1, asBase64);
            }

            byte[] respBytes;
            if ("HEAD".equals(method) || status == 204 || status == 304) {
                respBytes = new byte[0];
            } else if (isChunked) {
                respBytes = readChunked(in);
            } else if (contentLength >= 0) {
                respBytes = readFixed(in, contentLength);
            } else {
                respBytes = readUntilEof(in);
            }

            JSObject result = new JSObject();
            result.put("status", status);
            result.put("headers", respHeaders);
            if (asBase64) {
                result.put("base64", Base64.encodeToString(respBytes, Base64.NO_WRAP));
            } else {
                result.put("body", new String(respBytes, StandardCharsets.UTF_8));
            }
            return result;
        } finally {
            if (socket != null) {
                try {
                    socket.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    private String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') {
                break;
            }
            if (b != '\r') {
                buf.write(b);
            }
        }
        if (b == -1 && buf.size() == 0) {
            return null;
        }
        return buf.toString(StandardCharsets.US_ASCII.name());
    }

    private byte[] readFixed(InputStream in, int length) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(Math.max(length, 0));
        byte[] buf = new byte[8192];
        int remaining = length;
        while (remaining > 0) {
            int read = in.read(buf, 0, Math.min(buf.length, remaining));
            if (read == -1) break;
            out.write(buf, 0, read);
            remaining -= read;
        }
        return out.toByteArray();
    }

    private byte[] readChunked(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        while (true) {
            String sizeLine = readLine(in);
            if (sizeLine == null) break;
            int semi = sizeLine.indexOf(';');
            if (semi != -1) {
                sizeLine = sizeLine.substring(0, semi);
            }
            sizeLine = sizeLine.trim();
            if (sizeLine.isEmpty()) continue;
            int chunkSize = Integer.parseInt(sizeLine, 16);
            if (chunkSize == 0) {
                // Consume trailing headers if any
                while (true) {
                    String trailer = readLine(in);
                    if (trailer == null || trailer.isEmpty()) break;
                }
                break;
            }
            byte[] chunk = readFixed(in, chunkSize);
            out.write(chunk);
            readLine(in); // trailing CRLF
        }
        return out.toByteArray();
    }

    private byte[] readUntilEof(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int read;
        while ((read = in.read(buf)) != -1) {
            out.write(buf, 0, read);
        }
        return out.toByteArray();
    }
}
