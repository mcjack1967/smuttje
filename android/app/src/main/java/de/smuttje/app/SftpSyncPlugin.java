package de.smuttje.app;

import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.jcraft.jsch.ChannelSftp;
import com.jcraft.jsch.JSch;
import com.jcraft.jsch.JSchException;
import com.jcraft.jsch.Session;
import com.jcraft.jsch.SftpATTRS;
import com.jcraft.jsch.SftpException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Properties;
import java.util.Vector;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "SftpSync")
public class SftpSyncPlugin extends Plugin {
    private static final int CONNECT_TIMEOUT_MS = 8000;
    private final ExecutorService executor = Executors.newCachedThreadPool();

    private interface SftpWork<T> {
        T run(ChannelSftp sftp, String root) throws Exception;
    }

    private static boolean isLocalNetworkAddress(InetAddress addr) {
        if (addr.isLoopbackAddress() || addr.isLinkLocalAddress() || addr.isSiteLocalAddress()) {
            return true;
        }
        byte[] b = addr.getAddress();
        if (addr instanceof Inet4Address && b.length == 4) {
            int first = b[0] & 0xFF;
            int second = b[1] & 0xFF;
            // 100.64.0.0/10 (Tailscale / WireGuard / CGNAT VPN)
            if (first == 100 && second >= 64 && second <= 127) return true;
            return false;
        }
        if (b.length == 16) {
            int first = b[0] & 0xFF;
            // fc00::/7 (IPv6 Unique Local Address)
            return (first & 0xFE) == 0xFC;
        }
        return false;
    }

    private static String resolveLocalHost(String rawHost) throws Exception {
        String host = rawHost == null ? "" : rawHost.trim().replaceAll("^\\[|\\]$", "");
        if (host.isEmpty()) throw new IllegalArgumentException("SFTP host is required");
        InetAddress[] addresses;
        try {
            addresses = InetAddress.getAllByName(host);
        } catch (UnknownHostException e) {
            throw new IllegalStateException("NAS_UNREACHABLE: " + e.getMessage(), e);
        }
        if (addresses.length == 0) {
            throw new IllegalStateException("NAS_UNREACHABLE: Host could not be resolved");
        }
        for (InetAddress addr : addresses) {
            if (!isLocalNetworkAddress(addr)) {
                throw new SecurityException("NAS_LOCAL_ONLY: Host resolved to non-local address " + addr.getHostAddress());
            }
        }
        return addresses[0].getHostAddress();
    }

    private static String normalizeRoot(String remotePath) {
        String p = (remotePath == null ? "/" : remotePath.trim()).replace('\\', '/');
        if (!p.startsWith("/")) p = "/" + p;
        while (p.contains("//")) p = p.replace("//", "/");
        if (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        return p;
    }

    private static String joinRemote(String root, String relPath) {
        String clean = (relPath == null ? "" : relPath).replace('\\', '/');
        while (clean.startsWith("/")) clean = clean.substring(1);
        for (String part : clean.split("/")) {
            if ("..".equals(part) || ".".equals(part)) {
                throw new IllegalArgumentException("Invalid SFTP path traversal");
            }
        }
        if (clean.isEmpty()) return root;
        return "/".equals(root) ? "/" + clean : root + "/" + clean;
    }

    private static String formatError(Throwable e) {
        String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
        if (msg.startsWith("NAS_UNREACHABLE:") || msg.startsWith("NAS_LOCAL_ONLY:") || msg.startsWith("AUTH_ERROR:")) {
            return msg;
        }
        if (e instanceof JSchException) {
            String lower = msg.toLowerCase();
            if (lower.contains("auth fail") || lower.contains("auth cancel")) {
                return "AUTH_ERROR: " + msg;
            }
            if (lower.contains("timeout") || lower.contains("unreachable") || lower.contains("refused")
                    || lower.contains("unknownhost") || lower.contains("no route") || lower.contains("socket")) {
                return "NAS_UNREACHABLE: " + msg;
            }
        }
        return msg;
    }

    private <T> T withSftp(PluginCall call, SftpWork<T> work) throws Exception {
        String host = call.getString("host", "");
        int port = call.getInt("port", 22);
        String user = call.getString("user", "");
        String password = call.getString("password", "");
        String remotePath = call.getString("remotePath", "/");

        String ip = resolveLocalHost(host);
        String root = normalizeRoot(remotePath);

        JSch jsch = new JSch();
        Session session = null;
        ChannelSftp channel = null;
        try {
            session = jsch.getSession(user, ip, port);
            session.setPassword(password);
            Properties props = new Properties();
            props.put("StrictHostKeyChecking", "no");
            props.put("PreferredAuthentications", "password,keyboard-interactive");
            session.setConfig(props);
            session.connect(CONNECT_TIMEOUT_MS);
            channel = (ChannelSftp) session.openChannel("sftp");
            channel.connect(CONNECT_TIMEOUT_MS);
            return work.run(channel, root);
        } finally {
            if (channel != null && channel.isConnected()) channel.disconnect();
            if (session != null && session.isConnected()) session.disconnect();
        }
    }

    private static String versionOf(SftpATTRS attrs) {
        return (((long) attrs.getMTime()) * 1000L) + ":" + attrs.getSize();
    }

    @PluginMethod
    public void test(PluginCall call) {
        executor.execute(() -> {
            try {
                withSftp(call, (sftp, root) -> {
                    SftpATTRS st = sftp.stat(root);
                    if (!st.isDir()) throw new IllegalStateException("Remote SFTP path is not a directory: " + root);
                    return null;
                });
                call.resolve();
            } catch (Exception e) {
                call.reject(formatError(e));
            }
        });
    }

    private void walk(ChannelSftp sftp, String root, String dirPath, String prefix, JSArray out) throws SftpException {
        @SuppressWarnings("unchecked")
        Vector<ChannelSftp.LsEntry> items = sftp.ls(dirPath);
        for (ChannelSftp.LsEntry item : items) {
            String name = item.getFilename();
            if (".".equals(name) || "..".equals(name)) continue;
            if (name.startsWith(".") && !".recipe-app".equals(name)) continue;
            String relPath = prefix.isEmpty() ? name : prefix + "/" + name;
            boolean isDir = item.getAttrs().isDir();
            JSObject entry = new JSObject();
            entry.put("path", relPath);
            entry.put("name", name);
            entry.put("isDirectory", isDir);
            entry.put("modifiedTime", isDir ? "" : versionOf(item.getAttrs()));
            out.put(entry);
            if (isDir) {
                walk(sftp, root, joinRemote(root, relPath), relPath, out);
            }
        }
    }

    @PluginMethod
    public void list(PluginCall call) {
        executor.execute(() -> {
            try {
                JSArray entries = withSftp(call, (sftp, root) -> {
                    JSArray out = new JSArray();
                    walk(sftp, root, root, "", out);
                    return out;
                });
                JSObject result = new JSObject();
                result.put("entries", entries);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(formatError(e));
            }
        });
    }

    @PluginMethod
    public void mkdir(PluginCall call) {
        String relPath = call.getString("relPath", "");
        executor.execute(() -> {
            try {
                withSftp(call, (sftp, root) -> {
                    String current = root;
                    for (String part : relPath.replace('\\', '/').split("/")) {
                        if (part.isEmpty()) continue;
                        current = joinRemote(current, part);
                        try {
                            SftpATTRS st = sftp.stat(current);
                            if (!st.isDir()) throw new IllegalStateException("Path is not a directory: " + current);
                        } catch (SftpException e) {
                            if (e.id == ChannelSftp.SSH_FX_NO_SUCH_FILE) {
                                sftp.mkdir(current);
                            } else {
                                throw e;
                            }
                        }
                    }
                    return null;
                });
                call.resolve();
            } catch (Exception e) {
                call.reject(formatError(e));
            }
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        String relPath = call.getString("relPath", "");
        executor.execute(() -> {
            try {
                String dataBase64 = withSftp(call, (sftp, root) -> {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    sftp.get(joinRemote(root, relPath), out);
                    return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                });
                JSObject result = new JSObject();
                result.put("dataBase64", dataBase64);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(formatError(e));
            }
        });
    }

    @PluginMethod
    public void write(PluginCall call) {
        String relPath = call.getString("relPath", "");
        String dataBase64 = call.getString("dataBase64", "");
        executor.execute(() -> {
            try {
                byte[] bytes = Base64.decode(dataBase64, Base64.DEFAULT);
                String modifiedTime = withSftp(call, (sftp, root) -> {
                    String full = joinRemote(root, relPath);
                    sftp.put(new ByteArrayInputStream(bytes), full, ChannelSftp.OVERWRITE);
                    return versionOf(sftp.stat(full));
                });
                JSObject result = new JSObject();
                result.put("modifiedTime", modifiedTime);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(formatError(e));
            }
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String relPath = call.getString("relPath", "");
        executor.execute(() -> {
            try {
                withSftp(call, (sftp, root) -> {
                    try {
                        sftp.rm(joinRemote(root, relPath));
                    } catch (SftpException e) {
                        if (e.id != ChannelSftp.SSH_FX_NO_SUCH_FILE) throw e;
                    }
                    return null;
                });
                call.resolve();
            } catch (Exception e) {
                call.reject(formatError(e));
            }
        });
    }
}
