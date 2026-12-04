package com.rashidi.plexfin;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.hierynomus.msdtyp.AccessMask;
import com.hierynomus.msfscc.FileAttributes;
import com.hierynomus.msfscc.fileinformation.FileIdBothDirectoryInformation;
import com.hierynomus.mssmb2.SMB2CreateDisposition;
import com.hierynomus.mssmb2.SMB2ShareAccess;
import com.hierynomus.smbj.SMBClient;
import com.hierynomus.smbj.SmbConfig;
import com.hierynomus.smbj.auth.AuthenticationContext;
import com.hierynomus.smbj.connection.Connection;
import com.hierynomus.smbj.session.Session;
import com.hierynomus.smbj.share.DiskShare;
import com.hierynomus.smbj.share.File;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "NativeSmb")
public class SmbPlugin extends Plugin {
    private static final Set<String> VIDEO_EXTS = new HashSet<>();
    static {
        VIDEO_EXTS.add(".mp4");
        VIDEO_EXTS.add(".mkv");
        VIDEO_EXTS.add(".webm");
        VIDEO_EXTS.add(".mov");
        VIDEO_EXTS.add(".m4v");
        VIDEO_EXTS.add(".avi");
        VIDEO_EXTS.add(".ts");
        VIDEO_EXTS.add(".m2ts");
    }

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private ServerSocket proxyServer;
    private int proxyPort = 0;

    private volatile String activeHost = "";
    private volatile int activePort = 445;
    private volatile String activeUser = "";
    private volatile String activePass = "";
    private volatile String activeDomain = "";

    private final Object smbLock = new Object();
    private SMBClient sharedClient;
    private Connection sharedConn;
    private Session sharedSession;
    private final Map<String, DiskShare> sharedDiskShares = new HashMap<>();

    private void resetSharedSmb() {
        synchronized (smbLock) {
            for (DiskShare ds : sharedDiskShares.values()) {
                try { ds.close(); } catch (Exception ignored) {}
            }
            sharedDiskShares.clear();
            try { if (sharedSession != null) sharedSession.close(); } catch (Exception ignored) {}
            try { if (sharedConn != null) sharedConn.close(); } catch (Exception ignored) {}
            try { if (sharedClient != null) sharedClient.close(); } catch (Exception ignored) {}
            sharedSession = null;
            sharedConn = null;
            sharedClient = null;
        }
    }

    private DiskShare getSharedDiskShare(String share) throws IOException {
        synchronized (smbLock) {
            if (sharedClient == null) {
                sharedClient = newClient();
            }
            if (sharedConn == null || !sharedConn.isConnected()) {
                sharedConn = sharedClient.connect(activeHost, activePort);
                sharedSession = null;
                sharedDiskShares.clear();
            }
            if (sharedSession == null) {
                sharedSession = sharedConn.authenticate(buildAuth(activeUser, activePass, activeDomain));
                sharedDiskShares.clear();
            }
            DiskShare ds = sharedDiskShares.get(share);
            if (ds == null || !ds.isConnected()) {
                ds = (DiskShare) sharedSession.connectShare(share);
                sharedDiskShares.put(share, ds);
            }
            return ds;
        }
    }

    private synchronized int ensureProxyStarted() throws IOException {
        if (proxyServer != null && !proxyServer.isClosed()) {
            return proxyPort;
        }
        proxyServer = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
        proxyPort = proxyServer.getLocalPort();
        executor.execute(() -> {
            while (proxyServer != null && !proxyServer.isClosed()) {
                try {
                    Socket client = proxyServer.accept();
                    executor.execute(() -> handleProxyClient(client));
                } catch (IOException ignored) {
                    break;
                }
            }
        });
        return proxyPort;
    }

    private SMBClient newClient() {
        SmbConfig config = SmbConfig.builder()
            .withTimeout(15, TimeUnit.SECONDS)
            .withSoTimeout(25, TimeUnit.SECONDS)
            .build();
        return new SMBClient(config);
    }

    private AuthenticationContext buildAuth(String user, String pass, String domain) {
        String u = user != null ? user : "";
        char[] p = pass != null ? pass.toCharArray() : new char[0];
        String d = domain != null ? domain : "";
        if (u.isEmpty()) {
            return AuthenticationContext.guest();
        }
        return new AuthenticationContext(u, p, d);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        final String host = call.getString("host", "").trim();
        final int port = call.getInt("port", 445);
        final String username = call.getString("username", "").trim();
        final String password = call.getString("password", "");
        final String domain = call.getString("domain", "").trim();
        final String share = call.getString("share", "").trim();

        if (host.isEmpty()) {
            call.reject("Missing SMB host.");
            return;
        }

        executor.execute(() -> {
            try (SMBClient client = newClient();
                 Connection connection = client.connect(host, port)) {
                Session session = connection.authenticate(buildAuth(username, password, domain));
                if (!share.isEmpty()) {
                    try (DiskShare diskShare = (DiskShare) session.connectShare(share)) {
                        diskShare.list("");
                    }
                }
                int pPort = ensureProxyStarted();
                resetSharedSmb();
                activeHost = host;
                activePort = port;
                activeUser = username;
                activePass = password;
                activeDomain = domain;

                JSObject res = new JSObject();
                res.put("ok", true);
                res.put("proxyPort", pPort);
                res.put("host", host);
                res.put("share", share);
                call.resolve(res);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName(), e);
            }
        });
    }

    @PluginMethod
    public void listFiles(PluginCall call) {
        final String host = call.getString("host", activeHost).trim();
        final int port = call.getInt("port", activePort);
        final String username = call.getString("username", activeUser).trim();
        final String password = call.getString("password", activePass);
        final String domain = call.getString("domain", activeDomain).trim();
        final String share = call.getString("share", "").trim();
        final String basePath = normalizeSmbPath(call.getString("path", ""));
        final int maxDepth = call.getInt("maxDepth", 2);

        if (host.isEmpty() || share.isEmpty()) {
            call.reject("Missing SMB host or share name.");
            return;
        }

        executor.execute(() -> {
            try (SMBClient client = newClient();
                 Connection connection = client.connect(host, port)) {
                Session session = connection.authenticate(buildAuth(username, password, domain));
                int pPort = ensureProxyStarted();
                resetSharedSmb();
                activeHost = host;
                activePort = port;
                activeUser = username;
                activePass = password;
                activeDomain = domain;

                JSArray files = new JSArray();
                try (DiskShare diskShare = (DiskShare) session.connectShare(share)) {
                    scanDirectory(diskShare, share, basePath, 0, maxDepth, "", pPort, files);
                }

                JSObject res = new JSObject();
                res.put("proxyPort", pPort);
                res.put("files", files);
                call.resolve(res);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName(), e);
            }
        });
    }

    private void scanDirectory(
        DiskShare diskShare,
        String share,
        String dirPath,
        int depth,
        int maxDepth,
        String parentDirName,
        int pPort,
        JSArray outFiles
    ) {
        if (!dirPath.isEmpty() && !diskShare.folderExists(dirPath)) {
            return;
        }
        for (FileIdBothDirectoryInformation item : diskShare.list(dirPath)) {
            String name = item.getFileName();
            if (".".equals(name) || "..".equals(name) || name.startsWith(".") || name.startsWith("@") || name.startsWith("#") || name.startsWith("$")) {
                continue;
            }
            String fullPath = dirPath.isEmpty() ? name : (dirPath + "\\" + name);
            boolean isDir = (item.getFileAttributes() & FileAttributes.FILE_ATTRIBUTE_DIRECTORY.getValue()) != 0;
            if (isDir) {
                if (depth < maxDepth) {
                    scanDirectory(diskShare, share, fullPath, depth + 1, maxDepth, name, pPort, outFiles);
                }
            } else if (isVideoFile(name)) {
                try {
                    String streamUrl = "http://127.0.0.1:" + pPort + "/stream?share="
                        + URLEncoder.encode(share, "UTF-8")
                        + "&path=" + URLEncoder.encode(fullPath, "UTF-8");
                    JSObject f = new JSObject();
                    f.put("name", name);
                    f.put("path", fullPath);
                    f.put("parentDir", parentDirName);
                    f.put("share", share);
                    f.put("size", item.getEndOfFile());
                    f.put("streamUrl", streamUrl);
                    outFiles.put(f);
                } catch (Exception ignored) {
                }
            }
        }
    }

    private boolean isVideoFile(String name) {
        int dot = name.lastIndexOf('.');
        if (dot == -1) return false;
        return VIDEO_EXTS.contains(name.substring(dot).toLowerCase(Locale.US));
    }

    private String normalizeSmbPath(String raw) {
        if (raw == null) return "";
        String cleaned = raw.trim().replace('/', '\\');
        while (cleaned.startsWith("\\")) cleaned = cleaned.substring(1);
        while (cleaned.endsWith("\\")) cleaned = cleaned.substring(0, cleaned.length() - 1);
        return cleaned;
    }

    private void handleProxyClient(Socket client) {
        try (Socket socket = client) {
            socket.setSoTimeout(30000);
            BufferedReader reader = new BufferedReader(
                new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII)
            );
            String requestLine = reader.readLine();
            if (requestLine == null || requestLine.isEmpty()) return;

            String[] reqParts = requestLine.split(" ");
            if (reqParts.length < 2) return;
            String method = reqParts[0].toUpperCase(Locale.US);
            String target = reqParts[1];

            Map<String, String> headers = new HashMap<>();
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) {
                int idx = line.indexOf(':');
                if (idx > 0) {
                    headers.put(line.substring(0, idx).trim().toLowerCase(Locale.US), line.substring(idx + 1).trim());
                }
            }

            OutputStream out = socket.getOutputStream();
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                out.write("HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                return;
            }

            Map<String, String> query = parseQuery(target);
            String share = query.get("share");
            String path = query.get("path");
            if (share == null || path == null || activeHost.isEmpty()) {
                out.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                return;
            }

            DiskShare diskShare;
            try {
                diskShare = getSharedDiskShare(share);
            } catch (Exception e) {
                resetSharedSmb();
                diskShare = getSharedDiskShare(share);
            }

            try (File file = diskShare.openFile(
                     path,
                     EnumSet.of(AccessMask.GENERIC_READ),
                     null,
                     SMB2ShareAccess.ALL,
                     SMB2CreateDisposition.FILE_OPEN,
                     null
                 )) {
                long totalSize = file.getFileInformation().getStandardInformation().getEndOfFile();
                long start = 0;
                long end = totalSize > 0 ? totalSize - 1 : 0;
                boolean hasRange = false;

                String rangeHeader = headers.get("range");
                if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                    hasRange = true;
                    String[] rangeParts = rangeHeader.substring(6).split("-", 2);
                    if (!rangeParts[0].isEmpty()) {
                        start = Long.parseLong(rangeParts[0].trim());
                    }
                    if (rangeParts.length > 1 && !rangeParts[1].trim().isEmpty()) {
                        end = Math.min(end, Long.parseLong(rangeParts[1].trim()));
                    }
                }

                long contentLength = Math.max(0, end - start + 1);
                StringBuilder resp = new StringBuilder();
                if (hasRange) {
                    resp.append("HTTP/1.1 206 Partial Content\r\n");
                    resp.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(totalSize).append("\r\n");
                } else {
                    resp.append("HTTP/1.1 200 OK\r\n");
                }
                resp.append("Accept-Ranges: bytes\r\n");
                resp.append("Access-Control-Allow-Origin: *\r\n");
                resp.append("Cache-Control: no-cache\r\n");
                resp.append("Content-Type: ").append(guessMimeType(path)).append("\r\n");
                resp.append("Content-Length: ").append(contentLength).append("\r\n");
                resp.append("Connection: close\r\n\r\n");
                out.write(resp.toString().getBytes(StandardCharsets.US_ASCII));

                if ("GET".equals(method) && contentLength > 0) {
                    byte[] buf = new byte[65536];
                    long offset = start;
                    long remaining = contentLength;
                    while (remaining > 0) {
                        int toRead = (int) Math.min(buf.length, remaining);
                        int read = file.read(buf, offset, 0, toRead);
                        if (read <= 0) break;
                        out.write(buf, 0, read);
                        offset += read;
                        remaining -= read;
                    }
                }
                out.flush();
            }
        } catch (Exception ignored) {
        }
    }

    private Map<String, String> parseQuery(String target) {
        Map<String, String> map = new HashMap<>();
        int q = target.indexOf('?');
        if (q == -1) return map;
        String qs = target.substring(q + 1);
        for (String pair : qs.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0) {
                try {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                } catch (Exception ignored) {
                }
            }
        }
        return map;
    }

    private String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4";
        if (lower.endsWith(".webm")) return "video/webm";
        if (lower.endsWith(".mkv")) return "video/x-matroska";
        if (lower.endsWith(".mov")) return "video/quicktime";
        if (lower.endsWith(".avi")) return "video/x-msvideo";
        return "application/octet-stream";
    }
}
