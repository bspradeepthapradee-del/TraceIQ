package traceiq;

import java.io.IOException;
import java.nio.file.*;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/** File-based storage in ./data: analysis history, kept separately for each anonymous browser id. No accounts. */
final class Store {
    static final Path DATA = Paths.get("data").toAbsolutePath().normalize();
    private static final SecureRandom RNG = new SecureRandom();
    private static final Pattern ID = Pattern.compile("[0-9a-f-]{5,40}");


    // ---- history: data/history/<user>/<id>.json (full result) + <id>.meta (one-line summary)
    private static Path dir(String user) { return DATA.resolve("history").resolve(user); }

    @SuppressWarnings("unchecked")
    static String save(String user, String logs, Map<String, Object> result) throws IOException {
        String id = Long.toString(System.currentTimeMillis()) + "-" + Integer.toHexString(0x1000 + RNG.nextInt(0xefff));
        String created = Instant.now().toString();
        Files.createDirectories(dir(user));
        Map<String, Object> doc = new LinkedHashMap<>();
        doc.put("id", id);
        doc.put("created", created);
        doc.put("logs", logs);
        doc.put("result", result);
        Files.writeString(dir(user).resolve(id + ".json"), Json.write(doc));
        Map<String, Object> sum = (Map<String, Object>) result.get("summary");
        List<Map<String, Object>> causes = (List<Map<String, Object>>) result.get("causes");
        String top = causes.isEmpty() ? "No failures found" : String.valueOf(causes.get(0).get("cause"));
        String cat = causes.isEmpty() ? "None" : String.valueOf(causes.get(0).get("category"));
        String title = String.valueOf(result.getOrDefault("title", "Untitled analysis")).replaceAll("[\\t\\r\\n]", " ");
        Files.writeString(dir(user).resolve(id + ".meta"),
            created + "\t" + sum.get("failures") + "\t" + sum.get("services") + "\t" + causes.size() + "\t" + top
            + "\t" + title + "\t" + cat + "\t" + result.get("severity"));
        return id;
    }

    static List<Map<String, Object>> list(String user) throws IOException {
        List<Map<String, Object>> out = new ArrayList<>();
        if (!Files.isDirectory(dir(user))) return out;
        try (Stream<Path> s = Files.list(dir(user))) {
            for (Path p : s.filter(x -> x.toString().endsWith(".meta")).sorted(Comparator.reverseOrder()).toList()) {
                String[] f = Files.readString(p).trim().split("\t", -1);
                if (f.length < 5) continue;
                String name = p.getFileName().toString();
                Map<String, Object> m = new LinkedHashMap<>();
                m.put("id", name.substring(0, name.length() - 5));
                m.put("created", f[0]);
                m.put("failures", Integer.parseInt(f[1]));
                m.put("services", Integer.parseInt(f[2]));
                m.put("causes", Integer.parseInt(f[3]));
                m.put("top", f[4]);
                m.put("title", f.length > 5 ? f[5] : f[4]);
                m.put("category", f.length > 6 ? f[6] : "");
                m.put("severity", f.length > 7 ? f[7] : "");
                out.add(m);
            }
        }
        return out;
    }

    static String read(String user, String id) throws IOException {
        if (!ID.matcher(id).matches()) return null;
        Path p = dir(user).resolve(id + ".json");
        return Files.isRegularFile(p) ? Files.readString(p) : null;
    }

    static boolean delete(String user, String id) throws IOException {
        if (!ID.matcher(id).matches()) return false;
        boolean a = Files.deleteIfExists(dir(user).resolve(id + ".json"));
        Files.deleteIfExists(dir(user).resolve(id + ".meta"));
        return a;
    }
}
