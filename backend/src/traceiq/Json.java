package traceiq;

import java.util.Collection;
import java.util.Map;

/** Minimal JSON writer and string-field reader (no external libraries needed). */
final class Json {
    static String write(Object o) {
        StringBuilder sb = new StringBuilder();
        w(o, sb);
        return sb.toString();
    }

    private static void w(Object o, StringBuilder sb) {
        if (o == null) sb.append("null");
        else if (o instanceof String s) str(s, sb);
        else if (o instanceof Number || o instanceof Boolean) sb.append(o);
        else if (o instanceof Map<?, ?> m) {
            sb.append('{');
            boolean first = true;
            for (var e : m.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                str(String.valueOf(e.getKey()), sb);
                sb.append(':');
                w(e.getValue(), sb);
            }
            sb.append('}');
        } else if (o instanceof Collection<?> c) {
            sb.append('[');
            boolean first = true;
            for (Object x : c) {
                if (!first) sb.append(',');
                first = false;
                w(x, sb);
            }
            sb.append(']');
        } else str(o.toString(), sb);
    }

    private static void str(String s, StringBuilder sb) {
        sb.append('"');
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        sb.append('"');
    }

    /** Reads a top-level string value such as {"logs": "..."}; returns null if missing. */
    static String readString(String j, String key) {
        int i = j.indexOf("\"" + key + "\"");
        if (i < 0) return null;
        i = j.indexOf(':', i);
        if (i < 0) return null;
        i++;
        while (i < j.length() && Character.isWhitespace(j.charAt(i))) i++;
        if (i >= j.length() || j.charAt(i) != '"') return null;
        i++;
        StringBuilder sb = new StringBuilder();
        while (i < j.length()) {
            char c = j.charAt(i++);
            if (c == '"') return sb.toString();
            if (c == '\\' && i < j.length()) {
                char n = j.charAt(i++);
                switch (n) {
                    case 'n' -> sb.append('\n');
                    case 'r' -> sb.append('\r');
                    case 't' -> sb.append('\t');
                    case 'b' -> sb.append('\b');
                    case 'f' -> sb.append('\f');
                    case 'u' -> {
                        sb.append((char) Integer.parseInt(j.substring(i, i + 4), 16));
                        i += 4;
                    }
                    default -> sb.append(n);
                }
            } else sb.append(c);
        }
        return null;
    }

    private static void skipWs(String j, int[] p) {
        while (p[0] < j.length() && Character.isWhitespace(j.charAt(p[0]))) p[0]++;
    }

    /** Reads a JSON string starting at the opening quote; moves p past the closing quote. */
    private static String readStr(String j, int[] p) {
        int i = p[0] + 1;
        StringBuilder sb = new StringBuilder();
        while (i < j.length()) {
            char c = j.charAt(i++);
            if (c == '"') { p[0] = i; return sb.toString(); }
            if (c == '\\' && i < j.length()) {
                char n = j.charAt(i++);
                switch (n) {
                    case 'n' -> sb.append('\n');
                    case 'r' -> sb.append('\r');
                    case 't' -> sb.append('\t');
                    case 'u' -> {
                        if (i + 4 > j.length()) { p[0] = j.length(); return null; }
                        sb.append((char) Integer.parseInt(j.substring(i, i + 4), 16));
                        i += 4;
                    }
                    default -> sb.append(n);
                }
            } else sb.append(c);
        }
        p[0] = j.length();
        return null;
    }

    /** Parses one flat JSON object into key -> text value (nested values are kept as raw text). */
    static Map<String, String> parseFlat(String j) {
        try {
            Map<String, String> out = new java.util.LinkedHashMap<>();
            int[] p = {0};
            int n = j.length();
            skipWs(j, p);
            if (p[0] >= n || j.charAt(p[0]) != '{') return null;
            p[0]++;
            while (true) {
                skipWs(j, p);
                if (p[0] >= n) return null;
                char c = j.charAt(p[0]);
                if (c == '}') return out;
                if (c == ',') { p[0]++; continue; }
                if (c != '"') return null;
                String key = readStr(j, p);
                skipWs(j, p);
                if (key == null || p[0] >= n || j.charAt(p[0]) != ':') return null;
                p[0]++;
                skipWs(j, p);
                if (p[0] >= n) return null;
                if (j.charAt(p[0]) == '"') {
                    String v = readStr(j, p);
                    if (v == null) return null;
                    out.put(key, v);
                } else {
                    int depth = 0, start = p[0];
                    while (p[0] < n) {
                        char d = j.charAt(p[0]);
                        if (d == '"') { readStr(j, p); continue; }
                        if (d == '{' || d == '[') depth++;
                        else if (d == '}' || d == ']') { if (depth == 0) break; depth--; }
                        else if (d == ',' && depth == 0) break;
                        p[0]++;
                    }
                    out.put(key, j.substring(start, Math.min(p[0], n)).trim());
                }
            }
        } catch (RuntimeException e) {
            return null;
        }
    }
}
