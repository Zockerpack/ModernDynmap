package org.dynmap.servlet;

import java.io.IOException;
import java.nio.charset.Charset;

import javax.servlet.ServletException;
import javax.servlet.http.HttpServlet;
import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;

import org.dynmap.Log;
import org.dynmap.ServerStatsRecorder;
import org.dynmap.web.HttpField;

/**
 * GET /up/serverstats?from=&lt;ms&gt;&amp;to=&lt;ms&gt; - recorded server stats samples as JSON
 * (defaults: the last 24 hours, at most 31 days per request).
 */
@SuppressWarnings("serial")
public class ServerStatsServlet extends HttpServlet {
    private static final long DAY = 24L * 3600 * 1000;
    private final ServerStatsRecorder recorder;
    private final Charset cs_utf8 = Charset.forName("UTF-8");

    public ServerStatsServlet(ServerStatsRecorder recorder) {
        this.recorder = recorder;
    }

    private static long param(HttpServletRequest req, String name, long def) {
        try {
            String v = req.getParameter(name);
            return v != null ? Long.parseLong(v) : def;
        } catch (NumberFormatException e) {
            return def;
        }
    }

    @Override
    protected void doGet(HttpServletRequest req, HttpServletResponse resp) throws ServletException, IOException {
        long to = param(req, "to", System.currentTimeMillis() + 60000);
        long from = param(req, "from", to - DAY);
        if (to - from > 31 * DAY) from = to - 31 * DAY;
        byte[] bytes;
        try {
            bytes = recorder.query(from, to).toJSONString().getBytes(cs_utf8);
        } catch (Exception e) {
            Log.warning("Server stats query failed: " + e);
            resp.sendError(500);
            return;
        }
        resp.addHeader(HttpField.ContentType, "application/json; charset=utf-8");
        resp.addHeader(HttpField.CacheControl, "no-cache");
        resp.addHeader(HttpField.ContentLength, Integer.toString(bytes.length));
        resp.getOutputStream().write(bytes);
    }
}
