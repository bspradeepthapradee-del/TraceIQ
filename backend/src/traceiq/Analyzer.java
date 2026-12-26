package traceiq;

import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;

/** TraceIQ engine: parse logs, detect causes with rules + Naive Bayes ML, then prioritise. */
final class Analyzer {
    record Event(String ts, String level, String service, String code, String msg, String raw) {}
    record Rule(String id, String cause, String category, Pattern rx, double weight, String fix) {}
    record Info(String key, String cause, String category, String method, double confidence, String fix) {}

    // Text logs: [ts] [LEVEL] [service] msg | ts LEVEL service CODE msg | ISO ts with ms/zone |
    // "ts [thread] LEVEL logger - msg" (Java style) | "ts LEVEL service: msg" (Python style)
    private static final Pattern LOG = Pattern.compile(
        "^\\[?(?<ts>\\d{4}-\\d{2}-\\d{2}[ T]\\d{2}:\\d{2}:\\d{2})(?:[.,]\\d+)?(?:Z|[+-]\\d{2}:?\\d{2})?\\]?\\s+"
        + "(?:\\[(?<thr>[^\\]]+)\\]\\s+)?"
        + "\\[?(?<level>(?i:DEBUG|TRACE|INFO|WARNING|WARN|ERROR|SEVERE|FATAL|CRITICAL))\\]?\\s+"
        + "(?:\\[(?<svc1>[^\\]]+)\\]|(?<svc2>[\\w.\\-]+))\\s*(?:[:\\-]\\s+)?"
        + "(?:(?<code>[A-Z][A-Z0-9_]{2,})\\s+)?(?<msg>.*)$");
    private static final Pattern TS = Pattern.compile("(\\d{4}-\\d{2}-\\d{2})[ T](\\d{2}:\\d{2}:\\d{2})");
    private static final DateTimeFormatter FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final Map<String, Double> SEVERITY = Map.of(
        "DEBUG", 0.0, "TRACE", 0.0, "INFO", 0.0, "WARN", 0.4, "WARNING", 0.4,
        "ERROR", 0.7, "SEVERE", 0.7, "FATAL", 1.0, "CRITICAL", 1.0);

    private static Rule rule(String id, String cause, String cat, String rx, double w, String fix) {
        return new Rule(id, cause, cat, Pattern.compile(rx, Pattern.CASE_INSENSITIVE), w, fix);
    }

    static final List<Rule> RULES = List.of(
        rule("db_timeout", "Database connection timeout / pool exhaustion", "Database",
            "(timeout|timed out).*(db|database|sql|postgres|mysql|pool)|ERR_DB|pool exhausted", 0.9,
            "Check DB health, connection pool size, slow queries and locks."),
        rule("deadlock", "Database deadlock", "Database", "deadlock", 0.8,
            "Review transaction ordering and add retries with backoff."),
        rule("conn_refused", "Dependent service unreachable", "Network",
            "connection refused|ECONNREFUSED|no route to host|ERR_CONN", 0.9,
            "Verify the target service is running and reachable (DNS, ports, firewall)."),
        rule("upstream_5xx", "Upstream service returning 5xx", "Dependency",
            "\\b(502|503|504)\\b|bad gateway|service unavailable|upstream", 0.4,
            "Inspect the upstream service logs; add a circuit breaker and retries."),
        rule("oom", "Memory exhaustion", "Resource",
            "out ?of ?memory|\\bOOM\\b|heap space|memory limit|ERR_MEM|gc overhead", 0.95,
            "Check for leaks, raise memory limits, review recent deployments."),
        rule("disk_full", "Disk space exhausted", "Resource", "no space left|disk full|ERR_DISK", 0.9,
            "Free disk space, rotate logs, add disk usage alerts."),
        rule("null_ref", "Null / undefined reference in code", "Code defect",
            "NullPointer|null reference|TypeError|undefined is not|AttributeError|KeyError|NoneType", 0.6,
            "Add null checks and validate inputs near the failing stack frame."),
        rule("auth_fail", "Authentication / authorisation failure", "Security",
            "\\b(401|403)\\b|unauthori[sz]ed|forbidden|token (expired|invalid)|ERR_AUTH", 0.6,
            "Check token expiry, key rotation and service credentials."),
        rule("config_missing", "Missing or invalid configuration", "Configuration",
            "missing (config|env)|env(ironment)? variable.*not set|invalid config|ERR_CONFIG", 0.7,
            "Verify environment variables and config files for the failing deployment."),
        rule("rate_limit", "Rate limit exceeded", "Dependency", "\\b429\\b|rate limit|too many requests", 0.5,
            "Throttle callers, add backoff, or raise the quota."));

    // ---- Training data for the Naive Bayes classifier (AI/ML part)
    private static final String[][] TRAIN = {
        {"query took too long database lock wait", "Database"},
        {"sql transaction rolled back constraint violation", "Database"},
        {"cannot acquire connection from pool", "Database"},
        {"socket hang up dns lookup failed host unreachable", "Network"},
        {"tls handshake failed network unreachable", "Network"},
        {"read timeout while calling remote host", "Network"},
        {"gc overhead limit exceeded allocation failed", "Resource"},
        {"cpu usage high thread pool saturated", "Resource"},
        {"file descriptor limit reached too many open files", "Resource"},
        {"unexpected exception in handler index out of range", "Code defect"},
        {"failed to parse json unexpected token", "Code defect"},
        {"assertion failed invalid state in function", "Code defect"},
        {"invalid credentials signature verification failed", "Security"},
        {"permission denied access token rejected", "Security"},
        {"property not found in settings file", "Configuration"},
        {"feature flag misconfigured wrong port in settings", "Configuration"},
        {"downstream api returned error response", "Dependency"},
        {"payment gateway failed to respond retries exhausted", "Dependency"},
        {"message queue consumer lag broker error", "Dependency"}};

    private static final Pattern WORD = Pattern.compile("[a-z]{3,}");

    private static List<String> tokenize(String t) {
        List<String> out = new ArrayList<>();
        Matcher m = WORD.matcher(t.toLowerCase());
        while (m.find()) out.add(m.group());
        return out;
    }

    /** Multinomial Naive Bayes with Laplace smoothing. */
    static final class NaiveBayes {
        private final Map<String, Integer> classes = new HashMap<>();
        private final Map<String, Map<String, Integer>> words = new HashMap<>();
        private final Set<String> vocab = new HashSet<>();

        NaiveBayes(String[][] data) {
            for (String[] d : data) {
                classes.merge(d[1], 1, Integer::sum);
                for (String w : tokenize(d[0])) {
                    words.computeIfAbsent(d[1], k -> new HashMap<>()).merge(w, 1, Integer::sum);
                    vocab.add(w);
                }
            }
        }

        /** Returns {label, probability} or null when no known words are present. */
        Object[] predict(String text) {
            List<String> toks = tokenize(text).stream().filter(vocab::contains).toList();
            if (toks.isEmpty()) return null;
            int total = classes.values().stream().mapToInt(Integer::intValue).sum();
            Map<String, Double> logp = new HashMap<>();
            for (String c : classes.keySet()) {
                Map<String, Integer> wc = words.getOrDefault(c, Map.of());
                int n = wc.values().stream().mapToInt(Integer::intValue).sum();
                double s = Math.log((double) classes.get(c) / total);
                for (String t : toks) s += Math.log((wc.getOrDefault(t, 0) + 1.0) / (n + vocab.size()));
                logp.put(c, s);
            }
            double max = Collections.max(logp.values());
            double z = 0;
            for (double v : logp.values()) z += Math.exp(v - max);
            String best = Collections.max(logp.entrySet(), Map.Entry.comparingByValue()).getKey();
            return new Object[] {best, 1.0 / z};
        }
    }

    static final Path TRAIN_FILE = Paths.get("data", "training.csv");
    private static final List<String[]> EXAMPLES = new ArrayList<>();
    private static volatile NaiveBayes MODEL;

    static {
        try {
            if (Files.exists(TRAIN_FILE)) EXAMPLES.addAll(readCsv(Files.readString(TRAIN_FILE)));
        } catch (Exception ignored) { }
        if (EXAMPLES.isEmpty()) EXAMPLES.addAll(Arrays.asList(TRAIN));
        MODEL = new NaiveBayes(EXAMPLES.toArray(new String[0][]));
    }

    /** Reads "label,text" lines; skips blanks, comments (#) and a header row. */
    static List<String[]> readCsv(String csv) {
        List<String[]> out = new ArrayList<>();
        for (String line : csv.split("\\R")) {
            line = line.trim();
            int i = line.indexOf(',');
            if (line.isEmpty() || line.startsWith("#") || i < 1) continue;
            String label = line.substring(0, i).trim(), text = line.substring(i + 1).trim();
            if (text.length() >= 2 && text.startsWith("\"") && text.endsWith("\""))
                text = text.substring(1, text.length() - 1);
            if (label.equalsIgnoreCase("label") && text.equalsIgnoreCase("text")) continue;
            if (label.length() <= 40 && !text.isEmpty()) out.add(new String[] {text, label});
        }
        return out;
    }

    /** Adds labelled examples, saves them to data/training.csv and retrains the model. */
    static synchronized int addExamples(String csv) throws IOException {
        List<String[]> add = readCsv(csv);
        if (add.isEmpty()) return 0;
        Files.createDirectories(TRAIN_FILE.toAbsolutePath().getParent());
        StringBuilder sb = new StringBuilder();
        if (!Files.exists(TRAIN_FILE)) {
            sb.append("label,text\n");
            for (String[] e : EXAMPLES) sb.append(e[1]).append(',').append(e[0]).append('\n');
        }
        for (String[] e : add) sb.append(e[1]).append(',').append(e[0]).append('\n');
        Files.writeString(TRAIN_FILE, sb.toString(), StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        EXAMPLES.addAll(add);
        MODEL = new NaiveBayes(EXAMPLES.toArray(new String[0][]));
        return add.size();
    }

    static int exampleCount() { return EXAMPLES.size(); }
    static int classCount() { return MODEL.classes.size(); }

    /** Normalise variable parts so identical failures group together. */
    static String preprocess(String msg) {
        return msg.replaceAll("(?i)0x[0-9a-f]+", "<hex>")
            .replaceAll("(?i)\\b[0-9a-f]{8}-[0-9a-f-]{27}\\b", "<uuid>")
            .replaceAll("(?i)\\b\\d+(\\.\\d+)?(ms|s|mb|gb)?\\b", "<n>").trim();
    }

    static List<Event> parse(String text, int[] skipped) {
        List<Event> events = new ArrayList<>();
        for (String line : text.split("\\R")) {
            String t = line.trim();
            if (t.isEmpty()) continue;
            Event ev = t.startsWith("{") ? fromJson(t) : fromText(t);
            if (ev != null) { events.add(ev); continue; }
            // Stack-trace / continuation lines are attached to the previous event.
            boolean cont = !events.isEmpty() && (Character.isWhitespace(line.charAt(0))
                || t.startsWith("at ") || t.startsWith("Caused by") || t.startsWith("..."));
            if (cont) {
                Event p = events.remove(events.size() - 1);
                String msg = p.msg().length() < 600 ? p.msg() + " | " + t : p.msg();
                events.add(new Event(p.ts(), p.level(), p.service(), p.code(), msg, p.raw()));
            } else skipped[0]++;
        }
        return events;
    }

    private static Event fromText(String t) {
        Matcher m = LOG.matcher(t);
        if (!m.matches()) return null;
        String svc = m.group("svc1") != null ? m.group("svc1") : m.group("svc2");
        return new Event(m.group("ts").replace('T', ' '), m.group("level").toUpperCase(), svc,
            m.group("code") == null ? "" : m.group("code"), m.group("msg"), t);
    }

    /** JSON-lines logs, e.g. {"timestamp":"...","level":"error","service":"x","message":"..."} */
    private static Event fromJson(String t) {
        Map<String, String> m = Json.parseFlat(t);
        if (m == null) return null;
        String ts = pick(m, "timestamp", "time", "ts", "@timestamp", "date");
        String level = pick(m, "level", "severity", "lvl", "loglevel");
        String msg = pick(m, "message", "msg", "error", "text");
        if (ts == null || level == null || msg == null) return null;
        Matcher tm = TS.matcher(ts);
        level = level.toUpperCase();
        if (!tm.find() || !SEVERITY.containsKey(level)) return null;
        String svc = pick(m, "service", "app", "logger", "component", "source");
        String code = pick(m, "code", "error_code", "errorcode");
        return new Event(tm.group(1) + " " + tm.group(2), level, svc == null ? "unknown" : svc,
            code == null ? "" : code, msg, t);
    }

    private static String pick(Map<String, String> m, String... keys) {
        for (String k : keys)
            for (var e : m.entrySet())
                if (e.getKey().equalsIgnoreCase(k) && !e.getValue().isBlank()) return e.getValue();
        return null;
    }

    static Info classify(Event e, List<Rule> rules) {
        String text = e.code() + " " + e.msg();
        for (Rule r : rules)
            if (r.rx().matcher(text).find())
                return new Info(r.id(), r.cause(), r.category(), "rule", 0.9, r.fix());
        Object[] p = MODEL.predict(preprocess(e.msg()));
        if (p != null) {
            String cat = (String) p[0];
            return new Info("ml_" + cat, "Possible " + cat.toLowerCase() + " issue (unfamiliar pattern)", cat,
                "ml", round2((Double) p[1]), "Pattern not covered by rules; review evidence manually.");
        }
        return new Info("unknown", "Unclassified failure", "Unknown", "none", 0.2,
            "Collect more context for this failure.");
    }

    private static double round2(double x) { return Math.round(x * 100) / 100.0; }
    private static double round3(double x) { return Math.round(x * 1000) / 1000.0; }
    private static long secs(String ts) { return LocalDateTime.parse(ts, FMT).toEpochSecond(ZoneOffset.UTC); }

    // Extra rules per analysis mode (checked before the base rules)
    private static final List<Rule> PERF = List.of(
        rule("pool_sat", "Thread / connection pool saturation", "Performance",
            "pool (exhausted|saturated|full)|queue full|no free (threads|workers)|rejected execution", 0.9,
            "Raise or tune pool sizes, find slow callers holding threads, and add back-pressure."),
        rule("gc_pause", "Long garbage-collection pauses", "Performance", "gc pause|garbage collect|stop-the-world", 0.8,
            "Check heap sizing and allocation rate; tune the collector or fix the leak."),
        rule("slow_resp", "Slow responses / high latency", "Performance",
            "(took|latency|duration|response time|elapsed)\\D{0,20}\\d{3,}\\s?ms|slow (query|request|response)", 0.7,
            "Profile the slow endpoint, check slow queries and downstream calls."));
    private static final List<Rule> SEC = List.of(
        rule("brute_force", "Repeated failed logins (possible brute force)", "Security",
            "failed (login|password|authentication)|invalid password|too many (failed|login)", 0.9,
            "Lock or rate-limit the account and source IP, and review access logs."),
        rule("injection", "Suspicious injection / traversal request", "Security",
            "union select|or 1=1|<script|\\.\\./\\.\\./|sql injection", 0.95,
            "Block the source, use parameterised queries and review the affected endpoint."));
    private static final List<Rule> CODE = List.of(
        rule("index_oob", "Index out of bounds", "Code defect", "IndexOutOfBounds|out of range", 0.6,
            "Check array/list bounds at the failing frame."),
        rule("class_cast", "Invalid type cast", "Code defect", "ClassCastException", 0.6,
            "Verify the runtime type before casting."),
        rule("stack_overflow", "Stack overflow (runaway recursion)", "Code defect", "StackOverflowError|maximum recursion", 0.8,
            "Look for missing base cases or cyclic calls in the repeated frames."));

    static Map<String, Object> analyze(String text) { return analyze(text, "log"); }

    static Map<String, Object> analyze(String text, String mode) {
        List<Rule> rules = new ArrayList<>(mode.equals("performance") ? PERF
            : mode.equals("security") ? SEC : mode.equals("code") ? CODE : List.<Rule>of());
        rules.addAll(RULES);
        double threshold = mode.equals("performance") || mode.equals("security") ? 0.4 : 0.7;
        int[] skipped = {0};
        List<Event> events = parse(text, skipped);
        if (events.isEmpty() && !text.isBlank()) {   // e.g. a bare stack trace without timestamps
            String flat = text.trim().replaceAll("\\s+", " ");
            events.add(new Event(LocalDateTime.now().format(FMT), "ERROR", "stack-trace", "",
                flat.length() > 800 ? flat.substring(0, 800) : flat, text.trim().lines().findFirst().orElse("")));
            skipped[0] = 0;
        }
        List<Event> failures = events.stream().filter(e -> SEVERITY.get(e.level()) >= threshold).toList();

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("total_events", events.size());
        summary.put("lines", (int) text.lines().filter(l -> !l.isBlank()).count());
        summary.put("failures", failures.size());
        summary.put("skipped_lines", skipped[0]);
        Map<String, Object> result = new LinkedHashMap<>();
        if (failures.isEmpty()) {
            summary.put("services", 0);
            result.put("severity", "Healthy");
            result.put("summary", summary);
            result.put("causes", List.of());
            result.put("services", List.of());
            result.put("timeline", List.of());
            return result;
        }

        String t0 = failures.stream().map(Event::ts).min(String::compareTo).get();
        String t1 = failures.stream().map(Event::ts).max(String::compareTo).get();
        Map<String, List<Event>> groups = new LinkedHashMap<>();
        Map<String, Info> infos = new HashMap<>();
        for (Event e : failures) {
            Info info = classify(e, rules);
            infos.putIfAbsent(info.key(), info);
            groups.computeIfAbsent(info.key(), k -> new ArrayList<>()).add(e);
        }

        int maxFreq = groups.values().stream().mapToInt(List::size).max().getAsInt();
        Set<String> allServices = new HashSet<>();
        failures.forEach(e -> allServices.add(e.service()));
        Map<String, Double> ruleWeight = new HashMap<>();
        rules.forEach(r -> ruleWeight.put(r.id(), r.weight()));

        List<Map<String, Object>> causes = new ArrayList<>();
        for (var g : groups.entrySet()) {
            List<Event> evs = g.getValue().stream().sorted(Comparator.comparing(Event::ts)).toList();
            Info info = infos.get(g.getKey());
            TreeSet<String> services = new TreeSet<>();
            double maxSev = 0;
            for (Event e : evs) { services.add(e.service()); maxSev = Math.max(maxSev, SEVERITY.get(e.level())); }
            double severity = maxSev * 0.5 + ruleWeight.getOrDefault(g.getKey(), 0.4) * 0.5;
            double frequency = (double) evs.size() / maxFreq;
            double impact = (double) services.size() / allServices.size();
            String first = evs.get(0).ts();
            // Earlier failures are more likely to be the origin of cascading errors.
            double earliness = t0.equals(t1) ? 1.0
                : 1.0 - (double) (secs(first) - secs(t0)) / Math.max(1, secs(t1) - secs(t0));
            double score = 0.3 * severity + 0.15 * frequency + 0.2 * impact + 0.35 * earliness;
            score = round3(score * (0.6 + 0.4 * info.confidence()));

            Map<String, Object> factors = new LinkedHashMap<>();
            factors.put("severity", round2(severity));
            factors.put("frequency", round2(frequency));
            factors.put("impact", round2(impact));
            factors.put("earliness", round2(earliness));
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("id", g.getKey());
            c.put("cause", info.cause());
            c.put("category", info.category());
            c.put("detected_by", info.method());
            c.put("confidence", info.confidence());
            c.put("score", score);
            c.put("priority", score >= 0.6 ? "High" : score >= 0.4 ? "Medium" : "Low");
            c.put("occurrences", evs.size());
            c.put("services", new ArrayList<>(services));
            c.put("first_seen", first);
            c.put("last_seen", evs.get(evs.size() - 1).ts());
            c.put("suggested_fix", info.fix());
            c.put("factors", factors);
            c.put("evidence", evs.stream().limit(3).map(Event::raw).toList());
            causes.add(c);
        }
        causes.sort((a, b) -> Double.compare((Double) b.get("score"), (Double) a.get("score")));

        Map<String, Integer> svcCount = new HashMap<>();
        failures.forEach(e -> svcCount.merge(e.service(), 1, Integer::sum));
        List<Map<String, Object>> svc = svcCount.entrySet().stream()
            .sorted((a, b) -> b.getValue() - a.getValue())
            .map(e -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("service", e.getKey());
                m.put("failures", e.getValue());
                return m;
            }).toList();
        List<Map<String, Object>> timeline = failures.stream().sorted(Comparator.comparing(Event::ts)).limit(25)
            .map(e -> {
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("ts", e.ts());
                m.put("service", e.service());
                m.put("level", e.level());
                m.put("msg", e.msg());
                return m;
            }).toList();

        summary.put("services", allServices.size());
        summary.put("window", List.of(t0, t1));
        boolean fatal = failures.stream().anyMatch(e -> SEVERITY.get(e.level()) >= 1.0);
        result.put("severity", fatal || (Double) causes.get(0).get("score") >= 0.85
            ? "Critical" : (String) causes.get(0).get("priority"));
        result.put("summary", summary);
        result.put("causes", causes);
        result.put("services", svc);
        result.put("timeline", timeline);
        return result;
    }
}
