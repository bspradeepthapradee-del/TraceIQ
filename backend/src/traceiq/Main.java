package traceiq;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.*;

/** TraceIQ server: REST API under /api and the web page from the ../frontend folder. */
public class Main {
    static final String SAMPLE = """
        2026-12-13 10:15:01 INFO api-gateway ROUTE Request GET /checkout
        2026-12-13 10:15:02 ERROR db-service ERR_DB_TIMEOUT Connection timed out to db-primary after 30000ms
        2026-12-13 10:15:03 ERROR db-service ERR_DB_TIMEOUT Connection pool exhausted (50/50 in use)
        2026-12-13 10:15:04 ERROR order-service ORDER_FAIL Unable to save order 9812: upstream db-service 503
        2026-12-13 10:15:04 ERROR payment-service PAY_FAIL Payment gateway failed to respond, retries exhausted
        2026-12-13 10:15:05 WARN order-service RETRY Retrying order 9813 attempt 2
        2026-12-13 10:15:06 ERROR order-service ORDER_FAIL Unable to save order 9813: upstream db-service 503
        2026-12-13 10:15:07 ERROR api-gateway GW_502 Bad gateway returned to client for /checkout
        2026-12-13 10:15:09 ERROR notification-service NPE NullPointerException at Mailer.send(Mailer.java:88)
        2026-12-13 10:15:12 FATAL cache-service ERR_MEM java.lang.OutOfMemoryError: Java heap space
        2026-12-13 10:15:15 ERROR search-service SRCH_ERR Read timeout while calling remote host ranker-7
        2026-12-13 10:15:18 ERROR api-gateway GW_502 Bad gateway returned to client for /orders
        """;

    static void send(HttpExchange ex, int code, String type, byte[] body) throws IOException {
        ex.getResponseHeaders().set("Content-Type", type);
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type, X-Client-Id");
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
        ex.sendResponseHeaders(code, body.length == 0 ? -1 : body.length);
        if (body.length > 0) ex.getResponseBody().write(body);
        ex.close();
    }

    static void json(HttpExchange ex, int code, Object o) throws IOException {
        send(ex, code, "application/json; charset=utf-8", Json.write(o).getBytes(StandardCharsets.UTF_8));
    }

    /** Wraps a handler: CORS preflight, method check and error handling. */
    static HttpHandler api(String method, HttpHandler h) {
        return ex -> {
            try {
                if (ex.getRequestMethod().equals("OPTIONS")) { send(ex, 204, "text/plain", new byte[0]); return; }
                if (method != null && !ex.getRequestMethod().equals(method)) { json(ex, 405, Map.of("error", "Use " + method + " for this endpoint.")); return; }
                h.handle(ex);
            } catch (Exception e) {
                json(ex, 500, Map.of("error", "Server error: " + e.getMessage()));
            }
        };
    }


    /** No login: each browser sends a random anonymous id so visitors keep separate history. */
    private static final java.util.regex.Pattern CLIENT = java.util.regex.Pattern.compile("[a-f0-9]{8,64}");

    static String user(HttpExchange ex) {
        String id = ex.getRequestHeaders().getFirst("X-Client-Id");
        return id != null && CLIENT.matcher(id).matches() ? id : "guest";
    }

    static String body(HttpExchange ex) throws IOException {
        byte[] raw = ex.getRequestBody().readNBytes(1_000_001);
        return raw.length > 1_000_000 ? null : new String(raw, StandardCharsets.UTF_8);
    }

    static String contentType(String name) {
        if (name.endsWith(".html")) return "text/html; charset=utf-8";
        if (name.endsWith(".css")) return "text/css; charset=utf-8";
        if (name.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (name.endsWith(".svg")) return "image/svg+xml";
        return "application/octet-stream";
    }

    public static void main(String[] args) throws Exception {
        int port = args.length > 0 ? Integer.parseInt(args[0])
            : Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
        // Frontend folder: ../frontend by default (run from the backend folder); override with TRACEIQ_WEB.
        Path web = Paths.get(System.getenv().getOrDefault("TRACEIQ_WEB", "../frontend")).toAbsolutePath().normalize();
        if (!Files.isDirectory(web)) { System.err.println("Frontend folder not found: " + web + "\nRun from the backend folder, or set TRACEIQ_WEB."); return; }
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);

        server.createContext("/api/health", api("GET", ex ->
            json(ex, 200, Map.of("status", "ok", "service", "TraceIQ API", "version", "1.0.0"))));

        server.createContext("/api/sample", api("GET", ex -> json(ex, 200, Map.of("logs", SAMPLE))));

        server.createContext("/api/rules", api("GET", ex -> {
            List<Map<String, Object>> rules = new ArrayList<>();
            for (Analyzer.Rule r : Analyzer.RULES)
                rules.add(Map.of("id", r.id(), "cause", r.cause(), "category", r.category(), "fix", r.fix()));
            json(ex, 200, Map.of("rules", rules));
        }));

        server.createContext("/api/analyze", api("POST", ex -> {
            String u = user(ex);
            String raw = body(ex);
            if (raw == null) { json(ex, 413, Map.of("error", "Logs exceed the 1 MB limit.")); return; }
            String logs = Json.readString(raw, "logs");
            if (logs == null || logs.isBlank()) {
                json(ex, 400, Map.of("error", "Send JSON like {\"logs\": \"<log lines>\"}."));
                return;
            }
            String mode = Json.readString(raw, "mode");
            if (mode == null || !List.of("log", "code", "performance", "security").contains(mode)) mode = "log";
            String title = Json.readString(raw, "title"), env = Json.readString(raw, "environment");
            Map<String, Object> result = Analyzer.analyze(logs, mode);
            result.put("mode", mode);
            result.put("title", title == null || title.isBlank() ? "Untitled analysis" : title.trim());
            result.put("environment", env == null ? "" : env.trim());
            result.put("created", java.time.Instant.now().toString());
            result.put("history_id", Store.save(u, logs, result));
            json(ex, 200, result);
        }));

        server.createContext("/api/history", api(null, ex -> {
            String u = user(ex);
            String path = ex.getRequestURI().getPath(), m = ex.getRequestMethod();
            if (path.equals("/api/history") || path.equals("/api/history/")) {
                if (!m.equals("GET")) { json(ex, 405, Map.of("error", "Use GET.")); return; }
                json(ex, 200, Map.of("items", Store.list(u)));
                return;
            }
            String id = path.substring("/api/history/".length());
            if (m.equals("GET")) {
                String doc = Store.read(u, id);
                if (doc == null) json(ex, 404, Map.of("error", "Analysis not found."));
                else send(ex, 200, "application/json; charset=utf-8", doc.getBytes(StandardCharsets.UTF_8));
            } else if (m.equals("DELETE")) {
                if (Store.delete(u, id)) json(ex, 200, Map.of("deleted", id));
                else json(ex, 404, Map.of("error", "Analysis not found."));
            } else json(ex, 405, Map.of("error", "Use GET or DELETE."));
        }));

        server.createContext("/api/model", api("GET", ex ->
            json(ex, 200, Map.of("examples", Analyzer.exampleCount(), "categories", Analyzer.classCount()))));

        server.createContext("/api/train", api("POST", ex -> {
            String raw = body(ex);
            String csv = raw == null ? null : Json.readString(raw, "csv");
            int added = csv == null ? 0 : Analyzer.addExamples(csv);
            if (added == 0) {
                json(ex, 400, Map.of("error", "No valid examples found. Use one 'label,text' per line."));
                return;
            }
            json(ex, 200, Map.of("added", added, "examples", Analyzer.exampleCount(),
                "categories", Analyzer.classCount()));
        }));

        // Everything else: static web page from the frontend folder
        server.createContext("/", ex -> {
            try {
                String p = ex.getRequestURI().getPath();
                if (p.equals("/")) p = "/index.html";
                Path f = web.resolve(p.substring(1)).normalize();
                if (!f.startsWith(web) || !Files.isRegularFile(f)) {
                    send(ex, 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
                    return;
                }
                send(ex, 200, contentType(f.getFileName().toString()), Files.readAllBytes(f));
            } catch (Exception e) {
                send(ex, 500, "text/plain", "Server error".getBytes(StandardCharsets.UTF_8));
            }
        });

        server.start();
        System.out.println("TraceIQ running at http://localhost:" + port + "  (press Ctrl+C to stop)");
    }
}
