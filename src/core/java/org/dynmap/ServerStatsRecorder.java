package org.dynmap;

import java.io.File;
import java.lang.management.ManagementFactory;
import java.lang.management.OperatingSystemMXBean;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Properties;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import org.json.simple.JSONArray;
import org.json.simple.JSONObject;

/**
 * Samples server statistics once a minute (online players, process CPU usage averaged over the
 * last minute, system load average, JVM heap, disk usage of the dynmap folder's drive) and stores
 * them in dynmap/serverstats.db (SQLite). Served to the web UI by ServerStatsServlet.
 */
public class ServerStatsRecorder {
    private static final long INTERVAL_SEC = 60;

    private final DynmapCore core;
    private final File dbFile;
    private Connection conn;
    private ScheduledExecutorService executor;
    private long lastCpuTime = -1;
    private long lastWallTime;

    public ServerStatsRecorder(DynmapCore core) {
        this.core = core;
        this.dbFile = new File(core.getDataFolder(), "serverstats.db");
    }

    public synchronized boolean start() {
        try {
            /* Driver used directly: DriverManager does not see drivers loaded by the mod class loader */
            conn = new org.sqlite.JDBC().connect("jdbc:sqlite:" + dbFile.getAbsolutePath(), new Properties());
            try (Statement st = conn.createStatement()) {
                st.executeUpdate("CREATE TABLE IF NOT EXISTS stats (" +
                    "time INTEGER PRIMARY KEY, players INTEGER, cpu REAL, sysload REAL, " +
                    "heapused INTEGER, heapmax INTEGER, diskused INTEGER, disktotal INTEGER)");
            }
        } catch (Throwable e) {
            Log.severe("Server stats: cannot open " + dbFile + " - stats disabled", e);
            conn = null;
            return false;
        }
        sampleCpu(); /* establish the CPU baseline */
        executor = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "Dynmap Server Stats");
            t.setDaemon(true);
            return t;
        });
        executor.scheduleAtFixedRate(this::record, INTERVAL_SEC, INTERVAL_SEC, TimeUnit.SECONDS);
        return true;
    }

    public synchronized void stop() {
        if (executor != null) {
            executor.shutdownNow();
            executor = null;
        }
        if (conn != null) {
            try { conn.close(); } catch (SQLException e) { }
            conn = null;
        }
    }

    /** Process CPU usage (0-100, of all cores) since the previous call, or -1 if unavailable. */
    private double sampleCpu() {
        OperatingSystemMXBean os = ManagementFactory.getOperatingSystemMXBean();
        if (!(os instanceof com.sun.management.OperatingSystemMXBean))
            return -1;
        long cpu = ((com.sun.management.OperatingSystemMXBean) os).getProcessCpuTime(); /* ns */
        long wall = System.nanoTime();
        double pct = -1;
        if (lastCpuTime >= 0 && cpu >= 0 && wall > lastWallTime) {
            pct = 100.0 * (cpu - lastCpuTime) / ((double) (wall - lastWallTime) * os.getAvailableProcessors());
            pct = Math.max(0, Math.min(100, pct));
        }
        lastCpuTime = cpu;
        lastWallTime = wall;
        return pct;
    }

    private void record() {
        try {
            int players = core.getServer().getCurrentPlayers();
            double cpu = sampleCpu();
            double load = ManagementFactory.getOperatingSystemMXBean().getSystemLoadAverage();
            Runtime rt = Runtime.getRuntime();
            long heapUsed = rt.totalMemory() - rt.freeMemory();
            long heapMax = rt.maxMemory();
            File df = core.getDataFolder();
            long diskTotal = df.getTotalSpace();
            long diskUsed = diskTotal - df.getUsableSpace();
            synchronized (this) {
                if (conn == null) return;
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT OR REPLACE INTO stats VALUES (?,?,?,?,?,?,?,?)")) {
                    ps.setLong(1, System.currentTimeMillis());
                    ps.setInt(2, players);
                    ps.setDouble(3, cpu);
                    ps.setDouble(4, load);
                    ps.setLong(5, heapUsed);
                    ps.setLong(6, heapMax);
                    ps.setLong(7, diskUsed);
                    ps.setLong(8, diskTotal);
                    ps.executeUpdate();
                }
            }
        } catch (Throwable e) {
            Log.warning("Server stats: failed to record sample: " + e);
        }
    }

    /** Samples with from <= time < to (epoch ms), plus the oldest sample time. */
    @SuppressWarnings("unchecked")
    public synchronized JSONObject query(long from, long to) throws SQLException {
        JSONObject res = new JSONObject();
        JSONArray rows = new JSONArray();
        if (conn != null) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT time,players,cpu,sysload,heapused,heapmax,diskused,disktotal FROM stats " +
                    "WHERE time >= ? AND time < ? ORDER BY time")) {
                ps.setLong(1, from);
                ps.setLong(2, to);
                try (ResultSet rs = ps.executeQuery()) {
                    while (rs.next()) {
                        JSONArray r = new JSONArray();
                        r.add(rs.getLong(1));
                        r.add(rs.getInt(2));
                        r.add(rs.getDouble(3));
                        r.add(rs.getDouble(4));
                        r.add(rs.getLong(5));
                        r.add(rs.getLong(6));
                        r.add(rs.getLong(7));
                        r.add(rs.getLong(8));
                        rows.add(r);
                    }
                }
            }
            try (Statement st = conn.createStatement();
                 ResultSet rs = st.executeQuery("SELECT MIN(time) FROM stats")) {
                if (rs.next() && rs.getObject(1) != null)
                    res.put("first", rs.getLong(1));
            }
        }
        res.put("interval", INTERVAL_SEC * 1000);
        res.put("rows", rows);
        return res;
    }

    /** Deletes all stored samples. Returns the number of rows removed. */
    public synchronized int reset() throws SQLException {
        if (conn == null)
            throw new SQLException("server stats database not open");
        int n;
        try (Statement st = conn.createStatement()) {
            n = st.executeUpdate("DELETE FROM stats");
            st.executeUpdate("VACUUM");
        }
        return n;
    }
}
